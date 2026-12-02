export type Funding = { id: string; name: string; holder: string; last4: string; cardType: string; month: number; year: number;
  enabled: boolean; currencies: string[]; network: Network; _count: { cards: number; payments: number } };
export type Network = { id: string; label: string; online: boolean; domestic: boolean; international: boolean;
  recurring: boolean; currencies: string[]; auth: string; categories: string[]; verified: boolean };
export type Policy = { perPayment: number | null; daily: number | null; weekly: number | null; monthly: number | null; lifetime: number | null;
  count: number | null; currencies: string[]; merchants: string[]; categories: string[]; recurring: boolean; freezeOnLimit: boolean };
export type Card = { id: string; token: string; name: string; kind: string; color: string;
  status: string; expiresAt: string | null; fundingId: string; funding: Funding; policy: Policy };
export type Merchant = { id: string; name: string; category: string };
export type Product = { id: string; merchant: string; name: string; amount: number };
export type Subscription = { id: string; name: string; cardId: string; merchantId: string; currency: string; amount: number; active: boolean };
export type Refund = { id: string; amount: number; status: string };
export type Payment = { id: string; cardId: string; fundingId: string; merchant: { id: string; name: string }; amount: number;
  currency: string; status: string; reason: string | null; providerStatus: string | null; action: { redirect?: string } | null;
  recurring: boolean; createdAt: string; refunds: Refund[]; events?: { status: string; reason: string | null; createdAt: string }[] };
type Total = { currency: string; _sum: { amount: number } };
export type State = { funding: Funding[]; cards: Card[]; subscriptions: Subscription[]; merchants: Merchant[]; products: Product[];
  currencies: string[]; defaultFundingId: string | null; networkProfiles: Network[]; mode: string;
  notifications: { id: string; message: string; readAt: string | null; createdAt: string }[];
  health: { walletApi: boolean; database: boolean; redis: boolean; hyperswitch: boolean; fauxpay: boolean; connectorIssue: string | null };
  summary: { totals: (Total & { cardId: string })[]; subscriptionTotals: Total[]; months: { month: string; currency: string; amount: string }[] } };

export async function api<T>(path: string, body?: unknown, options: { method?: string; key?: string } = {}): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method: options.method ?? (body === undefined ? "GET" : "POST"),
    headers: { ...(body !== undefined && { "Content-Type": "application/json" }), ...(options.key && { "Idempotency-Key": options.key }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join(" ") : data.message ?? `Request failed (${response.status})`);
  return data;
}
export const money = (amount: number, currency: string) => new Intl.NumberFormat("en", { style: "currency", currency })
  .format(currency === "JPY" ? amount : amount / 100);
export const title = (value: string) => value.toLowerCase().replaceAll("_", " ").replace(/^./, char => char.toUpperCase());
export const date = (value: string) => new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
export const kinds = ["PERMANENT", "DISPOSABLE", "SINGLE_USE", "SUBSCRIPTION", "MERCHANT_SPECIFIC", "TEMPORARY", "BUDGET_RESTRICTED"];
export const caps = [["perPayment", "Per transaction"], ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"],
  ["lifetime", "Lifetime"], ["count", "Transaction count"]] as const;
