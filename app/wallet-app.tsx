"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { Activity, ArrowUpRight, Bell, FlaskConical, House, Layers, List, LockKeyhole, Moon, Plus, Repeat2,
  Settings, ShieldCheck, Sun, Wallet } from "lucide-react";
import { api, caps, date, kinds, money, title, type Card, type Payment, type Policy, type State } from "./client";
import { Auth, Brand, Button, CardFace, Empty, Field, Message, PaymentsTable } from "./components";

const pages = [
  ["Home", House], ["Wallet", Wallet], ["Virtual Cards", Layers], ["Transactions", List],
  ["Subscriptions", Repeat2], ["Payment Lab", FlaskConical], ["Security", LockKeyhole], ["Settings", Settings],
] as const;
type Page = typeof pages[number][0];
type Request = <T>(path: string, body?: unknown, options?: { method?: string; key?: string }) => Promise<T | undefined>;
const required = (form: HTMLFormElement) => new FormData(form);
const string = (data: FormData, key: string) => String(data.get(key) ?? "");

function Panel({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return <section className="panel"><div className="section-head"><h2>{title}</h2>{right}</div>{children}</section>;
}

function Health({ state }: { state: State }) {
  const labels = [["Wallet API", state.health.walletApi], ["Wallet database", state.health.database], ["Wallet Redis", state.health.redis],
    ["Hyperswitch Core", state.health.hyperswitch], ["Fauxpay connector", state.health.hyperswitch && state.health.fauxpay],
    ["Card Vault", null], ["Encryption Service", null]] as const;
  return <><ul className="health-list">{labels.map(([label, ready]) => <li key={label}><span>{label}</span>
    <span className={ready ? "online" : "muted"}><i />{ready === null ? "Unconfigured" : ready ? "Available" : "Offline"}</span></li>)}</ul>
    <Message>{state.health.connectorIssue && "Fauxpay initialization is pending."}</Message></>;
}

function Dashboard({ state, list, navigate, onSelect }: { state: State; list: Payment[]; navigate: (page: Page) => void; onSelect: (id: string) => void }) {
  const [currency, setCurrency] = useState("USD");
  const cards = state.cards.filter(c => c.funding.enabled && c.status === "ACTIVE" && (!c.expiresAt || new Date(c.expiresAt).getTime() > Date.now()));
  const totals = state.summary.totals.filter(row => row.currency === currency);
  const total = totals.reduce((sum, row) => sum + row._sum.amount, 0);
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, i) => {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5 + i, 1));
    return { name: month.toLocaleString("en", { month: "short", timeZone: "UTC" }),
      amount: Number(state.summary.months.find(row => row.currency === currency && row.month === month.toISOString().slice(0, 7))?.amount ?? 0) };
  });
  const max = Math.max(1, ...months.map(month => month.amount));
  return <>
    <div className="hero">
      <div><span className="mode"><i /> Local sandbox</span><h1>Wallet overview</h1><p>Manage funding sources, virtual cards, and payment activity.</p></div>
      <Button onClick={() => navigate("Virtual Cards")}><Plus size={17} /> Virtual cards</Button>
    </div>
    <div className="metrics">
      {[
        ["Funding sources", state.funding.length, Wallet], ["Active virtual cards", cards.length, Layers],
        ["Captured spending", money(total, currency), Activity],
        ["Subscription spending", money(state.summary.subscriptionTotals.find(row => row.currency === currency)?._sum.amount ?? 0, currency), Repeat2],
      ].map(([label, value, Icon]) => {
        const MetricIcon = Icon as typeof Wallet;
        return <div className="metric" key={String(label)}><span><MetricIcon size={17} />{String(label)}</span><strong>{String(value)}</strong></div>;
      })}
    </div>
    <div className="feature-grid">
      <Panel title="Monthly spending" right={<select aria-label="Spending currency" value={currency} onChange={e => setCurrency(e.target.value)}>{state.currencies.map(c => <option key={c}>{c}</option>)}</select>}>
        <div className="chart" aria-label="Captured spending by month">{months.map(month => <div key={month.name} className="bar-column">
          <div className="bar-track"><div className="bar" style={{ height: `${Math.max(2, month.amount * 100 / max)}%` }} title={money(month.amount, currency)} /></div>
          <span>{month.name}</span><span className="sr-only">{money(month.amount, currency)}</span>
        </div>)}</div>
      </Panel>
      <Panel title="System health" right={<Activity size={17} className="muted" />}><Health state={state} /></Panel>
    </div>
    <div className="feature-grid">
      <Panel title="Recent transactions" right={<Button variant="quiet" onClick={() => navigate("Transactions")}>View all <ArrowUpRight size={15} /></Button>}>
        <PaymentsTable list={list.slice(0, 5)} onSelect={onSelect} />
      </Panel>
      <Panel title="Card spending">
        {!state.cards.length ? <Empty>Create a virtual card to track its spending.</Empty> : <ul className="health-list">{state.cards.map(card =>
          <li key={card.id}><span>{card.name}</span><strong>{money(totals.find(row => row.cardId === card.id)?._sum.amount ?? 0, currency)}</strong></li>)}</ul>}
      </Panel>
    </div>
  </>;
}

