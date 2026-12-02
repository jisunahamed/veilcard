"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, BookOpen, Coffee, Headphones, ShoppingBag, Trash2 } from "lucide-react";
import { api, money, title, type Merchant, type Payment, type Product } from "../client";
import { Auth, Brand, Button, Empty, Field, Message } from "../components";

type Catalogue = { merchants: Merchant[]; products: Product[]; currencies: string[]; cards: { token: string; name: string; status: string }[] };
const icons = { fieldnotes: BookOpen, daybreak: Coffee, signal: Headphones };

function Store() {
  const [catalogue, setCatalogue] = useState<Catalogue>();
  const [merchant, setMerchant] = useState("fieldnotes");
  const [currency, setCurrency] = useState("USD");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [receipt, setReceipt] = useState<Payment>();
  const [error, setError] = useState("");
  const [light, setLight] = useState(false);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const checkoutKey = useRef<{ fingerprint: string; key: string } | null>(null);
  const refundKey = useRef<{ fingerprint: string; key: string } | null>(null);
  useEffect(() => {
    api<Catalogue>("lab/catalogue").then(setCatalogue).catch(err => setError(err.message));
    setLight(localStorage.getItem("veilcard-theme") === "light");
    const payment = new URLSearchParams(window.location.search).get("payment");
    if (payment && /^pay_vc[a-f0-9]{24}$/.test(payment)) {
      api<Payment>(`transactions/${payment}/reconcile`, {}).then(setReceipt).catch(err => setError(err.message));
    }
  }, []);
  const products = catalogue?.products.filter(p => p.merchant === merchant) ?? [];
  const sum = products.reduce((total, product) => total + product.amount * (cart[product.id] ?? 0), 0);
  const count = Object.values(cart).reduce((sum, quantity) => sum + quantity, 0);

  async function act(run: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError("");
    try { await run(); }
    catch (err) { setError((err as Error).message); }
    finally { inFlight.current = false; setBusy(false); }
  }
  async function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const order = { merchantId: merchant, currency, token: form.get("token"), scenario: form.get("scenario"), manual: form.has("manual"),
      items: Object.entries(cart).map(([productId, quantity]) => ({ productId, quantity })) };
    await act(async () => {
      const fingerprint = JSON.stringify(order);
      if (checkoutKey.current?.fingerprint !== fingerprint) checkoutKey.current = { fingerprint, key: crypto.randomUUID() };
      const payment = await api<Payment>("lab/orders", order, { key: checkoutKey.current.key });
      setReceipt(payment); setCart({}); checkoutKey.current = null; refundKey.current = null;
    });
  }
  async function update(operation: "capture" | "cancel" | "reconcile") {
    if (receipt) await act(async () => setReceipt(await api<Payment>(`transactions/${receipt.id}/${operation}`, {})));
  }
  const remaining = receipt && receipt.amount - receipt.refunds.filter(r => r.status !== "FAILED").reduce((sum, r) => sum + r.amount, 0);
  async function refund(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!receipt) return;
    const data = new FormData(event.currentTarget);
    const amount = Number(data.get("amount"));
    await act(async () => {
      const fingerprint = `${receipt.id}:${amount}`;
      if (refundKey.current?.fingerprint !== fingerprint) refundKey.current = { fingerprint, key: crypto.randomUUID() };
      await api(`transactions/${receipt.id}/refunds`, { amount }, { key: refundKey.current.key });
      setReceipt(await api<Payment>(`transactions/${receipt.id}`)); refundKey.current = null;
    });
  }
  return <div className={`store ${light ? "light" : ""}`}>
    <header className="store-top"><Brand /><Button asChild variant="quiet"><Link href="/"><ArrowLeft size={16} /> Back to wallet</Link></Button></header>
    <main className="store-body">
      <div className="hero"><div><span className="mode"><i /> Local sandbox</span><h1>Merchant Lab</h1>
        <p>Run a real Hyperswitch test checkout with a synthetic virtual card.</p></div></div>
      <Message>{error}</Message>
      {!catalogue ? <p className="muted">Loading catalogue…</p> : <div className="store-grid">
        <section className="section-flow">
          <div className="panel">
            <div className="section-head"><h2>Catalogue</h2><select aria-label="Merchant" value={merchant} onChange={e => { setMerchant(e.target.value); setCart({}); }}>
              {catalogue.merchants.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select></div>
            <div className="products">{products.map(product => {
              const Icon = icons[product.merchant as keyof typeof icons];
              return <article key={product.id}><div className={`product-image ${product.merchant}`}><Icon size={44} strokeWidth={1.35} /></div>
                <h3>{product.name}</h3><p>{money(product.amount, currency)}</p>
                <Button variant="outline" disabled={(cart[product.id] ?? 0) >= 20} onClick={() => setCart({ ...cart, [product.id]: (cart[product.id] ?? 0) + 1 })}>Add to cart</Button>
              </article>;
            })}</div>
          </div>
          {receipt && <section className="panel" aria-label="Order confirmation">
            <div className="section-head"><h2>Order result</h2><span className={`state-pill state-${receipt.status.toLowerCase()}`}>{title(receipt.status)}</span></div>
            <strong>{money(receipt.amount, receipt.currency)} · {receipt.merchant.name}</strong><p className="muted">{receipt.id}</p>
            {receipt.reason && <Message>{title(receipt.reason)}</Message>}
            <div className="actions">
              {receipt.action?.redirect && <Button asChild><a href={receipt.action.redirect}>Continue authentication</a></Button>}
              {receipt.status === "AUTHORIZED" && <Button disabled={busy} onClick={() => update("capture")}>Capture payment</Button>}
              {["AUTHORIZED", "AUTHENTICATION_REQUIRED"].includes(receipt.status) && <Button variant="outline" disabled={busy} onClick={() => update("cancel")}>Cancel payment</Button>}
              {["AUTHORIZED", "UNKNOWN", "PENDING", "AUTHENTICATION_REQUIRED", "SUBMITTING"].includes(receipt.status) &&
                <Button variant="outline" disabled={busy} onClick={() => update("reconcile")}>Reconcile</Button>}
            </div>
            {receipt.status === "CAPTURED" && !!remaining && remaining > 0 && <form className="actions" onSubmit={refund}>
              <Field label="Refund amount (minor units)"><input name="amount" type="number" min="1" max={remaining} defaultValue={remaining} required /></Field>
              <Button disabled={busy} type="submit" variant="outline">Refund order</Button></form>}
            {!!receipt.refunds.length && <ul className="health-list">{receipt.refunds.map(r => <li key={r.id}>
              <span>{money(r.amount, receipt.currency)}</span><span>Refund {title(r.status).toLowerCase()}</span></li>)}</ul>}
          </section>}
        </section>
        <section className="panel checkout"><div className="section-head"><h2><ShoppingBag size={20} /> Cart</h2><span className="muted">{count} {count === 1 ? "item" : "items"}</span></div>
          {!count && <Empty>Add an item to test checkout.</Empty>}
          <ul className="health-list cart-items">{products.filter(p => cart[p.id]).map(product => <li key={product.id}>
            <span>{product.name} × {cart[product.id]}</span><span>{money(product.amount * cart[product.id], currency)}</span>
            <Button variant="quiet" aria-label={`Remove one ${product.name}`} onClick={() => {
              const next = { ...cart }; if (next[product.id] === 1) delete next[product.id]; else next[product.id]--; setCart(next);
            }}><Trash2 size={16} /></Button>
          </li>)}</ul>
          <div className="spread cart-total"><strong>Total</strong><strong>{money(sum, currency)}</strong></div>
          <form onSubmit={pay}>
            <Field label="Virtual card"><select name="token" required><option value="">Choose a synthetic card</option>
              {catalogue.cards.map(card => <option key={card.token} value={card.token}>{card.name} · {title(card.status)}</option>)}</select></Field>
            <Field label="Currency"><select name="currency" value={currency} onChange={e => setCurrency(e.target.value)}>{catalogue.currencies.map(c => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Test outcome"><select name="scenario"><option value="success">Successful payment</option><option value="decline">Declined card</option>
              <option value="challenge">3-D Secure challenge</option></select></Field>
            <div className="checks"><label><input type="checkbox" name="manual" /> Authorize for manual capture</label></div>
            <Button type="submit" disabled={busy || !count}>{busy ? "Processing…" : `Pay ${money(sum, currency)}`} <ArrowUpRight size={17} /></Button>
          </form>
        </section>
      </div>}
    </main>
  </div>;
}

export function MerchantApp() { return <Auth merchant><Store /></Auth>; }
