import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { PaymentStatus, Prisma, RefundStatus, type PaymentRequest, type PrismaClient } from "@prisma/client";
import type { z } from "zod";
import { MERCHANTS, PRODUCTS } from "./catalogue";
import { challengeLink } from "./challenge";
import { ConnectorError, type connectorPayment, type connectorRefund, type PaymentProcessor, type Scenario } from "./hyperswitch";
import { evaluate, held, periods, singleUse } from "./policy";
import { digest, type SecretBox } from "./security";
import type { purchaseSchema } from "./validators";
import { lockCard, lockFunding } from "./wallet";

const lockPayment = (tx: Prisma.TransactionClient, id: string) =>
  tx.$queryRaw`SELECT id FROM "PaymentRequest" WHERE id = ${id} FOR UPDATE`;
const inFlight = (date: Date) => Date.now() - date.getTime() < 35_000;
const publicFields = {
  id: true, cardId: true, fundingId: true, merchant: { select: { id: true, name: true } },
  amount: true, currency: true, recurring: true, status: true, reason: true, providerStatus: true,
  action: true, createdAt: true, updatedAt: true, subscriptionId: true,
  refunds: { select: { id: true, amount: true, status: true, providerStatus: true, createdAt: true } },
} satisfies Prisma.PaymentRequestSelect;
const refundFields = {
  id: true, paymentId: true, amount: true, status: true, providerStatus: true, createdAt: true,
} satisfies Prisma.RefundSelect;

export function normalize(status: string, reverse = false): PaymentStatus {
  switch (status) {
    case "succeeded": return PaymentStatus.CAPTURED;
    case "failed": return PaymentStatus.DECLINED;
    case "cancelled": return reverse ? PaymentStatus.REVERSED : PaymentStatus.CANCELLED;
    case "requires_customer_action": return PaymentStatus.AUTHENTICATION_REQUIRED;
    case "requires_capture": return PaymentStatus.AUTHORIZED;
    case "processing": case "requires_merchant_action": return PaymentStatus.PENDING;
    default: return PaymentStatus.UNKNOWN;
  }
}

interface Checkout {
  token: string;
  amount: number;
  merchantId: string;
  currency: string;
  scenario: Scenario;
  manual: boolean;
  subscriptionId?: string;
  cart?: string;
}

export class Payments {
  constructor(private db: PrismaClient, private processor: PaymentProcessor, private box: SecretBox, private origin: string) {}

  order(data: z.infer<typeof purchaseSchema>, idempotencyKey: string) {
    const { items, ...payment } = data;
    const cart = new Map<string, number>();
    for (const item of items) {
      const count = (cart.get(item.productId) ?? 0) + item.quantity;
      if (count > 20) throw new BadRequestException("Maximum quantity is 20 per product");
      cart.set(item.productId, count);
    }
    const amount = [...cart.entries()].reduce((sum, [id, quantity]) => {
      const product = PRODUCTS.find(p => p.id === id && p.merchant === data.merchantId);
      if (!product) throw new BadRequestException("Product does not belong to this merchant");
      return sum + product.amount * quantity;
    }, 0);
    return this.pay({ ...payment, amount, cart: JSON.stringify([...cart].sort()) }, idempotencyKey);
  }

  async bill(id: string, idempotencyKey: string) {
    const subscription = await this.db.subscription.findUnique({ where: { id }, include: { card: { select: { token: true } } } });
    if (!subscription) throw new NotFoundException("Subscription not found");
    return this.pay({ token: subscription.card.token, currency: subscription.currency, amount: subscription.amount,
      merchantId: subscription.merchantId, scenario: "success", manual: false, subscriptionId: id }, idempotencyKey);
  }

