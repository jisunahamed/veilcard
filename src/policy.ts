import { CardKind, PaymentStatus, type SpendingPolicy } from "@prisma/client";

export const held = [
  PaymentStatus.SUBMITTING, PaymentStatus.AUTHENTICATION_REQUIRED, PaymentStatus.AUTHORIZED,
  PaymentStatus.CAPTURED, PaymentStatus.PENDING, PaymentStatus.UNKNOWN,
];
export const singleUse = (kind: CardKind) => kind === CardKind.SINGLE_USE || kind === CardKind.DISPOSABLE;

export function periods(now: Date) {
  const daily = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const weekly = new Date(daily);
  weekly.setUTCDate(weekly.getUTCDate() - ((weekly.getUTCDay() + 6) % 7));
  return { daily, weekly, monthly: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) };
}

interface Purchase {
  amount: number;
  currency: string;
  recurring: boolean;
  merchant: string;
  category: string;
}

export function evaluate(p: SpendingPolicy, purchase: Purchase, totals: Record<"daily" | "weekly" | "monthly" | "lifetime" | "count", number>) {
  if (!p.currencies.includes(purchase.currency)) return "CURRENCY_RESTRICTED";
  if (p.merchants.length && !p.merchants.includes(purchase.merchant)) return "MERCHANT_RESTRICTED";
  if (p.categories.length && !p.categories.includes(purchase.category)) return "CATEGORY_RESTRICTED";
  if (purchase.recurring && !p.recurring) return "RECURRING_DISABLED";
  if (p.perPayment !== null && purchase.amount > p.perPayment) return "LIMIT_PER_PAYMENT";
  if (p.count !== null && totals.count + 1 > p.count) return "LIMIT_COUNT";
  for (const period of ["daily", "weekly", "monthly", "lifetime"] as const) {
    const limit = p[period];
    if (limit !== null && totals[period] + purchase.amount > limit) return `LIMIT_${period.toUpperCase()}`;
  }
  return null;
}
