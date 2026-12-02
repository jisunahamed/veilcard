import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { Hyperswitch } from "../dist/hyperswitch.js";
import { Payments } from "../dist/payments.js";
import { SecretBox } from "../dist/security.js";
import { Wallet } from "../dist/wallet.js";

const dbUrl = new URL(process.env.DATABASE_URL);
assert.match(dbUrl.pathname, /\/veilcard_verify(?:_[a-z0-9]+)?$/, "Use a dedicated verification database");
const db = new PrismaClient();
const box = new SecretBox(process.env.WALLET_ENCRYPTION_KEY);
const origin = process.env.WALLET_ORIGIN;
const actual = new Hyperswitch(new URL(process.env.HYPER_URL), process.env.HYPER_ADMIN_KEY, db, box, origin);
let confirmations = 0;
const loseConfirmation = new Proxy(actual, {
  get(target, property) {
    if (property === "confirm") return async (...args) => {
      confirmations++;
      const result = await target.confirm(...args);
      assert.equal(result.status, "succeeded");
      throw new DOMException("Response deliberately lost after connector processed it", "TimeoutError");
    };
    const value = Reflect.get(target, property);
    return typeof value === "function" ? value.bind(target) : value;
  },
});
try {
  const wallet = new Wallet(db, box);
  const payments = new Payments(db, loseConfirmation, box, origin);
  await wallet.seed();
  await actual.configure();
  const funding = await wallet.addFunding({ name: "Timeout verification", holder: "Test owner", networkId: "visa", cardType: "credit", currencies: ["USD"] });
  const card = await wallet.addCard({
    name: "Timeout test", fundingId: funding.id, color: "jade", kind: "SINGLE_USE",
    policy: { currencies: ["USD"], merchants: [], categories: [], recurring: false, freezeOnLimit: false },
  });
  const order = { token: card.token, items: [{ productId: "notebook", quantity: 1 }],
    merchantId: "fieldnotes", currency: "USD", scenario: "success", manual: false };
  const idempotencyKey = randomUUID();
  const unknown = await payments.order(order, idempotencyKey);
  assert.equal(unknown.status, "UNKNOWN");
  assert.equal(unknown.reason, "CONNECTOR_TIMEOUT");
  assert.equal((await payments.order(order, idempotencyKey)).id, unknown.id);
  assert.equal((await payments.order(order, randomUUID())).reason, "CARD_RESERVED_OR_USED");
  const reconciled = await payments.transition(unknown.id, "reconcile");
  assert.equal(reconciled.status, "CAPTURED");
  assert.equal(reconciled.providerStatus, "succeeded");
  assert.deepEqual(reconciled.events.map(event => event.status), ["SUBMITTING", "UNKNOWN", "CAPTURED"]);
  assert.equal(confirmations, 1);
  console.log("Connector succeeded, response was dropped, one payment was reconciled, and the held single-use card was consumed.");
} finally {
  await db.$disconnect();
}