function Funding({ state, request, history }: { state: State; request: Request; history: (id: string) => void }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = required(form);
    const result = await request("funding", { name: data.get("name"), holder: data.get("holder"), networkId: data.get("networkId"),
      cardType: data.get("cardType"), currencies: data.getAll("currency") });
    if (result) form.reset();
  }
  return <div className="section-flow">
    <Panel title="Funding sources">{!state.funding.length && <Empty>Add a synthetic funding source to create virtual cards.</Empty>}
      <div className="row-list">{state.funding.map(source => <div className="data-row" key={source.id}>
        <div><strong>{source.name}</strong> {state.defaultFundingId === source.id && <span className="state-pill">Default</span>}
          <p>{source.network.label} •••• {source.last4} · {title(source.cardType)} · {source.holder} · {source.month}/{source.year}</p>
          <p>{source.currencies.join(", ")} · {source._count.cards} virtual cards · {source._count.payments} payments</p></div>
        <div className="actions">
          <Button variant="quiet" onClick={() => history(source.id)}>History</Button>
          {source.enabled && state.defaultFundingId !== source.id && <Button variant="outline" onClick={() => request(`funding/${source.id}`, { action: "default" }, { method: "PATCH" })}>Make default</Button>}
          <Button variant="outline" onClick={() => request(`funding/${source.id}`, { action: source.enabled ? "disable" : "enable" }, { method: "PATCH" })}>{source.enabled ? "Disable" : "Enable"}</Button>
        </div>
      </div>)}</div>
    </Panel>
    <Panel title="Add a synthetic funding source">
      <form className="form-grid" onSubmit={submit}>
        <Field label="Source name"><input name="name" required maxLength={80} placeholder="Everyday funding" /></Field>
        <Field label="Cardholder display name"><input name="holder" required maxLength={80} /></Field>
        <Field label="Network"><select name="networkId">{state.networkProfiles.map(network => <option key={network.id} value={network.id}>{network.label}</option>)}</select></Field>
        <Field label="Card type"><select name="cardType"><option value="credit">Credit</option><option value="debit">Debit</option></select></Field>
        <Field label="Supported currencies"><select name="currency" multiple defaultValue={["USD"]} required>{state.currencies.map(c => <option key={c}>{c}</option>)}</select></Field>
        <div className="form-action"><Button type="submit"><Plus size={17} /> Add funding source</Button></div>
      </form>
    </Panel>
    <Panel title="Network profiles"><ul className="health-list">{state.networkProfiles.map(network => <li key={network.id}>
      <span><strong>{network.label}</strong><br /><small>{network.auth} · {network.currencies.join(", ")}</small></span><span className="muted">Simulated</span>
    </li>)}</ul></Panel>
  </div>;
}

