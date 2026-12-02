import { expect, test, type APIRequestContext } from "@playwright/test";
import { randomBytes, randomUUID } from "node:crypto";
import { totp } from "../../src/security";

const origin = process.env.VEILCARD_TEST_URL ?? "https://localhost:8443";
const newKey = () => randomUUID();

async function write(request: APIRequestContext, path: string, data: unknown, options: { patch?: boolean; key?: string; origin?: string } = {}) {
  const response = await request.fetch(`/api/${path}`, {
    method: options.patch ? "PATCH" : "POST", data,
    headers: { Origin: options.origin ?? origin, ...(options.key && { "Idempotency-Key": options.key }) },
  });
  const result = await response.json();
  expect(response.ok(), `${path}: ${response.status()} ${result.message ?? ""}`).toBeTruthy();
  return result;
}

test("owner, real connector checkout, spending rules and payment ledger", async ({ page, context }) => {
  const request = context.request;
  const token = process.env.VEILCARD_TEST_BOOTSTRAP ?? process.env.WALLET_BOOTSTRAP_TOKEN;
  expect(token, "Load the bootstrap token for a disposable verification instance").toBeTruthy();
  const password = randomBytes(20).toString("hex");
  let totpKey = "";
  await test.step("Reject anonymous access and enroll the owner through the browser", async () => {
    expect((await request.get("/api/state")).status()).toBe(401);
    expect((await request.get("/api/auth/status").then(res => res.json())).setup).toBe(true);
    expect((await request.post("/api/auth/enroll", { data: { token, password }, headers: { Origin: "https://other.example" } })).status()).toBe(403);
    await page.goto("/");
    await page.getByLabel("Bootstrap token").fill(token!);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Set up authenticator" }).click();
    totpKey = await page.getByLabel("Authenticator key").inputValue();
    await page.getByLabel("Authenticator code").fill(totp(totpKey, BigInt(Math.floor(Date.now() / 30_000))));
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Wallet overview" })).toBeVisible();
    expect((await context.cookies()).find(cookie => cookie.name === "__Host-veilcard")).toMatchObject({
      secure: true, httpOnly: true, sameSite: "Strict",
    });
  });

  let funding: { id: string };
  let everyday: { id: string; token: string };
  let captureId = "";
  const create = (name: string, options: { kind?: string; expiresAt?: string; policy?: object } = {}) => write(request, "cards", {
    fundingId: funding.id, name, color: "jade", kind: options.kind ?? "PERMANENT", expiresAt: options.expiresAt,
    policy: { currencies: ["USD"], ...options.policy },
  });
  const order = (card: { token: string }, options: { scenario?: string; merchant?: string; quantity?: number; key?: string; manual?: boolean } = {}) =>
    write(request, "lab/orders", { token: card.token, merchantId: options.merchant ?? "fieldnotes", currency: "USD",
      items: [{ productId: options.merchant === "daybreak" ? "coffee" : "notebook", quantity: options.quantity ?? 1 }],
      scenario: options.scenario ?? "success", manual: options.manual ?? false }, { key: options.key ?? newKey() });

  await test.step("Verify infrastructure, enroll a synthetic source and create two cards", async () => {
    await expect.poll(async () => {
      const health = await request.get("/api/system").then(res => res.json());
      return [health.database, health.redis, health.hyperswitch, health.fauxpay, health.connectorIssue];
    }, { timeout: 90_000 }).toEqual([true, true, true, true, null]);
    funding = await write(request, "funding", { name: "Personal source", holder: "Private name", networkId: "visa", cardType: "credit", currencies: ["USD"] });
    everyday = await create("Daily wallet");
    const merchant = await create("Coffee only", { kind: "MERCHANT_SPECIFIC", policy: { merchants: ["daybreak"] } });
    expect(merchant.fundingId).toEqual(funding.id);
    expect(everyday.token).not.toEqual(merchant.token);
    const shop = await request.get("/api/lab/catalogue").then(res => res.json());
    expect(Object.keys(shop.cards[0]).sort()).toEqual(["name", "status", "token"]);
    expect(JSON.stringify(shop)).not.toContain("Private name");
    expect(JSON.stringify(shop)).not.toContain("providerRef");
    expect((await order(merchant)).reason).toBe("MERCHANT_RESTRICTED");
  });

  await test.step("Capture a real test payment in the browser and refund it", async () => {
    await page.getByRole("button", { name: "Payment Lab", exact: true }).click();
    await page.getByRole("link", { name: "Open Merchant Lab" }).click();
    await page.getByRole("article").filter({ hasText: "Pocket notebook" }).getByRole("button", { name: "Add to cart" }).click();
    await page.getByLabel("Virtual card").selectOption(everyday.token);
    await page.getByRole("button", { name: "Pay $12.00" }).click();
    const receipt = page.getByRole("region", { name: "Order confirmation" });
    await expect(receipt.getByText("Captured", { exact: true })).toBeVisible({ timeout: 25_000 });
    captureId = await receipt.getByText(/^pay_vc/).textContent() ?? "";
    await page.getByRole("button", { name: "Refund order" }).click();
    await expect(receipt.getByText("Refund succeeded")).toBeVisible({ timeout: 25_000 });
    const entry = await request.get(`/api/transactions/${captureId}`).then(res => res.json());
    expect(entry.events.map((event: { status: string }) => event.status)).toEqual(["SUBMITTING", "CAPTURED", "REFUND_SUBMITTING", "REFUND_SUCCEEDED"]);
    expect(entry.providerStatus).toBe("succeeded");
  });

  await test.step("Verify real declines and frozen, expired and over-budget rejection", async () => {
    const declined = await order(everyday, { scenario: "decline" });
    expect(declined).toMatchObject({ status: "DECLINED", providerStatus: "failed" });
    await write(request, `cards/${everyday.id}`, { status: "FROZEN" }, { patch: true });
    expect((await order(everyday)).reason).toBe("CARD_FROZEN");
    const expired = await create("Expired", { kind: "TEMPORARY", expiresAt: "2020-01-01T00:00:00.000Z" });
    expect((await order(expired)).reason).toBe("CARD_EXPIRED");
    const budget = await create("Budget", { kind: "BUDGET_RESTRICTED", policy: { perPayment: 1199, freezeOnLimit: true } });
    expect((await order(budget)).reason).toBe("LIMIT_PER_PAYMENT");
    expect((await order(budget)).reason).toBe("CARD_FROZEN");
  });

  await test.step("Serialize spending and deduplicate concurrent checkouts", async () => {
    const card = await create("One use", { kind: "SINGLE_USE" });
    const results = await Promise.all([order(card), order(card)]);
    expect(results.map(result => result.status).sort()).toEqual(["CAPTURED", "REJECTED"]);
    const parallel = await create("Parallel", { policy: { daily: 1200 } });
    const transactions = await Promise.all([order(parallel), order(parallel)]);
    expect(transactions.map(result => result.status).sort()).toEqual(["CAPTURED", "REJECTED"]);
    expect(transactions.find(result => result.status === "REJECTED").reason).toBe("LIMIT_DAILY");
    const repeat = await create("Retry");
    const requestKey = newKey();
    const duplicate = await Promise.all([order(repeat, { key: requestKey }), order(repeat, { key: requestKey })]);
    expect(duplicate[0].id).toEqual(duplicate[1].id);
    expect((await order(repeat, { key: requestKey })).status).toBe("CAPTURED");
  });

  await test.step("Bill a local subscription and verify its summary", async () => {
    const card = await create("Recurring", { kind: "SUBSCRIPTION", policy: { recurring: true } });
    const subscription = await write(request, "subscriptions", { name: "Monthly trial", cardId: card.id, amount: 900, currency: "USD", merchantId: "signal" });
    expect(await write(request, `subscriptions/${subscription.id}/bill`, {}, { key: newKey() }))
      .toMatchObject({ status: "CAPTURED", recurring: true });
    const summary = await request.get("/api/state").then(res => res.json());
    expect(summary.summary.subscriptionTotals).toContainEqual({ currency: "USD", _sum: { amount: 900 } });
  });

  await test.step("Sign out and reject reused authenticator codes", async () => {
    await write(request, "auth/revoke", {});
    expect((await request.get("/api/state")).status()).toBe(401);
    const usedStep = BigInt(Math.floor(Date.now() / 30_000));
    const newCode = totp(totpKey, usedStep + 1n);
    await write(request, "auth/login", { password, code: newCode });
    await write(request, "auth/logout", {});
    const response = await request.post("/api/auth/login", { data: { password, code: newCode }, headers: { Origin: origin } });
    expect(response.status()).toBe(401);
  });
});
