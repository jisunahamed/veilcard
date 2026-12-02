import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { SecretBox } from "./security";
import { isChallenge } from "./challenge";

export const scenario = z.enum(["success", "decline", "challenge"]);
export type Scenario = z.infer<typeof scenario>;
const sandboxPan = {
  success: "4242424242424242",
  decline: "4000000000000002",
  challenge: "4000003800000446",
} as const;
const networkPan: Readonly<Record<string, string>> = Object.freeze({
  visa: sandboxPan.success, mastercard: "5555555555554444",
  amex: "378282246310005", discover: "6011111111111117",
});
export const connectorPayment = z.object({
  payment_id: z.string(),
  status: z.string(),
  connector: z.string().nullish(),
  next_action: z.object({ type: z.string(), redirect_to_url: z.string().optional() }).nullish(),
});
export const connectorRefund = z.object({ refund_id: z.string(), status: z.string() });
type ConnectorPayment = z.infer<typeof connectorPayment>;
type ConnectorRefund = z.infer<typeof connectorRefund>;

export class ConnectorError extends Error {
  constructor(readonly http: number, readonly code?: string) {
    super(`Hyperswitch HTTP ${http}`);
  }
}

export interface PaymentProcessor {
  health(): Promise<boolean>;
  create(input: { id: string; amount: number; currency: string; scenario: Scenario; manual: boolean }): Promise<ConnectorPayment>;
  confirm(id: string, scenario: Scenario, network: string): Promise<ConnectorPayment>;
  retrieve(id: string, synchronize: boolean): Promise<ConnectorPayment>;
  capture(id: string): Promise<ConnectorPayment>;
  cancel(id: string): Promise<ConnectorPayment>;
  refund(input: { id: string; paymentId: string; amount: number }): Promise<ConnectorRefund>;
  retrieveRefund(id: string): Promise<ConnectorRefund>;
}

export interface AuthorizedCredentialProvider {
  enroll(): Promise<{ reference: string; last4: string; network: string }>;
  issue(fundingReference: string): Promise<{ reference: string }>;
}

export class Hyperswitch implements PaymentProcessor {
  constructor(private url: URL, private admin: string, private db: PrismaClient,
    private box: SecretBox, private origin: string) {
    if (url.protocol !== "http:" || !["hyperswitch", "hyperswitch.railway.internal", "127.0.0.1", "localhost"].includes(url.hostname) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("HYPER_URL must point to the local Hyperswitch engine");
    }
  }

  async health() {
    try { await this.request("/health"); return true; } catch { return false; }
  }

  challenge(path: string, query: string) {
    if (!isChallenge(path)) throw new Error("Unrecognized challenge path");
    const target = new URL(path, this.url);
    target.search = query;
    return fetch(target, { redirect: "manual", signal: AbortSignal.timeout(12_000) });
  }

