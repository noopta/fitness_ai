// App-only gate: /login, /register and /signup render this instead of the auth
// forms (design handoff "Landing App Only v2", README §5). Sign-up and sign-in
// happen in the mobile app; the APIs stay up for it. The old auth pages stay
// in the repo, unrouted. "Delete your account" stays reachable in the footer.
import { useMemo } from "react";
import { Link } from "wouter";
import { Navbar } from "@/components/Navbar";
import { SEO } from "@/components/SEO";
import { SiteFooter } from "@/components/landing/SiteFooter";
import { AppStoreBadge } from "@/components/landing/AppStoreBadge";
import { AppQR } from "@/components/landing/AppQR";
import { APP_DEEP_LINK, isMobileDevice, trackStoreClick } from "@/lib/appLinks";

export default function AppOnlyGate() {
  const mobile = useMemo(() => isMobileDevice(), []);
  return (
    <div className="page flex min-h-screen flex-col">
      <SEO title="Axiom is in the app now" noIndex />
      <Navbar variant="full" />
      <main className="flex flex-1 items-center justify-center" style={{ padding: "80px 16px" }} data-testid="app-only-gate">
        <div className="flex w-full flex-col items-center text-center" style={{ maxWidth: 440 }}>
          <img src="/axiom-icon.png" alt="" width={56} height={56} style={{ width: 56, height: 56, borderRadius: 14 }} />
          <div style={{ marginTop: 28, fontSize: 11, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase", color: "#71717a" }}>Sign in</div>
          <h1 style={{ margin: "8px 0 0", fontSize: 34, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1, textWrap: "balance" as any }}>
            Axiom is in the app now.
          </h1>
          <p style={{ margin: "14px 0 0", fontSize: 15, lineHeight: 1.6, color: "#71717a", textWrap: "pretty" as any }}>
            Signing up and signing in have moved to the mobile app. Your account, program and history are there — sign in with the account you already use.
          </p>

          <div className="flex flex-col items-center" style={{ marginTop: 28, gap: 10 }}>
            <AppStoreBadge store="apple" placement="app_only_gate" size="lg" />
            <AppStoreBadge store="google" placement="app_only_gate" size="lg" />
          </div>
          <AppQR size={88} body="Scan with your phone's camera." textWidth={150} className="mt-7" />

          <div className="flex flex-wrap items-center justify-center" style={{ marginTop: 32, gap: 24 }}>
            {mobile && (
              <a
                href={APP_DEEP_LINK}
                onClick={() => trackStoreClick("apple", "app_only_gate")}
                style={{ fontSize: 15, fontWeight: 600, color: "#A51C30" }}
                data-testid="open-axiom"
              >
                Open Axiom →
              </a>
            )}
            <Link href="/" style={{ fontSize: 15, color: "#71717a" }} data-testid="back-home">← Back to home</Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
