const payment = "pay_vc[a-f0-9]{24}";
const segment = "[A-Za-z0-9_-]{1,750}";
const dummy = new RegExp(`^/dummy-connector/(authorize|complete)/${segment}$`);
const legacyStart = new RegExp(`^/payments/redirect/${payment}/veilcard_sandbox/${segment}$`);
const callback = new RegExp(`^/payments/${payment}/veilcard_sandbox/redirect/(?:token/${segment}/(?:start/${segment}|(?:complete|response)/fauxpay)|(?:complete|response)/fauxpay)$`);

export function isChallenge(path: string) {
  return dummy.test(path) || legacyStart.test(path) || callback.test(path);
}

export function challengeLink(raw: string, origin: string) {
  try {
    const url = new URL(raw, origin);
    return (url.origin === origin || url.origin === "http://localhost:8080") && isChallenge(url.pathname)
      ? `${url.pathname}${url.search}` : null;
  } catch { return null; }
}
