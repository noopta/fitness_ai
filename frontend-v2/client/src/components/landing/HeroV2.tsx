// Hero v2 — the headline + a real iPhone screenshot of the Strength Profile.
// Spec: handoff §05. Three changes vs. the original hero:
//   • A right-column phone visual replaces the centered text-only layout.
//   • App Store badges (iOS live, Play "coming soon") sit beneath the CTA pair.
//   • A compact feature stack anchors the column before the user scrolls.
//     (It used to be a social-proof stack — "5.0 ★ App Store", "+24 lb avg.
//     bench", "87% broke a plateau" — with placeholder numbers; removed as
//     unsubstantiated claims. Only real, substantiated figures may go here.)
//
// The existing 5-pill stats row still sits below the hero grid — handoff calls
// it `HeroStatsRow` and keeps it unchanged. We pass that in as `statsRow`.

import { motion } from "framer-motion";
import { StoreBadges } from "./AppStoreBadge";
import { AppQR } from "./AppQR";
import { platformLine } from "@/lib/appLinks";

interface Props {
  /** Existing HeroStatsRow (the 5 stat pills) — rendered below the grid, unchanged from v1. */
  statsRow?: React.ReactNode;
}

/** Three compact, claim-free feature rows under the hero CTA pair. */
function HeroSocialProofStack() {
  const rows: Array<[string, string]> = [
    ["Diagnose", "the weak link behind a stuck lift"],
    ["Program", "around your limiter, equipment and schedule"],
    ["Adapt", "as you log — you approve every change"],
  ];
  return (
    <div
      className="flex flex-col"
      style={{ marginTop: 28, gap: 12, maxWidth: 460, borderTop: "1px solid #e4e4e7", paddingTop: 24 }}
    >
      {rows.map(([lead, rest]) => (
        <div key={lead} className="flex items-center gap-3 text-sm">
          <span style={{ fontWeight: 700, color: "#09090b" }}>{lead}</span>
          <span className="text-muted-foreground">{rest}</span>
        </div>
      ))}
    </div>
  );
}

/** Black iPhone bezel framing the hero screenshot. Aspect ratio locked at
 *  1:2.16 (iPhone 11+) so the height auto-derives from `width`. */
function PhoneImageFrame({ src, width = 300, alt }: { src: string; width?: number; alt: string }) {
  const innerWidth = width - 14;
  const innerHeight = Math.round(innerWidth * 2.16);
  return (
    <div
      style={{
        width,
        padding: 7,
        background: "#111111",
        borderRadius: 38,
        boxShadow:
          "0 30px 80px -30px rgba(0,0,0,0.45), 0 0 0 1px rgba(0,0,0,0.06), inset 0 1px 0 rgba(255,255,255,0.08)",
      }}
    >
      <div
        style={{
          background: "#ffffff",
          borderRadius: 32,
          overflow: "hidden",
          width: innerWidth,
          height: innerHeight,
        }}
      >
        <img
          src={src}
          alt={alt}
          loading="eager"
          decoding="async"
          width={innerWidth}
          height={innerHeight}
          style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "top", display: "block" }}
        />
      </div>
    </div>
  );
}

export function HeroV2({ statsRow }: Props) {
  return (
    <section className="pt-14 pb-16 sm:pt-20 sm:pb-24 overflow-hidden">
      <div className="container-tight">
        <div
          className="grid items-center gap-10 md:gap-14"
          style={{ gridTemplateColumns: "1fr" }}
        >
          {/* Two-column layout: text left, phone right. Collapses to single column on small screens. */}
          <div className="md:grid md:items-center md:gap-14" style={{ gridTemplateColumns: "1.05fr 0.95fr" }}>
            {/* Left — content stack */}
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55 }}
              className="max-w-xl mx-auto md:mx-0 text-center md:text-left"
            >
              <div className="inline-flex items-center gap-2 rounded-full border bg-muted/50 px-4 py-1.5 text-xs font-medium text-muted-foreground">
                <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: 999, background: "#A51C30" }} />
                {platformLine()}
              </div>
              <h1
                className="font-bold mt-5"
                style={{
                  fontSize: "clamp(36px, 5vw, 52px)",
                  letterSpacing: "-0.035em",
                  lineHeight: 1.04,
                  textWrap: "balance" as any,
                }}
              >
                Stop guessing.<br />Start training with precision.
              </h1>
              <p
                className="text-muted-foreground"
                style={{
                  marginTop: 18,
                  fontSize: 15,
                  lineHeight: 1.6,
                  maxWidth: 460,
                  textWrap: "pretty" as any,
                }}
              >
                Anakin, Axiom's AI fitness companion and personal trainer, tracks your training and nutrition as a system, building deep profiles our AI uses to proactively spot weakpoints, adapt your program, and push you toward your genetic potential.
              </p>

              {/* App-only acquisition: the store badges are the primary CTA. */}
              {/* Badge column (App Store, then Google Play) with the QR card beside it; wraps under on narrow screens. */}
              <div className="flex flex-wrap items-stretch justify-center md:justify-start" style={{ gap: 20, marginTop: 28 }}>
                <StoreBadges placement="hero" size="lg" stack className="items-center md:items-start" />
                <AppQR size={96} />
              </div>
              <p style={{ marginTop: 16, fontSize: 13, color: "#71717a" }}>
                Free to download. Sign up and sign in happen in the app.
              </p>

              <div className="hidden sm:block">
                <HeroSocialProofStack />
              </div>
            </motion.div>

            {/* Right — phone screenshot. Hidden on mobile to keep the hero compact. */}
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1 }}
              className="hidden md:flex justify-center relative"
            >
              {/* Soft radial wash behind the phone. */}
              <div
                className="absolute inset-0"
                style={{
                  background:
                    "radial-gradient(circle at 50% 50%, rgba(0,0,0,0.05) 0%, transparent 60%)",
                  zIndex: 0,
                }}
                aria-hidden="true"
              />
              <div style={{ position: "relative", zIndex: 1 }}>
                <PhoneImageFrame
                  src="/hero-phone-strength.png"
                  width={300}
                  alt="Axiom Strength Profile on iPhone — Anakin's reading and movement balance radar"
                />
              </div>
            </motion.div>
          </div>

          {/* Existing 5-stat row, unchanged. Rendered below the grid. */}
          {statsRow && (
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.2 }}
              style={{ marginTop: 56 }}
            >
              {statsRow}
            </motion.div>
          )}
        </div>
      </div>
    </section>
  );
}
