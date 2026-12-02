export const CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY"] as const;
export const NETWORKS = {
  visa: "Visa", mastercard: "Mastercard", amex: "American Express",
  discover: "Discover", unionpay: "UnionPay", jcb: "JCB",
} as const;
export const MERCHANTS = [
  { id: "fieldnotes", name: "Fieldnotes Studio", category: "stationery" },
  { id: "daybreak", name: "Daybreak Coffee", category: "food" },
  { id: "signal", name: "Signal Audio", category: "digital" },
];
export const PRODUCTS = [
  { id: "notebook", merchant: "fieldnotes", name: "Pocket notebook", amount: 1200 },
  { id: "planner", merchant: "fieldnotes", name: "Weekly planner", amount: 2300 },
  { id: "coffee", merchant: "daybreak", name: "House blend", amount: 1800 },
  { id: "membership", merchant: "signal", name: "Listening membership", amount: 900 },
];
