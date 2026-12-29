import { useEffect, useState } from "react";
import { Link } from "wouter";
import { motion } from "framer-motion";
import { ArrowRight, Check, Zap, FlaskConical, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/context/AuthContext";
import { Navbar } from "@/components/Navbar";
import { BrandLogo } from "@/components/BrandLogo";
import { WebAnalytics, trackPageTime } from "@/lib/analytics";
import { SEO } from "@/components/SEO";
import { startProCheckout } from "@/lib/checkout";
import { getStoredReferralCode } from "@/lib/referral";
import { ReferralCodeField } from "@/components/ReferralCodeField";
import { GetAppLink } from "@/components/landing/GetAppLink";
import { appStoreUrl, storeClickPing, trackStoreClick } from "@/lib/appLinks";
import { PRO_PRICE, AUTO_RENEW_DISCLOSURE } from "@/lib/pricing";

const FREE_LIMIT = 2;

const tiers = [
  {
    id: "free",
    name: "Free",
    price: "$0",
    period: "forever",
    description: "A limited preview to test Axiom — great for first insights, not full optimization.",
    cta: "Download the App",
    ctaVariant: "outline" as const,
    href: null,
    badge: null,
    features: [
      `${FREE_LIMIT} diagnostic analyses per day to test the engine`,
      "All 9 supported lifts (including Olympic lifts)",
      "AI diagnostic interview + limiter identification",
      "Basic accessory prescription",
      "Share your analysis results",
    ],
    missing: [
      "Personalized full program creation around your life and goals",
      "Adaptive nutrition intelligence + proactive recommendations",
      "Strength profiling that learns over time and predicts weak points",
      "24/7 AI coach chat for workout and nutrition Q&A",
      "Photo scan + text-to-calorie logging",
      "Social feed, friends, and direct messages",
      "Unlimited analyses and complete history memory",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    price: PRO_PRICE,
    period: "per month",
    description: "Your full AI performance stack: personalized programming, adaptive nutrition intelligence, strength optimization, and 24/7 coaching.",
    cta: "Upgrade to Pro",
    ctaVariant: "default" as const,
    href: null, // handled by onClick
    badge: "Most popular",
    features: [
      "Programs engineered around YOU using current strength science — goal, schedule, equipment, and recovery profile included",
      "Adaptive nutrition engine that learns your foods and maps impact on gym performance, day-to-day energy, and mental sharpness",
      "Proactive nutrition coaching — not just tracking. Get next-best meal and macro adjustments before you stall",
      "Strength profiling engine that gets smarter with every log, predicts weak points early, and surfaces optimization plays to keep progress moving",
      "24/7 fine-tuned AI coaching chat for workout and nutrition Q&A — instant, specific, and context-aware",
      "Photo scan meal logging to calorie/macro tracking in seconds",
      "Type what you ate for instant AI calorie and macro extraction when you can’t scan",
      "Social layer included: share updates to feed, add friends, and direct message training partners",
      "Unlimited diagnostic analyses + full history so every cycle compounds instead of resetting",
    ],
    missing: [],
  },
];

export default function Pricing() {
  const { user } = useAuth();
  // Affiliates give out codes (typed here) rather than links; a ?ref= link
  // pre-fills it. Stored in localStorage so a signed-out visitor keeps it
  // through sign-in / registration.
  const [referralCode, setReferralCode] = useState<string | null>(() => getStoredReferralCode());

  useEffect(() => {
    WebAnalytics.pricingViewed();
    return trackPageTime('pricing');
  }, []);

  async function handleProClick() {
    WebAnalytics.upgradeTapped('pricing_page');
    // Goes through /payments/create-checkout (same-tab redirect) — see
    // lib/checkout.ts for the full reasoning. The old direct payment link
    // opened a new tab that mobile/in-app browsers silently blocked, AND
    // created duplicate Stripe customers on every use.
    await startProCheckout({ referralCode });
  }

  return (
    <div className="page">
      <SEO
        title="Pricing — Free & Pro Plans"
        description="Start free with 2 lift diagnostics per day. Upgrade to Pro for unlimited diagnostics, AI coaching, personalized programs, nutrition planning, and more."
        canonical="/pricing"
        jsonLd={{
          "@context": "https://schema.org",
          "@type": "PriceSpecification",
          "price": "0",
          "priceCurrency": "USD",
          "description": "Free lift diagnostic — no credit card required"
        }}
      />
      <Navbar variant="full" />

      <main className="container-tight">
        <section className="py-16 sm:py-24">
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
            className="text-center"
          >
            <div className="inline-flex items-center gap-2 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground mb-6">
              <Zap className="h-3.5 w-3.5" />
              Simple pricing
            </div>
            <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
              Start free. Upgrade when ready.
            </h1>
            <p className="mt-4 text-base text-muted-foreground max-w-xl mx-auto leading-relaxed">
              Start free with {FREE_LIMIT} diagnostics/day and experience Axiom firsthand.
              Upgrade to Pro for personalized programming, adaptive nutrition, strength profiling, 24/7 coaching, social features, and unlimited analyses.
            </p>
          </motion.div>

          <div className="mt-12 grid gap-6 lg:grid-cols-2 max-w-3xl mx-auto">
            {tiers.map((tier, i) => (
              <motion.div
                key={tier.id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5, delay: i * 0.1, ease: [0.16, 1, 0.3, 1] }}
              >
                <Card className={`relative card-min rounded-2xl p-7 h-full flex flex-col ${tier.id === "pro" ? "border-primary/50 shadow-md" : ""}`}>
                  {tier.badge && (
                    <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                      <span className="inline-flex items-center rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">
                        {tier.badge}
                      </span>
                    </div>
                  )}

                  <div>
                    <div className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
                      {tier.name}
                    </div>
                    <div className="mt-2 flex items-baseline gap-1">
                      <span className="text-4xl font-semibold tracking-tight">{tier.price}</span>
                      <span className="text-sm text-muted-foreground">/ {tier.period}</span>
                    </div>
                    <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
                      {tier.description}
                    </p>
                  </div>

                  <div className="mt-6 space-y-2.5 flex-1">
                    {tier.features.map((f) => (
                      <div key={f} className="flex items-start gap-2.5 text-sm">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" strokeWidth={2.5} />
                        <span>{f}</span>
                      </div>
                    ))}
                    {tier.missing.map((f) => (
                      <div key={f} className="flex items-start gap-2.5 text-sm text-muted-foreground/50">
                        <span className="mt-0.5 h-4 w-4 shrink-0 flex items-center justify-center text-muted-foreground/30 text-xs">—</span>
                        <span>{f}</span>
                      </div>
                    ))}
                  </div>

                  {tier.id === "pro" && (
                    <div className="mt-5 rounded-xl bg-primary/5 border border-primary/15 px-4 py-3 space-y-2">
                      <p className="text-[10px] font-bold uppercase tracking-widest text-primary">Built on science, not opinion</p>
                      <div className="space-y-1.5">
                        {[
                          { icon: FlaskConical, text: "Built on established strength-training and nutrition science" },
                          { icon: ShieldCheck, text: "Biologically accurate: uses Mifflin-St Jeor, RPE/RIR, strength ratios" },
                        ].map(({ icon: Icon, text }) => (
                          <div key={text} className="flex items-start gap-2 text-[11px] text-muted-foreground">
                            <Icon className="h-3.5 w-3.5 text-primary shrink-0 mt-0.5" strokeWidth={1.8} />
                            {text}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-6">
                    {tier.id === "free" ? (
                      user ? (
                        user.tier === "free" ? (
                          <p className="w-full text-center text-sm font-semibold text-muted-foreground py-2">
                            Current Plan
                          </p>
                        ) : null
                      ) : (
                        <GetAppLink placement="pricing" variant="outline" label={tier.cta} className="w-full rounded-xl" />
                      )
                    ) : user?.tier === "pro" ? (
                      <p className="w-full text-center text-sm font-semibold text-muted-foreground py-2">
                        Current Plan
                      </p>
                    ) : !user ? (
                      <GetAppLink placement="pricing" label="Download the App" className="w-full rounded-xl bg-gradient-to-r from-primary to-blue-600 font-semibold shadow-lg hover:shadow-xl" />
                    ) : (
                      <Button
                        variant={tier.ctaVariant}
                        className="w-full rounded-xl bg-gradient-to-r from-primary to-blue-600 font-semibold shadow-lg hover:shadow-xl"
                        onClick={handleProClick}
                      >
                        {tier.cta}
                        <ArrowRight className="ml-2 h-4 w-4" />
                      </Button>
                    )}
                    {tier.id === "pro" && user && user.tier !== "pro" && user.tier !== "enterprise" && (
                      <ReferralCodeField value={referralCode} onChange={setReferralCode} className="mt-3" />
                    )}
                    {tier.id === "pro" && (
                      <p className="mt-2 text-center text-[11px] leading-snug text-muted-foreground" data-testid="auto-renew-disclosure">
                        {AUTO_RENEW_DISCLOSURE}
                      </p>
                    )}
                  </div>
                </Card>
              </motion.div>
            ))}
          </div>

          {!user && (
            <p className="mt-8 text-center text-sm text-muted-foreground" data-testid="subscriptions-in-app">
              Subscriptions are managed in the app.
            </p>
          )}

          {/* Current plan indicator */}
          {user && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.4 }}
              className="mt-8 text-center text-sm text-muted-foreground"
            >
              You're currently on the{" "}
              <span className="font-semibold text-foreground capitalize">{user.tier}</span> plan.
              {user.tier === "free" && (
                <span> Upgrade to Pro to unlock personalized programming, adaptive nutrition, strength profiling, 24/7 coaching, social features, and unlimited analyses.</span>
              )}
              {user.tier !== "free" && (
                <span> Thanks for supporting Axiom!</span>
              )}
            </motion.div>
          )}
        </section>

        {/* FAQ */}
        <section className="pb-16 sm:pb-24 max-w-2xl mx-auto">
          <h2 className="text-xl font-semibold tracking-tight mb-6 text-center">
            Frequently asked questions
          </h2>
          <div className="space-y-4">
            {[
              {
                q: "What do I actually unlock with Pro?",
                a: "Pro unlocks your full AI performance stack: personalized programming, adaptive nutrition intelligence, evolving strength profiling, 24/7 coaching chat, social feed, friends, messaging, and unlimited diagnostics/history.",
              },
              {
                q: "How is Pro nutrition different from a normal macro tracker?",
                a: "Axiom's nutrition engine learns your food patterns over time and links them to gym output, recovery, day-to-day energy, and mental sharpness — then proactively recommends adjustments.",
              },
              {
                q: "How does strength profiling help me avoid plateaus?",
                a: "As you log more sessions, Axiom builds a deeper strength profile, detects likely weak points early, and surfaces targeted optimizations so progress keeps compounding.",
              },
              {
                q: "Can I log meals quickly without typing everything manually?",
                a: "Yes. Pro includes both photo-scan meal logging and text-to-calorie parsing. Snap your plate or describe what you ate, and Axiom converts it into usable nutrition data.",
              },
              {
                q: "Is coaching chat really included in Pro?",
                a: "Yes — 24/7 workout and nutrition Q&A is included. Responses are context-aware and grounded in your diagnostic history, current program phase, and logged nutrition patterns.",
              },
              {
                q: "Can I cancel Pro anytime?",
                a: `Absolutely. Pro is month-to-month and renews automatically at ${PRO_PRICE}/month until cancelled. Cancel anytime in Settings → Billing (the secure Stripe customer portal) and you'll keep access through the end of your paid period.`,
              },
            ].map(({ q, a }) => (
              <Card key={q} className="card-min rounded-2xl p-5">
                <div className="text-sm font-semibold">{q}</div>
                <div className="mt-2 text-sm text-muted-foreground leading-relaxed">{a}</div>
              </Card>
            ))}
          </div>
        </section>

        <footer className="border-t py-10">
          <div className="flex flex-col gap-2 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <BrandLogo height={24} className="h-6 w-auto" />
              <span>Axiom - AI-Powered Lift Diagnostics</span>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <Link href="/" className="hover:text-foreground">Home</Link>
              <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
              <Link href="/terms" className="hover:text-foreground">Terms</Link>
              <a href={appStoreUrl("web-pricing")} ping={storeClickPing("pricing")} target="_blank" rel="noopener noreferrer" onClick={() => trackStoreClick("apple", "pricing")} className="hover:text-foreground">Get the app</a>
            </div>
          </div>
        </footer>
      </main>
    </div>
  );
}