function policyData(data: FormData) {
  return {
    ...Object.fromEntries(caps.map(([cap]) => [cap, string(data, cap) ? Number(data.get(cap)) : null])),
    currencies: data.getAll("currency"), merchants: data.getAll("merchant"), categories: data.getAll("category"),
    recurring: data.has("recurring"), freezeOnLimit: data.has("freezeOnLimit"),
  };
}
function PolicyFields({ state, policy }: { state: State; policy?: Policy }) {
  return <>
    <Field label="Allowed currencies"><select name="currency" multiple required defaultValue={policy?.currencies ?? ["USD"]}>{state.currencies.map(c => <option key={c}>{c}</option>)}</select></Field>
    <Field label="Allowed merchants"><select name="merchant" multiple defaultValue={policy?.merchants ?? []}>{state.merchants.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
    <Field label="Allowed categories"><select name="category" multiple defaultValue={policy?.categories ?? []}>{[...new Set(state.merchants.map(m => m.category))].map(c => <option key={c}>{c}</option>)}</select></Field>
    {caps.map(([cap, label]) => <Field key={cap} label={cap === "count" ? label : `${label} limit (minor units)`}>
      <input name={cap} type="number" min="1" max="100000000" defaultValue={policy?.[cap] ?? ""} placeholder="Unlimited" />
    </Field>)}
    <div className="checks"><label><input name="recurring" type="checkbox" defaultChecked={policy?.recurring} /> Allow recurring charges</label>
      <label><input name="freezeOnLimit" type="checkbox" defaultChecked={policy?.freezeOnLimit} /> Freeze when a limit is exceeded</label></div>
  </>;
}
function Cards({ state, request, history }: { state: State; request: Request; history: (cardId: string) => void }) {
  const [show, setShow] = useState(false);
  const [editing, setEditing] = useState<Card>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = required(event.currentTarget);
    const expiry = string(data, "expiresAt");
    const result = editing
      ? await request(`cards/${editing.id}`, { policy: policyData(data) }, { method: "PATCH" })
      : await request("cards", { name: data.get("name"), kind: data.get("kind"), fundingId: string(data, "fundingId") || undefined,
        color: data.get("color"), expiresAt: expiry ? new Date(expiry).toISOString() : null, policy: policyData(data) });
    if (result) { setShow(false); setEditing(undefined); }
  }
  return <div className="section-flow">
    <div className="actions"><Button onClick={() => { setEditing(undefined); setShow(!show || !!editing); }}><Plus size={17} /> Create virtual card</Button></div>
    {show && <Panel title={editing ? `Spending rules for ${editing.name}` : "New virtual card"}>
      <form className="form-grid" onSubmit={submit} key={editing?.id ?? "new"}>
        {!editing && <>
          <Field label="Card name"><input name="name" required maxLength={80} /></Field>
          <Field label="Funding source"><select name="fundingId" required defaultValue={state.defaultFundingId ?? ""}>
            <option value="" disabled>Select source</option>{state.funding.filter(f => f.enabled).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select></Field>
          <Field label="Card type"><select name="kind">{kinds.map(kind => <option key={kind} value={kind}>{title(kind)}</option>)}</select></Field>
          <Field label="Card color"><select name="color">{["jade", "violet", "cobalt", "ember"].map(color => <option key={color} value={color}>{title(color)}</option>)}</select></Field>
          <Field label="Expiry (local time)"><input name="expiresAt" type="datetime-local" /></Field>
        </>}
        <PolicyFields state={state} policy={editing?.policy} />
        <div className="form-action actions"><Button type="submit">{editing ? "Save spending rules" : "Create card"}</Button>
          <Button variant="outline" type="button" onClick={() => setShow(false)}>Cancel</Button></div>
      </form>
    </Panel>}
    {!state.cards.length && <Empty>There are no virtual cards yet.</Empty>}
    <div className="card-grid">{state.cards.map(card => {
      const status = card.expiresAt && new Date(card.expiresAt) <= new Date() ? "EXPIRED" : card.status;
      return <section key={card.id} className="card-control">
        <CardFace card={card} />
        <div className="card-meta"><span>{card.funding.name}</span><span className={`state-pill state-${status.toLowerCase()}`}>{title(status)}</span></div>
        {card.expiresAt && <small className="muted">Expires {date(card.expiresAt)}</small>}
        <div className="actions">
          <Button variant="quiet" onClick={() => history(card.id)}>History</Button>
          {card.status !== "CONSUMED" && <><Button variant="outline" onClick={() => { setEditing(card); setShow(true); }}>Rules</Button>
            <Button variant="outline" onClick={() => request(`cards/${card.id}`, { status: card.status === "FROZEN" ? "ACTIVE" : "FROZEN" }, { method: "PATCH" })}>
              {card.status === "FROZEN" ? "Unfreeze" : "Freeze"}
            </Button></>}
        </div>
      </section>;
    })}</div>
  </div>;
}

function Subscriptions({ state, request, onSelect }: { state: State; request: Request; onSelect: (id: string) => void }) {
  const billingKeys = useRef(new Map<string, string>());
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = required(form);
    if (await request("subscriptions", { name: data.get("name"), cardId: data.get("cardId"), merchantId: data.get("merchantId"),
      amount: Number(data.get("amount")), currency: data.get("currency") })) form.reset();
  }
  return <div className="section-flow">
    <Panel title="Recurring payments">
      {!state.subscriptions.length && <Empty>Add a subscription to test a recurring charge.</Empty>}
      <div className="row-list">{state.subscriptions.map(sub => <div className="data-row" key={sub.id}>
        <div><strong>{sub.name}</strong><p>{money(sub.amount, sub.currency)} · {sub.active ? "Active" : "Paused"}</p></div>
        <div className="actions"><Button variant="outline" onClick={() => request(`subscriptions/${sub.id}`, { active: !sub.active }, { method: "PATCH" })}>{sub.active ? "Pause" : "Resume"}</Button>
          <Button disabled={!sub.active} onClick={async () => {
            const key = billingKeys.current.get(sub.id) ?? crypto.randomUUID();
            billingKeys.current.set(sub.id, key);
            const result = await request<Payment>(`subscriptions/${sub.id}/bill`, {}, { key });
            if (result) { billingKeys.current.delete(sub.id); onSelect(result.id); }
          }}>Run test bill</Button></div>
      </div>)}</div>
    </Panel>
    <Panel title="Add subscription"><form className="form-grid" onSubmit={submit}>
      <Field label="Subscription name"><input name="name" required /></Field>
      <Field label="Virtual card"><select name="cardId" required><option value="">Select card</option>
        {state.cards.filter(c => c.policy.recurring).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Merchant"><select name="merchantId">{state.merchants.map(m => <option value={m.id} key={m.id}>{m.name}</option>)}</select></Field>
      <Field label="Amount (minor units)"><input name="amount" type="number" min="1" required /></Field>
      <Field label="Currency"><select name="currency">{state.currencies.map(c => <option key={c}>{c}</option>)}</select></Field>
      <div className="form-action"><Button type="submit">Add subscription</Button></div>
    </form></Panel>
  </div>;
}

function Detail({ payment, request, reload }: { payment: Payment; request: Request; reload: () => void }) {
  const refundKeys = useRef(new Map<number, string>());
  const reserved = payment.refunds.filter(r => r.status !== "FAILED").reduce((sum, r) => sum + r.amount, 0);
  const remaining = payment.amount - reserved;
  return <Panel title={payment.merchant.name}>
    <div className="spread detail"><strong>{money(payment.amount, payment.currency)}</strong><span className={`state-pill state-${payment.status.toLowerCase()}`}>{title(payment.status)}</span></div>
    <p className="muted">{payment.id} · {date(payment.createdAt)}</p>
    <Message>{payment.reason && title(payment.reason)}</Message>
    <div className="actions">
      {payment.status === "AUTHORIZED" && <Button onClick={async () => { await request(`transactions/${payment.id}/capture`, {}); reload(); }}>Capture</Button>}
      {["AUTHORIZED", "AUTHENTICATION_REQUIRED"].includes(payment.status) && <Button variant="outline" onClick={async () => { await request(`transactions/${payment.id}/cancel`, {}); reload(); }}>Cancel payment</Button>}
      {["AUTHORIZED", "UNKNOWN", "PENDING", "AUTHENTICATION_REQUIRED", "SUBMITTING"].includes(payment.status) &&
        <Button variant="outline" onClick={async () => { await request(`transactions/${payment.id}/reconcile`, {}); reload(); }}>Reconcile</Button>}
      {payment.action?.redirect && <Button asChild><a href={payment.action.redirect}>Continue authentication</a></Button>}
    </div>
    {payment.status === "CAPTURED" && remaining > 0 && <form className="actions" onSubmit={async event => {
      event.preventDefault();
      const data = required(event.currentTarget);
      const amount = Number(data.get("amount"));
      const key = refundKeys.current.get(amount) ?? crypto.randomUUID();
      refundKeys.current.set(amount, key);
      const result = await request(`transactions/${payment.id}/refunds`, { amount }, { key });
      if (result) refundKeys.current.delete(amount);
      reload();
    }}><Field label="Refund amount (minor units)"><input name="amount" type="number" min="1" max={remaining} defaultValue={remaining} required /></Field>
      <Button type="submit" variant="outline">Refund</Button></form>}
    {!!payment.refunds.length && <ul className="health-list">{payment.refunds.map(refund => <li key={refund.id}>
      <span>Refund {money(refund.amount, payment.currency)} · {title(refund.status)}</span>
      {["UNKNOWN", "PENDING", "SUBMITTING"].includes(refund.status) && <Button variant="quiet" onClick={async () => {
        await request(`refunds/${refund.id}/reconcile`, {}); reload();
      }}>Reconcile refund</Button>}
    </li>)}</ul>}
    <ul className="health-list">{payment.events?.map((event, i) => <li key={i}><span>{title(event.status)}</span><span className="muted">{date(event.createdAt)}</span></li>)}</ul>
  </Panel>;
}

function Console() {
  const [page, setPage] = useState<Page>("Home");
  const [state, setState] = useState<State>();
  const [list, setList] = useState<Payment[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [light, setLight] = useState(false);
  const [selected, setSelected] = useState<Payment>();
  const [filters, setFilters] = useState<{ card?: string; funding?: string }>({});
  const [audit, setAudit] = useState<{ id: string; event: string; createdAt: string }[]>([]);
  const [hasMore, setHasMore] = useState(false);

  const refresh = useCallback(async () => {
    const [fresh, rows] = await Promise.all([api<State>("state"), api<Payment[]>("transactions")]);
    setState(fresh); setList(rows); setHasMore(rows.length === 50);
  }, []);
  useEffect(() => { refresh().catch(err => setError(err.message)); }, [refresh]);
  useEffect(() => { setLight(localStorage.getItem("veilcard-theme") === "light"); }, []);
  useEffect(() => {
    if (page === "Security") api<typeof audit>("security/audit").then(setAudit).catch(err => setError(err.message));
  }, [page]);
  function navigate(to: Page) { setPage(to); setSelected(undefined); setFilters({}); setError(""); }
  function select(id: string) {
    setPage("Transactions");
    api<Payment>(`transactions/${id}`).then(setSelected).catch(err => setError(err.message));
  }
  const request: Request = async <T,>(path: string, body?: unknown, options?: { method?: string; key?: string }) => {
    if (inFlight.current) return undefined;
    inFlight.current = true;
    setBusy(true); setError("");
    try {
      const result = await api<T>(path, body, options);
      await refresh().catch(err => setError((err as Error).message));
      return result;
    }
    catch (err) { setError((err as Error).message); return undefined; }
    finally { inFlight.current = false; setBusy(false); }
  };
  function theme() { localStorage.setItem("veilcard-theme", light ? "dark" : "light"); setLight(!light); }
  async function signOut(all = false) {
    try { await api(all ? "auth/revoke" : "auth/logout", {}); window.location.reload(); }
    catch (err) { setError((err as Error).message); }
  }
  const filtered = list.filter(p => (!filters.card || p.cardId === filters.card) && (!filters.funding || p.fundingId === filters.funding));
  return <div className={`workspace ${light ? "light" : ""}`}>
    <aside className="sidebar"><Brand />
      <nav aria-label="Wallet navigation">{pages.map(([name, Icon]) => <button key={name} aria-current={page === name ? "page" : undefined}
        onClick={() => navigate(name)}><Icon size={18} /><span>{name}</span></button>)}</nav>
      <div className="sidebar-foot"><ShieldCheck size={18} /><div><strong>Private workspace</strong><small>Owner access</small></div></div>
    </aside>
    <main className="console">
      <header className="top"><div><span className="crumb">Workspace</span><span className="muted">/</span><strong>{page}</strong></div>
        <div><Button variant="quiet" type="button" aria-label="Toggle color theme" onClick={theme}>{light ? <Moon size={18} /> : <Sun size={18} />}</Button>
          <Button variant="quiet" type="button" aria-label="Notifications" onClick={() => navigate("Settings")}><Bell size={18} /></Button>
          <span className="avatar" aria-label="Owner">O</span></div></header>
      <div className="console-body" aria-busy={busy}>
        {page !== "Home" && <div className="page-title"><h1>{page}</h1></div>}
        <Message>{error}</Message>
        {!state ? <p className="muted">Loading wallet…</p> : <>
          {page === "Home" && <Dashboard state={state} list={list} navigate={navigate} onSelect={select} />}
          {page === "Wallet" && <Funding state={state} request={request} history={id => { navigate("Transactions"); setFilters({ funding: id }); }} />}
          {page === "Virtual Cards" && <Cards state={state} request={request} history={id => { navigate("Transactions"); setFilters({ card: id }); }} />}
          {page === "Transactions" && <div className="section-flow">
            {selected && <Detail key={selected.id} payment={selected} request={request} reload={() => select(selected.id)} />}
            <Panel title="Payment ledger" right={(filters.card || filters.funding) && <Button variant="quiet" onClick={() => setFilters({})}>Clear filter</Button>}>
              <PaymentsTable list={filtered} onSelect={select} />
              {hasMore && <Button variant="outline" onClick={async () => {
                try { const more = await api<Payment[]>(`transactions?cursor=${list.at(-1)?.id}`); setList([...list, ...more]); setHasMore(more.length === 50); }
                catch (err) { setError((err as Error).message); }
              }}>Load older payments</Button>}
            </Panel>
          </div>}
          {page === "Subscriptions" && <Subscriptions state={state} request={request} onSelect={select} />}
          {page === "Payment Lab" && <div className="section-flow"><Panel title="Merchant checkout">
            <p className="muted">Use a virtual card with the local test catalogue. Fauxpay processes every admitted checkout.</p>
            <Button asChild><Link href="/merchant">Open Merchant Lab <ArrowUpRight size={17} /></Link></Button>
          </Panel><Panel title="Payment infrastructure"><Health state={state} /></Panel></div>}
          {page === "Security" && <div className="section-flow"><Panel title="Owner session"><p className="muted">Password and authenticator verified.</p>
            <div className="actions"><Button variant="outline" onClick={() => signOut()}>Sign out</Button><Button variant="outline" onClick={() => signOut(true)}>Revoke all sessions</Button></div>
          </Panel><Panel title="Audit log"><ul className="health-list">{audit.map(item => <li key={item.id}><span>{item.event}</span><span className="muted">{date(item.createdAt)}</span></li>)}</ul></Panel></div>}
          {page === "Settings" && <div className="section-flow"><Panel title="Workspace preferences"><div className="data-row"><span>Color theme</span><Button variant="outline" onClick={theme}>{light ? "Switch to dark" : "Switch to light"}</Button></div>
            <div className="data-row"><span>Operating mode</span><span className="mode"><i /> Local sandbox</span></div></Panel>
            <Panel title="Notifications">{!state.notifications.length && <Empty>No notifications yet.</Empty>}<ul className="health-list">
              {state.notifications.map(n => <li key={n.id}><span>{n.message}</span>{n.readAt ? <span className="muted">Read</span> :
                <Button variant="quiet" onClick={() => request(`notifications/${n.id}`, {}, { method: "PATCH" })}>Mark read</Button>}</li>)}
            </ul></Panel></div>}
        </>}
      </div>
    </main>
  </div>;
}

export function WalletApp() { return <Auth><Console /></Auth>; }
