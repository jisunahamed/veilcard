import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./wallet.css";

export const metadata: Metadata = {
  title: "VeilCard",
  description: "A private wallet and payment lab",
  robots: { index: false, follow: false },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
