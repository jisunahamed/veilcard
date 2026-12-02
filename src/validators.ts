import { BadRequestException } from "@nestjs/common";
import { CardKind } from "@prisma/client";
import { z } from "zod";
import { CURRENCIES, NETWORKS } from "./catalogue";
import { scenario } from "./hyperswitch";

export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException(result.error.issues.map(issue => `${issue.path.join(".") || "input"}: ${issue.message}`));
  return result.data;
}
export const text = z.string().trim().min(1).max(80);
export const currency = z.enum(CURRENCIES);
export const currencies = z.array(currency).min(1).max(CURRENCIES.length).transform(v => [...new Set(v)]);
export const uuid = z.uuid();
export const cardToken = z.string().regex(/^vc_test_[a-f0-9]{40}$/);
export const amount = z.number().int().positive().max(100_000_000);
const cap = amount.nullable().optional();
export const password = z.string().min(14).max(128);
export const code = z.string().regex(/^\d{6}$/);
export const key = z.string().regex(/^[A-Za-z0-9._-]{12,100}$/);
export const paymentId = z.string().regex(/^pay_vc[a-f0-9]{24}$/);
export const refundId = z.string().regex(/^ref_vc[a-f0-9]{24}$/);
export const fundingSchema = z.strictObject({
  name: text, holder: text, networkId: z.enum(Object.keys(NETWORKS) as (keyof typeof NETWORKS)[]),
  cardType: z.enum(["credit", "debit"]), currencies,
});
export const policy = z.strictObject({
  perPayment: cap, daily: cap, weekly: cap, monthly: cap, lifetime: cap, count: cap,
  currencies, merchants: z.array(text).max(15).default([]), categories: z.array(text).max(15).default([]),
  recurring: z.boolean().default(false), freezeOnLimit: z.boolean().default(false),
}).superRefine((p, ctx) => {
  if ([p.perPayment, p.daily, p.weekly, p.monthly, p.lifetime].some(v => v != null) && p.currencies.length !== 1) {
    ctx.addIssue({ code: "custom", path: ["currencies"], message: "Monetary limits require one currency." });
  }
});
export const cardSchema = z.strictObject({
  name: text, fundingId: uuid.optional(), kind: z.enum(CardKind),
  color: z.enum(["jade", "violet", "cobalt", "ember"]),
  expiresAt: z.iso.datetime().nullable().optional(),
  policy,
});
export const purchaseSchema = z.strictObject({
  token: cardToken, merchantId: text, currency,
  items: z.array(z.strictObject({ productId: text, quantity: z.number().int().min(1).max(20) })).min(1).max(20),
  scenario: scenario.default("success"), manual: z.boolean().default(false),
});
export const subscriptionSchema = z.strictObject({ name: text, cardId: uuid, merchantId: text, amount, currency });
