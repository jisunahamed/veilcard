"use client";

import { useEffect, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { ArrowUpRight, BadgeCheck, CreditCard, Fingerprint, KeyRound, Shield, WalletCards } from "lucide-react";
import { api, money, title, type Card, type Payment } from "./client";

const button = cva("button", { variants: { variant: { primary: "primary", outline: "outline", quiet: "quiet" } }, defaultVariants: { variant: "primary" } });
export function Button({ className, variant, asChild, ...props }: ComponentProps<"button"> & VariantProps<typeof button> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "button";
  return <Component className={button({ variant, className })} {...props} />;
}
export function Brand() {
  return <div className="brand"><span><Shield size={20} strokeWidth={2.5} /></span>VeilCard</div>;
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="field">{label}{children}</label>;
}
export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty"><WalletCards size={25} /><p>{children}</p></div>;
}
export function Message({ children }: { children?: ReactNode }) { return children ? <p className="message" role="status">{children}</p> : null; }
export function CardFace({ card }: { card: Card }) {
  return <div className={`card-face ${card.color}`}>
    <div className="spread"><span className="card-symbol"><CreditCard size={23} /></span><span>{card.funding.network.label}</span></div>
    <div className="card-center"><span>{title(card.kind)}</span><strong>{card.name}</strong></div>
    <div className="spread"><span>•••• {card.token.slice(-4).toUpperCase()}</span><span>Synthetic</span></div>
  </div>;
}

export function Auth({ children, merchant = false }: { children: ReactNode; merchant?: boolean }) {
  const [session, setSession] = useState<{ setup: boolean; signedIn: boolean }>();
  const [pending, setPending] = useState<{ nonce: string; secret: string }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => { api<{ setup: boolean; signedIn: boolean }>("auth/status").then(setSession).catch(err => setError(err.message)); }, [retry]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (session?.setup && !pending) {
        setPending(await api("auth/enroll", { password: form.get("password"), token: form.get("token") }));
      } else {
        await (pending
          ? api("auth/enroll/verify", { nonce: pending.nonce, code: form.get("code") })
          : api("auth/login", { password: form.get("password"), code: form.get("code") }));
        setPending(undefined);
        setSession({ setup: false, signedIn: true });
      }
    } catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  }
  if (session?.signedIn) return children;
  return <div className="auth-layout">
    <div className="auth-aside">
      <Brand />
      <div className="auth-art" aria-hidden="true">
        <div className="art-ring ring-outer" /><div className="art-ring ring-inner" />
        <div className="art-card back" /><div className="art-card front"><Shield size={42} /><span>VeilCard</span></div>
      </div>
      <div><span className="mode"><i /> Local sandbox</span><h1>Your cards.<br />Your rules.</h1><p>A private wallet for managing virtual payment identities and testing how they spend.</p></div>
    </div>
    <main className="auth-main">
      <div className="auth-form">
        <span className="feature-icon"><Fingerprint size={25} /></span>
        <h2>{merchant ? "Merchant Lab" : session?.setup ? (pending ? "Verify your authenticator" : "Set up your wallet") : "Sign in to VeilCard"}</h2>
        <p>{session?.setup ? (pending ? "Add this key to your authenticator app, then enter its six-digit code." :
          "Use the bootstrap token from your local configuration to create the owner account.") : "Enter your password and authenticator code."}</p>
        {session ? <form onSubmit={submit} key={pending ? "verify" : "credentials"}>
          {pending && <Field label="Authenticator key"><input readOnly value={pending.secret} /></Field>}
          {session.setup && !pending && <Field label="Bootstrap token"><input name="token" type="password" autoComplete="off" required /></Field>}
          {!pending && <Field label="Password"><input name="password" type="password" minLength={14} required autoComplete={session.setup ? "new-password" : "current-password"} /></Field>}
          {(pending || !session.setup) && <Field label="Authenticator code"><input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required /></Field>}
          <Message>{error}</Message>
          <Button type="submit" disabled={busy}>{busy ? "Working…" : session.setup && !pending ? "Set up authenticator" : "Continue"}<ArrowUpRight size={17} /></Button>
          {pending && <Button type="button" variant="quiet" onClick={() => setPending(undefined)}>Start setup again</Button>}
        </form> : <><Message>{error}</Message>{error && <Button onClick={() => { setError(""); setRetry(retry + 1); }}>Retry connection</Button>}</>}
        <div className="auth-note"><KeyRound size={15} /> Single-owner access</div>
      </div>
    </main>
  </div>;
}

export function PaymentsTable({ list, onSelect }: { list: Payment[]; onSelect: (id: string) => void }) {
  if (!list.length) return <Empty>Payments will appear here after your first checkout.</Empty>;
  return <div className="table-scroll"><table><thead><tr><th>Merchant</th><th>Status</th><th>Amount</th><th><span className="sr-only">Details</span></th></tr></thead>
    <tbody>{list.map(p => <tr key={p.id}><td><span className="merchant-name"><BadgeCheck size={17} />{p.merchant.name}</span></td>
      <td><span className={`state-pill state-${p.status.toLowerCase()}`}>{title(p.status)}</span></td><td className="amount">{money(p.amount, p.currency)}</td>
      <td><Button variant="quiet" onClick={() => onSelect(p.id)} aria-label={`View ${p.merchant.name} payment ${p.id}`}><ArrowUpRight size={17} /></Button></td></tr>)}</tbody>
  </table></div>;
}