  private async request(path: string, key?: string, body?: object): Promise<unknown> {
    const response = await fetch(new URL(path, this.url), {
      method: body ? "POST" : "GET",
      headers: {
        ...(key === this.admin ? { Authorization: `admin-api-key=${key}` } : key && { "api-key": key }),
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(12_000), redirect: "error",
    });
    const raw = await response.text();
    if (!response.ok) {
      const message = z.object({ error: z.object({ code: z.string().optional() }).optional() }).safeParse(
        response.headers.get("content-type")?.includes("application/json") ? JSON.parse(raw) : null,
      );
      throw new ConnectorError(response.status, message.success ? message.data.error?.code : undefined);
    }
    return response.headers.get("content-type")?.includes("application/json") ? JSON.parse(raw) : raw;
  }

  async configure() {
    const existing = await this.db.connectorConfiguration.findUnique({ where: { id: "fauxpay" } });
    if (existing) return;
    const merchantId = "veilcard_sandbox";
    try {
      await this.request("/accounts", this.admin, { merchant_id: merchantId, merchant_name: "VeilCard Sandbox" });
    } catch (error) {
      if (!(error instanceof ConnectorError) || ![400, 409].includes(error.http)) throw error;
    }
    const key = z.object({ api_key: z.string() }).parse(await this.request(`/api_keys/${merchantId}`, this.admin, {
      name: "VeilCard sandbox", expiration: "never",
    }));
    const profiles = z.array(z.object({ profile_id: z.string() })).parse(
      await this.request(`/account/${merchantId}/business_profile`, key.api_key),
    );
    const profileId = profiles[0]?.profile_id;
    if (!profileId) throw new Error("Hyperswitch merchant has no business profile");
    const connectorSchema = z.object({
      connector_name: z.string(), merchant_connector_id: z.string(), profile_id: z.string().nullish(),
    });
    const installed = z.array(connectorSchema).parse(await this.request(`/account/${merchantId}/connectors`, key.api_key));
    const connector = installed.find(item => item.connector_name === "fauxpay" && item.profile_id === profileId) ??
      connectorSchema.parse(await this.request(`/account/${merchantId}/connectors`, key.api_key, {
        connector_type: "payment_processor",
        connector_name: "fauxpay",
        connector_account_details: { auth_type: "HeaderKey", api_key: "dummy-auth" },
        test_mode: true,
        disabled: false,
        profile_id: profileId,
        payment_methods_enabled: [{
          payment_method: "card",
          payment_method_types: [{ payment_method_type: "credit", card_networks: ["Visa", "Mastercard", "AmericanExpress", "Discover"] }],
        }],
      }));
    await this.db.$transaction([
      this.db.connectorConfiguration.create({ data: { id: "fauxpay", merchantId, profileId,
        connectorId: connector.merchant_connector_id, secret: this.box.seal(key.api_key, "connector:fauxpay") } }),
      this.db.auditLog.create({ data: { event: "connector.configured", subject: "fauxpay" } }),
    ]);
  }

  private async credentials() {
    const config = await this.db.connectorConfiguration.findUniqueOrThrow({ where: { id: "fauxpay" } });
    return { ...config, key: this.box.open(config.secret, "connector:fauxpay") };
  }

  async create(input: { id: string; amount: number; currency: string; scenario: Scenario; manual: boolean }) {
    const config = await this.credentials();
    return connectorPayment.parse(await this.request("/payments", config.key, {
      payment_id: input.id,
      amount: input.amount,
      currency: input.currency,
      capture_method: input.manual ? "manual" : "automatic",
      authentication_type: input.scenario === "challenge" ? "three_ds" : "no_three_ds",
      profile_id: config.profileId,
      return_url: `${this.origin}/merchant?payment=${encodeURIComponent(input.id)}`,
      confirm: false,
    }));
  }

  async confirm(id: string, test: Scenario, network: string) {
    const config = await this.credentials();
    return connectorPayment.parse(await this.request(`/payments/${id}/confirm`, config.key, {
      connector: ["fauxpay"],
      routing: { type: "single", data: { connector: "fauxpay", merchant_connector_id: config.connectorId } },
      payment_method: "card",
      payment_method_type: "credit",
      payment_method_data: { card: {
        card_number: test === "success" && Object.hasOwn(networkPan, network) ? networkPan[network] : sandboxPan[test],
        card_exp_month: "12",
        card_exp_year: String(new Date().getUTCFullYear() + 3),
        card_holder_name: "VeilCard Sandbox",
        card_cvc: "123",
      } },
    }));
  }

  async retrieve(id: string, synchronize: boolean) {
    return this.payment(`/payments/${id}?force_sync=${synchronize}`);
  }

  async capture(id: string) { return this.payment(`/payments/${id}/capture`, {}); }
  async cancel(id: string) { return this.payment(`/payments/${id}/cancel`, {}); }
  private async payment(path: string, body?: object) {
    const config = await this.credentials();
    return connectorPayment.parse(await this.request(path, config.key, body));
  }

  async refund(input: { id: string; paymentId: string; amount: number }) {
    const config = await this.credentials();
    return connectorRefund.parse(await this.request("/refunds", config.key, {
      refund_id: input.id, payment_id: input.paymentId, amount: input.amount, refund_type: "instant",
    }));
  }

  async retrieveRefund(id: string) {
    const config = await this.credentials();
    return connectorRefund.parse(await this.request(`/refunds/${id}?force_sync=true`, config.key));
  }
}
