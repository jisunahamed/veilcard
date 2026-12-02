import { describe, expect, it } from "vitest";
import { evaluate, periods, singleUse } from "../../src/policy";
import { normalize } from "../../src/payments";

const policy = {
  cardId: "test", perPayment: 100, daily: 200, weekly: 300, monthly: 400, lifetime: 500,
  count: 5, currencies: ["USD"], merchants: ["fieldnotes"], categories: ["stationery"], recurring: false, freezeOnLimit: false,
};
const purchase = { amount: 100, currency: "USD", merchant: "fieldnotes", category: "stationery", recurring: false };
const empty = { daily: 0, weekly: 0, monthly: 0, lifetime: 0, count: 0 };

describe("Spending policy", () => {
  it("admits amounts exactly at the limit", () => {
    expect(evaluate(policy, purchase, { daily: 100, weekly: 200, monthly: 300, lifetime: 400, count: 4 })).toBeNull();
  });
  it.each([["per payment", { amount: 101 }, {}, "LIMIT_PER_PAYMENT"], ["daily", {}, { daily: 101 }, "LIMIT_DAILY"],
    ["weekly", {}, { weekly: 201 }, "LIMIT_WEEKLY"], ["monthly", {}, { monthly: 301 }, "LIMIT_MONTHLY"],
    ["lifetime", {}, { lifetime: 401 }, "LIMIT_LIFETIME"], ["count", {}, { count: 5 }, "LIMIT_COUNT"],
    ["currency", { currency: "EUR" }, {}, "CURRENCY_RESTRICTED"], ["merchant", { merchant: "daybreak" }, {}, "MERCHANT_RESTRICTED"],
    ["category", { category: "food" }, {}, "CATEGORY_RESTRICTED"], ["recurring", { recurring: true }, {}, "RECURRING_DISABLED"],
  ])("rejects %s violations", (_label, override, totals, reason) => {
    expect(evaluate(policy, { ...purchase, ...override }, { ...empty, ...totals })).toBe(reason);
  });
  it("uses Monday and UTC for period boundaries", () => {
    const result = periods(new Date("2026-11-29T23:59:59Z"));
    expect(result.weekly.toISOString()).toBe("2026-11-23T00:00:00.000Z");
    expect(result.daily.toISOString()).toBe("2026-11-29T00:00:00.000Z");
    expect(result.monthly.toISOString()).toBe("2026-11-01T00:00:00.000Z");
  });
  it("consumes both single-use and disposable identities", () => {
    expect(singleUse("SINGLE_USE")).toBe(true);
    expect(singleUse("DISPOSABLE")).toBe(true);
    expect(singleUse("TEMPORARY")).toBe(false);
  });
});
describe("Hyperswitch states", () => {
  it("normalizes authorization, capture, authentication, reversals and unknown states", () => {
    expect(normalize("requires_capture")).toBe("AUTHORIZED");
    expect(normalize("succeeded")).toBe("CAPTURED");
    expect(normalize("requires_customer_action")).toBe("AUTHENTICATION_REQUIRED");
    expect(normalize("cancelled")).toBe("CANCELLED");
    expect(normalize("cancelled", true)).toBe("REVERSED");
    expect(normalize("requires_payment_method")).toBe("UNKNOWN");
    expect(normalize("unexpected")).toBe("UNKNOWN");
  });
});
