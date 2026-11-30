// App-only gate: /login, /register and /signup render this instead of the auth
// forms. Sign-up and sign-in happen in the mobile app; the APIs stay up for it.
// The old auth pages stay in the repo, unrouted.
import { useMemo } from "react";
import { Link } from "wouter";
import { Navbar } from "@/components/Navbar";
import { SEO } from "@/components/SEO";
import { StoreBadges } from "@/components/landing/AppStoreBadge";
import { AppQR } from "@/components/landing/AppQR";
import { APP_DEEP_LINK, isMobileDevice, trackStoreClick } from "@/lib/appLinks";

export default function AppOnlyGate() {
  const mobile = useMemo(() => isMobileDevice(), []);
  return (
    <div className="page">
      <SEO title="Get the Axiom app" noIndex />
      <Navbar variant="full" />
      <main className="container-tight py-16 sm:py-24" data-testid="app-only-gate">
        <div className="mx-auto max-w-xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border bg-muted/50 px-4 py-1.5 text-xs font-medium text-muted-foreground">
            <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: 999, background: "#A51C30" }} />
            Now on iPhone · Android coming soon
          </div>
          <h1 className="mt-5 font-bold" style={{ fontSize: "clamp(30px, 5vw, 42px)", letterSpacing: "-0.03em", lineHeight: 1.08 }}>
            Axiom lives in the app
          </h1>
          <p className="mt-4 text-muted-foreground" style={{ fontSize: 16, lineHeight: 1.6 }}>
            Sign up and sign in happen in the Axiom app. Download it free, then create your account or sign in there.
            Your training, nutrition and coach history come with you.
          </p>

          <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
            <StoreBadges placement="app_only_gate" size="lg" className="justify-center" />
            <AppQR size={84} caption="Scan with your iPhone camera" />
          </div>

          {mobile && (
            <p className="mt-6">
              <a
                href={APP_DEEP_LINK}
                onClick={() => trackStoreClick("apple", "app_only_gate")}
                className="text-sm font-semibold text-foreground underline underline-offset-4"
                data-testid="open-axiom"
              >
                Already installed? Open Axiom →
              </a>
            </p>
          )}

          <p className="mt-10 text-xs text-muted-foreground">
            Want to delete your account? <Link href="/delete-account" className="underline underline-offset-2">See how</Link>, no sign-in needed.
          </p>
        </div>
      </main>
    </div>
  );
}
