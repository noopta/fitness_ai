// Social proof directly after the hero (SOCIAL_PROOF_SPEC.md, design
// "Landing App Only v3"): a featured athlete, "Also training with Axiom", a
// scrolling strip of member reviews and DMs that open in full, and an
// Instagram band. Quotes are verbatim; see data/socialProof.ts.
import { useEffect, useRef, useState } from "react";
import { Instagram } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { WebAnalytics } from "@/lib/analytics";
import { SOCIAL, trackInstagram, type InstagramPlacement } from "@/lib/appLinks";
import { ALSO_TRAINING, APP_STORE_AVERAGE, FEATURED_ATHLETE, MEMBER_PROOF, type Athlete, type AthletePhoto, type Proof } from "@/data/socialProof";

const ENTER = "cubic-bezier(.16,1,.3,1)";
const ADVANCE_MS = 4500;
const HOLD_MS = 8000;

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

/** Stacked photos crossfading every 4.5 s; a dot jumps to a photo and holds auto-advance for 8 s. */
export function PhotoCrossfade({ photos, className = "" }: { photos: AthletePhoto[]; className?: string }) {
  const reduced = useReducedMotion();
  const [idx, setIdx] = useState(0);
  const heldAt = useRef(0);
  useEffect(() => {
    if (photos.length < 2 || reduced) return;
    const t = window.setInterval(() => {
      if (Date.now() - heldAt.current < HOLD_MS) return;
      setIdx((i) => (i + 1) % photos.length);
    }, ADVANCE_MS);
    return () => window.clearInterval(t);
  }, [photos.length, reduced]);
  return (
    <div className={`relative aspect-[4/5] overflow-hidden rounded-xl bg-[#f4f4f5] ${className}`} data-testid="photo-crossfade">
      {photos.map((p, i) => (
        <img
          key={p.src}
          src={p.src}
          alt={p.alt}
          width={p.width}
          height={p.height}
          loading="lazy"
          decoding="async"
          aria-hidden={i !== idx || undefined}
          className="absolute inset-0 h-full w-full object-cover"
          style={{ objectPosition: p.pos, opacity: i === idx ? 1 : 0, transition: reduced ? "none" : `opacity 900ms ${ENTER}` }}
        />
      ))}
      {photos.length > 1 && (
        <div className="absolute bottom-3 left-3 flex gap-1.5">
          {photos.map((p, i) => (
            <button
              key={p.src}
              type="button"
              aria-label={`Show photo: ${p.alt}`}
              aria-pressed={i === idx}
              onClick={() => { heldAt.current = Date.now(); setIdx(i); }}
              className="h-1.5 rounded-full border-0 bg-white p-0"
              style={{ width: i === idx ? 18 : 6, opacity: i === idx ? 1 : 0.6, transition: `width 450ms ${ENTER}` }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Handle({ athlete }: { athlete: Athlete }) {
  return (
    <a
      href={athlete.ig}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${athlete.name} on Instagram`}
      onClick={() => trackInstagram(`athlete_${athlete.key}` as InstagramPlacement)}
      className="inline-flex items-center gap-1.5 self-start text-[14px] font-semibold text-[#09090b] transition-colors hover:text-[#71717a]"
    >
      <Instagram className="h-3.5 w-3.5" aria-hidden="true" />
      {athlete.handle} →
    </a>
  );
}

const eyebrowCls = "text-[11px] font-bold uppercase tracking-[.12em] text-[#71717a]";

function ProofCard({ p, onOpen, tabbable }: { p: Proof; onOpen: () => void; tabbable: boolean }) {
  const appstore = p.src === "appstore";
  return (
    <button
      type="button"
      onClick={onOpen}
      tabIndex={tabbable ? 0 : -1}
      aria-hidden={tabbable ? undefined : true}
      aria-label={`${p.who}${appstore ? ", App Store review" : `, ${p.platform}`}, ${p.date}. Read in full`}
      className="flex w-80 flex-none snap-start flex-col gap-2.5 rounded-2xl bg-[#1c1c1e] px-5 py-[18px] text-left text-white transition-colors hover:bg-[#262628] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-zinc-400"
    >
      <span className="flex items-center gap-2">
        <span className="grid h-[22px] w-[22px] place-items-center rounded-md bg-[#3a3a3c] text-[11px] font-bold">{appstore ? "★" : "@"}</span>
        <span className="text-[12px] font-semibold text-white/90">{p.platform}</span>
        <span className="ml-auto text-[12px] text-white/55">{p.date}</span>
      </span>
      {appstore && p.title ? (
        <span className="text-[15px] font-semibold">{p.title} <span className="text-[12px] tracking-[1px]">★★★★★</span></span>
      ) : null}
      <span className="line-clamp-5 whitespace-pre-line text-[14px] leading-[1.45] text-white/80">{p.text}</span>
      <span className="flex justify-between gap-3 text-[12px] text-white/55">
        <span>{p.who}{appstore ? " · App Store" : ""}</span>
        <span className="whitespace-nowrap font-semibold text-white">Read →</span>
      </span>
    </button>
  );
}

export function SocialProofV2() {
  const reduced = useReducedMotion();
  const [hover, setHover] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const openCard = open === null ? null : MEMBER_PROOF[open];
  const athlete = FEATURED_ATHLETE;
  // The strip is the list twice, for a seamless loop; the copy is hidden from
  // assistive tech and the tab order. Reduced motion: one static, scrollable row.
  const strip = reduced ? MEMBER_PROOF.map((p, i) => ({ p, i, copy: false })) : [...MEMBER_PROOF, ...MEMBER_PROOF].map((p, k) => ({ p, i: k % MEMBER_PROOF.length, copy: k >= MEMBER_PROOF.length }));

  return (
    <section className="border-t border-zinc-200 bg-white pb-[88px] pt-24" data-testid="social-proof" aria-labelledby="social-proof-title">
      <div className="mx-auto max-w-[1024px] px-4">
        {/* 5.0 Header */}
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-[560px]">
            <div className="inline-flex rounded-full border border-[#e4e4e7] bg-[rgba(244,244,245,.5)] px-4 py-1.5 text-[12px] font-medium text-[#71717a]">From athletes and members</div>
            <h2 id="social-proof-title" className="mt-5 font-bold leading-[1.1] tracking-[-0.02em] text-pretty" style={{ fontSize: "clamp(30px, 4vw, 40px)" }}>In their words.</h2>
            <p className="mt-3.5 text-[16px] leading-[1.6] text-[#71717a] text-pretty">Fighters, lifters and everyday members training with Axiom. Reviews and messages shown as sent.</p>
          </div>
          <div className="flex items-baseline gap-2.5" data-testid="app-store-average">
            <span className="text-[44px] font-bold tracking-[-0.04em] tabular-nums">{APP_STORE_AVERAGE}</span>
            <span className="text-[13px] leading-[1.4] text-[#71717a]"><span aria-hidden="true">★★★★★</span><span className="sr-only">5 stars</span><br />App Store average</span>
          </div>
        </div>

        {/* 5.1 Featured athlete */}
        <div className="mt-14 grid items-center gap-12" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))" }}>
          <PhotoCrossfade photos={athlete.photos} />
          <div className="flex flex-col gap-4">
            <div className={eyebrowCls}>{athlete.eyebrow}</div>
            <div className="font-bold leading-[1.05] tracking-[-0.02em]" style={{ fontSize: "clamp(30px, 3.6vw, 40px)" }}>{athlete.name}</div>
            <Handle athlete={athlete} />
            <div className="flex flex-wrap gap-1.5">
              {athlete.chips?.map((c) => (
                <span key={c} className="whitespace-nowrap rounded-full border border-[#e4e4e7] px-3 py-1 text-[13px] font-medium">{c}</span>
              ))}
            </div>
            <blockquote className="mt-3 font-semibold leading-[1.4] tracking-[-0.01em] text-pretty" style={{ fontSize: "clamp(20px, 2.2vw, 24px)" }}>
              “{athlete.quote}”
            </blockquote>
            <div className="text-[14px] text-[#71717a]">{athlete.footnote}</div>
          </div>
        </div>

        {/* 5.2 Also training with Axiom */}
        <div className="mt-[88px] border-t border-[#e4e4e7] pt-10">
          <h3 className="text-[20px] font-semibold tracking-[-0.01em]">Also training with Axiom</h3>
          <div className="mt-7 grid gap-8" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(280px, 100%), 1fr))" }}>
            {ALSO_TRAINING.map((a) => (
              <div key={a.key} className="flex flex-col gap-4" data-athlete={a.key}>
                <PhotoCrossfade photos={a.photos} />
                <div className="flex flex-col gap-1.5">
                  <div className={eyebrowCls}>{a.eyebrow}</div>
                  <div className="text-[24px] font-bold tracking-[-0.02em]">{a.name}</div>
                  <Handle athlete={a} />
                  {a.status ? <div className="text-[15px] leading-[1.5] text-[#71717a]">{a.status}</div> : null}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 5.3 From members: label row */}
        <div className="mt-[88px] flex flex-wrap items-baseline justify-between gap-3">
          <h3 className="text-[20px] font-semibold tracking-[-0.01em]">From members</h3>
          <div className="text-[13px] text-[#71717a]">Tap a card to read it in full</div>
        </div>
      </div>

      {/* 5.3 The strip, full bleed */}
      <div
        className={`mt-6 ${reduced ? "snap-x snap-mandatory overflow-x-auto px-4" : "overflow-hidden"}`}
        style={{ WebkitMaskImage: "linear-gradient(90deg, transparent, #000 6%, #000 94%, transparent)", maskImage: "linear-gradient(90deg, transparent, #000 6%, #000 94%, transparent)" }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        data-testid="proof-strip"
      >
        <div
          className="flex w-max items-start gap-4"
          style={reduced ? undefined : { animation: "ax-marquee 70s linear infinite", animationPlayState: hover || open !== null ? "paused" : "running" }}
        >
          {strip.map(({ p, i, copy }, k) => (
            <ProofCard key={k} p={p} tabbable={!copy} onOpen={() => { setOpen(i); WebAnalytics.proofCardOpened(i); }} />
          ))}
        </div>
      </div>

      {/* 5.4 Instagram band */}
      <div className="mx-auto mt-14 max-w-[1024px] px-4">
        <a
          href={SOCIAL.instagram}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => trackInstagram("social_proof_band")}
          className="flex flex-wrap items-center gap-x-6 gap-y-4 rounded-2xl border border-[#e4e4e7] px-6 py-5 text-[#09090b] transition-colors hover:bg-[rgba(9,9,11,.03)]"
          data-testid="instagram-band"
        >
          <span className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-[#09090b] text-white"><Instagram className="h-[22px] w-[22px]" aria-hidden="true" /></span>
          <span className="min-w-[220px] flex-1">
            <span className="block text-[17px] font-semibold">More from athletes and members on Instagram</span>
            <span className="mt-0.5 block text-[14px] text-[#71717a]">Training clips, member stories and updates · {SOCIAL.handle}</span>
          </span>
          <span className="whitespace-nowrap text-[15px] font-semibold">Follow on Instagram →</span>
        </a>
      </div>

      {/* Full text. Radix restores focus to the card that opened it. */}
      <Dialog open={open !== null} onOpenChange={(o) => { if (!o) setOpen(null); }}>
        {openCard ? (
          <DialogContent
            className="max-h-[85vh] max-w-[520px] gap-4 overflow-auto rounded-[20px] border-0 bg-[#1c1c1e] p-7 text-white sm:rounded-[20px]"
            data-testid="proof-dialog"
            overlayClassName="bg-[rgba(9,9,11,.45)]"
            showClose={false}
          >
            <div className="flex items-center gap-2.5">
              <span className="grid h-[26px] w-[26px] place-items-center rounded-[7px] bg-[#3a3a3c] text-[12px] font-bold">{openCard.src === "appstore" ? "★" : "@"}</span>
              <span className="text-[13px] font-semibold">{openCard.platform}</span>
              <span className="text-[13px] text-white/55">{openCard.date}</span>
              <button type="button" onClick={() => setOpen(null)} className="ml-auto bg-transparent p-1 text-[15px] font-semibold text-white">Close</button>
            </div>
            {openCard.src === "appstore" && openCard.title ? (
              <DialogTitle className="text-[18px] font-semibold">{openCard.title} <span className="text-[13px] tracking-[1px]">★★★★★</span></DialogTitle>
            ) : (
              <DialogTitle className="sr-only">Message from {openCard.who}</DialogTitle>
            )}
            <DialogDescription asChild>
              <div className="whitespace-pre-line text-[17px] leading-[1.55] text-white/90 text-pretty" data-testid="proof-full-text">{openCard.text}</div>
            </DialogDescription>
            <div className="border-t border-white/[.14] pt-3.5 text-[14px] text-white/65">
              <strong className="font-semibold text-white">{openCard.who}</strong>
              {openCard.role ? `, ${openCard.role}` : openCard.src === "appstore" ? " · App Store review" : ""}
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  );
}