  private async pay(input: Checkout, idempotencyKey: string) {
    const id = `pay_vc${digest(idempotencyKey).slice(0, 24)}`;
    const fingerprint = digest(JSON.stringify([input.token, input.amount, input.merchantId, input.currency,
      input.scenario, input.manual, input.subscriptionId, input.cart]));
    const merchant = MERCHANTS.find(m => m.id === input.merchantId);
    if (!merchant) throw new BadRequestException("Unknown merchant");
    const card = await this.db.virtualPaymentIdentity.findUnique({ where: { token: input.token }, select: { id: true } });
    if (!card) throw new NotFoundException("Virtual card not found");
    const admitted = await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
      const existing = await tx.paymentRequest.findUnique({ where: { idempotencyKey } });
      if (existing) {
        if (existing.fingerprint !== fingerprint) throw new ConflictException("Idempotency key was used for another request");
        return null;
      }
      await lockCard(tx, card.id);
      const current = await tx.virtualPaymentIdentity.findUniqueOrThrow({
        where: { id: card.id }, include: { policy: true },
      });
      await lockFunding(tx, current.fundingId);
      const funding = await tx.fundingSource.findUniqueOrThrow({ where: { id: current.fundingId }, include: { network: true } });
      const recurring = !!input.subscriptionId;
      let subscriptionActive = true;
      if (input.subscriptionId) {
        await tx.$queryRaw`SELECT id FROM "Subscription" WHERE id = ${input.subscriptionId} FOR UPDATE`;
        subscriptionActive = !!(await tx.subscription.findUnique({ where: { id: input.subscriptionId } }))?.active;
      }
      const now = new Date();
      const reason = await this.reject(tx, current, funding, { ...input, recurring, category: merchant.category }, subscriptionActive, now);
      const status = reason ? PaymentStatus.REJECTED : PaymentStatus.SUBMITTING;
      await tx.paymentRequest.create({ data: {
        id, idempotencyKey, fingerprint, cardId: current.id, fundingId: funding.id,
        merchantId: merchant.id, amount: input.amount, currency: input.currency, recurring, status, reason,
        pendingAction: reason ? null : "submit", subscriptionId: input.subscriptionId,
      } });
      if (reason?.startsWith("LIMIT_") && current.policy?.freezeOnLimit) {
        await tx.virtualPaymentIdentity.update({ where: { id: current.id }, data: { status: "FROZEN" } });
        await tx.auditLog.create({ data: { event: "card.auto_frozen", subject: current.id } });
      }
      await this.record(tx, id, status, reason);
      return reason ? null : { network: funding.networkId };
    });
    if (!admitted) return this.get(id);
    try {
      const result = await this.processor.create({ ...input, id });
      this.checkPayment(result, id);
      if (result.status === "requires_payment_method" || result.status === "requires_confirmation") {
        await this.db.paymentRequest.update({ where: { id }, data: { providerKnown: true, providerStatus: result.status } });
        const confirmation = await this.processor.confirm(id, input.scenario, admitted.network);
        this.checkPayment(confirmation, id);
        await this.applyPayment(id, confirmation, "submit");
      } else {
        await this.applyPayment(id, result, "submit");
      }
    } catch (error) {
      await this.unknown(id, error);
    }
    return this.get(id);
  }

  private async reject(tx: Prisma.TransactionClient,
    card: Prisma.VirtualPaymentIdentityGetPayload<{ include: { policy: true } }>,
    funding: Prisma.FundingSourceGetPayload<{ include: { network: true } }>,
    input: Checkout & { recurring: boolean; category: string }, subscriptionActive: boolean, now: Date) {
    if (card.status !== "ACTIVE") return `CARD_${card.status}`;
    if (card.expiresAt && card.expiresAt <= now) return "CARD_EXPIRED";
    if (!funding.enabled || new Date(Date.UTC(funding.year, funding.month, 1)) <= now) return "FUNDING_INACTIVE";
    try {
      if (this.box.open(funding.providerRef, `funding:${funding.id}`) !== `hyperswitch:fauxpay:${funding.id}`) return "FUNDING_REFERENCE_INVALID";
    } catch { return "FUNDING_REFERENCE_INVALID"; }
    if (!funding.network.online || !funding.currencies.includes(input.currency)) return "FUNDING_CURRENCY_RESTRICTED";
    if (!subscriptionActive) return "SUBSCRIPTION_PAUSED";
    if (input.recurring && !funding.network.recurring) return "NETWORK_RECURRING_DISABLED";
    if (!card.policy) return "POLICY_MISSING";
    const where = { cardId: card.id, status: { in: held } };
    const count = await tx.paymentRequest.count({ where });
    if (singleUse(card.kind) && count) return "CARD_RESERVED_OR_USED";
    const spans = periods(now);
    const total = async (gte?: Date) => (await tx.paymentRequest.aggregate({
      where: { ...where, currency: input.currency, ...(gte && { createdAt: { gte } }) }, _sum: { amount: true },
    }))._sum.amount ?? 0;
    const [daily, weekly, monthly, lifetime] = await Promise.all([total(spans.daily), total(spans.weekly), total(spans.monthly), total()]);
    return evaluate(card.policy, { ...input, merchant: input.merchantId }, { daily, weekly, monthly, lifetime, count });
  }

  private checkPayment(result: z.infer<typeof connectorPayment>, id: string) {
    if (result.payment_id !== id || (result.connector && result.connector !== "fauxpay")) throw new Error("Unexpected connector response");
    if (["succeeded", "failed", "requires_customer_action", "requires_capture"].includes(result.status) && result.connector !== "fauxpay") {
      throw new Error("Payment result has no fauxpay connector");
    }
  }

  private async record(tx: Prisma.TransactionClient, id: string, status: string, reason?: string | null) {
    await tx.transaction.create({ data: { paymentId: id, status, reason } });
    await tx.auditLog.create({ data: { event: `payment.${status.toLowerCase()}`, subject: id } });
    if (status !== "SUBMITTING") await tx.notification.create({ data: { message: `Payment ${status.toLowerCase().replaceAll("_", " ")}` } });
  }

  private async applyPayment(id: string, result: z.infer<typeof connectorPayment>, operation: string) {
    this.checkPayment(result, id);
    await this.db.$transaction(async tx => {
      const payment = await tx.paymentRequest.findUniqueOrThrow({ where: { id }, include: { card: true } });
      await lockCard(tx, payment.cardId);
      await lockPayment(tx, id);
      const latest = await tx.paymentRequest.findUniqueOrThrow({ where: { id } });
      const status = normalize(result.status, operation === "reverse");
      const action = status === "AUTHENTICATION_REQUIRED" && result.next_action?.redirect_to_url
        ? this.challengeAction(result.next_action.redirect_to_url) : Prisma.DbNull;
      await tx.paymentRequest.update({ where: { id }, data: {
        status, action, providerKnown: true, providerStatus: result.status,
        pendingAction: status === "UNKNOWN" ? operation : null, reason: null,
      } });
      if (status === "AUTHORIZED" || status === "CAPTURED") {
        await tx.authorization.upsert({
          where: { paymentId: id }, update: {}, create: { paymentId: id, amount: payment.amount },
        });
      }
      if (status === "CAPTURED" && singleUse(payment.card.kind)) {
        await tx.virtualPaymentIdentity.update({ where: { id: payment.cardId }, data: { status: "CONSUMED" } });
      }
      if (latest.status !== status || latest.providerStatus !== result.status) await this.record(tx, id, status);
    });
  }

  private challengeAction(raw: string) {
    const redirect = challengeLink(raw, this.origin);
    return redirect ? { redirect } : Prisma.DbNull;
  }

  private async unknown(id: string, error: unknown) {
    let reason = "CONNECTOR_OUTCOME_UNKNOWN";
    if (error instanceof ConnectorError) reason = `CONNECTOR_HTTP_${error.http}${error.code ? `_${error.code}` : ""}`;
    if (error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)) reason = "CONNECTOR_TIMEOUT";
    await this.db.$transaction(async tx => {
      await lockPayment(tx, id);
      await tx.paymentRequest.update({ where: { id }, data: { status: "UNKNOWN", reason } });
      await this.record(tx, id, "UNKNOWN", reason);
    });
  }

  async transition(id: string, requested: "capture" | "cancel" | "reconcile") {
    const operation = await this.db.$transaction(async tx => {
      await lockPayment(tx, id);
      const payment = await tx.paymentRequest.findUnique({ where: { id } });
      if (!payment) throw new NotFoundException("Payment not found");
      if (payment.pendingAction && inFlight(payment.updatedAt) && payment.status !== "UNKNOWN") throw new ConflictException("Payment operation in progress");
      if (requested === "reconcile") {
        if (["CAPTURED", "CANCELLED", "REVERSED", "DECLINED", "REJECTED"].includes(payment.status)) return null;
        const action = payment.pendingAction ?? "status";
        await tx.paymentRequest.update({ where: { id }, data: { status: "SUBMITTING", pendingAction: action } });
        return action;
      }
      const allowed = requested === "capture" ? payment.status === "AUTHORIZED" :
        ["AUTHORIZED", "AUTHENTICATION_REQUIRED"].includes(payment.status);
      if (!allowed) throw new ConflictException("Payment status does not allow this operation");
      const action = requested === "cancel" && payment.status === "AUTHORIZED" ? "reverse" : requested;
      await tx.paymentRequest.update({ where: { id }, data: { status: "SUBMITTING", pendingAction: action } });
      return action;
    });
    if (!operation) return this.get(id);
    try {
      const result = requested === "reconcile" ? await this.processor.retrieve(id, true) :
        requested === "capture" ? await this.processor.capture(id) : await this.processor.cancel(id);
      await this.applyPayment(id, result, operation);
    } catch (error) { await this.unknown(id, error); }
    return this.get(id);
  }

  async refund(paymentId: string, amount: number, idempotencyKey: string) {
    const id = `ref_vc${digest(idempotencyKey).slice(0, 24)}`;
    const admitted = await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
      const prior = await tx.refund.findUnique({ where: { idempotencyKey } });
      if (prior) {
        if (prior.paymentId !== paymentId || prior.amount !== amount) throw new ConflictException("Idempotency key was used for another refund");
        return false;
      }
      await lockPayment(tx, paymentId);
      const payment = await tx.paymentRequest.findUnique({ where: { id: paymentId } });
      if (payment?.status !== "CAPTURED") throw new ConflictException("Only captured payments can be refunded");
      const reserved = (await tx.refund.aggregate({
        _sum: { amount: true }, where: { paymentId, status: { not: "FAILED" } },
      }))._sum.amount ?? 0;
      if (amount + reserved > payment.amount) throw new ConflictException("Refund exceeds the remaining captured amount");
      await tx.refund.create({ data: { id, paymentId, amount, idempotencyKey, status: "SUBMITTING" } });
      await this.record(tx, paymentId, "REFUND_SUBMITTING");
      return true;
    });
    if (admitted) {
      try { await this.applyRefund(id, await this.processor.refund({ id, paymentId, amount })); }
      catch { await this.applyRefund(id); }
    }
    return this.db.refund.findUniqueOrThrow({ where: { id }, select: refundFields });
  }

  private async applyRefund(id: string, result?: z.infer<typeof connectorRefund>) {
    const refund = await this.db.refund.findUniqueOrThrow({ where: { id } });
    if (result && result.refund_id !== id) throw new Error("Hyperswitch returned another refund ID");
    const lookup: Record<string, RefundStatus> = { succeeded: "SUCCEEDED", success: "SUCCEEDED", pending: "PENDING",
      failed: "FAILED", failure: "FAILED", transaction_failure: "FAILED" };
    const status = result && Object.hasOwn(lookup, result.status) ? lookup[result.status] : RefundStatus.UNKNOWN;
    await this.db.$transaction(async tx => {
      await lockPayment(tx, refund.paymentId);
      await tx.refund.update({ where: { id }, data: { status, providerStatus: result?.status } });
      await this.record(tx, refund.paymentId, `REFUND_${status}`);
    });
  }

  async reconcileRefund(id: string) {
    const existing = await this.db.refund.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException("Refund not found");
    if (existing.status === "SUBMITTING" && inFlight(existing.updatedAt)) throw new ConflictException("Refund operation in progress");
    if (["SUCCEEDED", "FAILED"].includes(existing.status)) return this.db.refund.findUniqueOrThrow({ where: { id }, select: refundFields });
    const claimed = await this.db.refund.updateMany({
      where: { id, updatedAt: existing.updatedAt, status: existing.status }, data: { status: "SUBMITTING" },
    });
    if (!claimed.count) throw new ConflictException("Refund operation in progress");
    try { await this.applyRefund(id, await this.processor.retrieveRefund(id)); }
    catch { await this.applyRefund(id); }
    return this.db.refund.findUniqueOrThrow({ where: { id }, select: refundFields });
  }

  async get(id: string) {
    const payment = await this.db.paymentRequest.findUnique({
      where: { id }, select: { ...publicFields, events: { orderBy: { id: "asc" },
        select: { status: true, reason: true, createdAt: true } } },
    });
    if (!payment) throw new NotFoundException("Payment not found");
    return payment;
  }

  list(cursor?: string) {
    return this.db.paymentRequest.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }), select: publicFields });
  }

  async summary() {
    const [totals, subscriptionTotals] = await Promise.all([
      this.db.paymentRequest.groupBy({ by: ["currency", "cardId"], where: { status: "CAPTURED" }, _sum: { amount: true } }),
      this.db.paymentRequest.groupBy({ by: ["currency"], where: { status: "CAPTURED", recurring: true }, _sum: { amount: true } }),
    ]);
    const months = await this.db.$queryRaw<{ month: string; currency: string; amount: string }[]>`
      SELECT to_char("createdAt", 'YYYY-MM') AS month, currency, sum(amount)::text AS amount
      FROM "PaymentRequest" WHERE status = 'CAPTURED' AND "createdAt" >= date_trunc('month', now() AT TIME ZONE 'UTC') - interval '5 months'
      GROUP BY 1, 2 ORDER BY 1 ASC`;
    return { totals, subscriptionTotals, months };
  }
}
