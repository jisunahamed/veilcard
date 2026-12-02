import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const root = new URL(process.env.HYPER_URL ?? "http://127.0.0.1:18080");
if (!["127.0.0.1", "localhost"].includes(root.hostname)) throw new Error("Use a loopback Hyperswitch verification endpoint");
const suffix = randomBytes(6).toString("hex");
const merchant = `smoke_${suffix}`;
const admin = process.env.HYPER_ADMIN_KEY;
assert.ok(admin, "Load HYPER_ADMIN_KEY from .env");

async function request(path, key, body) {
  const response = await fetch(new URL(path, root), {
    method: body ? "POST" : "GET", signal: AbortSignal.timeout(20_000), redirect: "error",
    headers: {
      ...(key === admin ? { Authorization: `admin-api-key=${key}` } : key && { "api-key": key }),
      ...(body && { "Content-Type": "application/json" }),
    },
    body: body && JSON.stringify(body),
  });
  const raw = await response.text();
  const data = response.headers.get("content-type")?.includes("application/json") ? JSON.parse(raw) : {};
  assert.ok(response.ok, `${path} returned HTTP ${response.status} ${data.error?.code ?? ""} ${data.error?.message ?? ""}`);
  return data;
}
for (let attempt = 1; ; attempt++) {
  try { await request("/health"); break; }
  catch (error) {
    if (attempt === 20) throw error;
    await delay(1_000);
  }
}
console.log("Hyperswitch health HTTP 200");
await request("/accounts", admin, { merchant_id: merchant, merchant_name: "VeilCard Smoke" });
const { api_key: key } = await request(`/api_keys/${merchant}`, admin, { name: "VeilCard smoke key", expiration: "never" });
const [profile] = await request(`/account/${merchant}/business_profile`, key);
const connector = await request(`/account/${merchant}/connectors`, key, {
  profile_id: profile.profile_id, connector_type: "payment_processor", connector_name: "fauxpay",
  connector_account_details: { auth_type: "HeaderKey", api_key: "dummy-auth" }, test_mode: true, disabled: false,
});
assert.equal(connector.connector_name, "fauxpay");
console.log("Fauxpay connector initialized");
const paymentId = `pay_smoke${suffix}`;
const created = await request("/payments", key, { payment_id: paymentId, amount: 750, currency: "USD",
  capture_method: "automatic", authentication_type: "no_three_ds", profile_id: profile.profile_id, confirm: false });
assert.equal(created.payment_id, paymentId);
console.log(`Payment intent ${created.status}`);
const response = await request(`/payments/${paymentId}/confirm`, key, {
  connector: ["fauxpay"],
  routing: { type: "single", data: { connector: "fauxpay", merchant_connector_id: connector.merchant_connector_id } },
  payment_method: "card", payment_method_type: "credit",
  payment_method_data: { card: { card_number: "4242424242424242", card_exp_month: "12",
    card_exp_year: String(new Date().getUTCFullYear() + 3), card_holder_name: "VeilCard Test", card_cvc: "123" } },
});
assert.equal(response.connector, "fauxpay");
assert.equal(response.status, "succeeded", JSON.stringify({ status: response.status, code: response.error_code, message: response.error_message }));
console.log("Fauxpay payment succeeded");
const refund = await request("/refunds", key, { refund_id: `ref_smoke${suffix}`, payment_id: paymentId, amount: 750, refund_type: "instant" });
assert.equal(refund.status, "succeeded");
console.log("Fauxpay refund succeeded");
