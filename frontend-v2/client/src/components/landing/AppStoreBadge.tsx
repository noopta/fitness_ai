// App Store / Google Play badges — every primary CTA on the site is one of
// these (app-only acquisition). The Play badge reads its state from
// PLAY_STORE_URL: "COMING SOON ON" at 55% opacity until that is set, then a
// live "GET IT ON" link, everywhere at once.
//
// Sizes (design handoff "Landing App Only v2", README §2/§4/§5):
//   sm  the small light lozenge (rows of badges, blog/fix pages).
//   lg  the primary CTA. App Store: ink box, 26×28 glyph, "App Store" 20/700.
//       Google Play: the larger secondary, 10px 18px, "Google Play" 15/700.
//   inverse  for dark sections: App Store becomes a white box with ink text;
//       Google Play goes translucent with a 25% white border.
import { appStoreUrl, PLAY_STORE_URL, storeClickPing, trackStoreClick, type Store, type StorePlacement } from "@/lib/appLinks";

interface Props {
  store: Store;
  /** Where the badge sits, for analytics. */
  placement?: StorePlacement;
  size?: "sm" | "lg";
  inverse?: boolean;
  /** Old name for `inverse`. */
  dark?: boolean;
  /** Overrides the store URL from appLinks (tests, previews). */
  href?: string;
  /** Overrides the Play state from appLinks. */
  comingSoon?: boolean;
  onClick?: () => void;
  className?: string;
}

const APPLE = "M17.05 12.04c.02-2.27 1.86-3.36 1.94-3.41-1.06-1.55-2.71-1.76-3.29-1.78-1.39-.14-2.73.83-3.44.83-.72 0-1.81-.81-2.98-.79-1.53.02-2.95.89-3.74 2.27-1.6 2.77-.41 6.86 1.14 9.1.76 1.1 1.66 2.33 2.84 2.29 1.14-.05 1.57-.74 2.95-.74s1.77.74 2.98.71c1.23-.02 2.01-1.11 2.76-2.22.87-1.27 1.23-2.51 1.25-2.57-.03-.01-2.39-.92-2.41-3.69zM14.91 5.32c.62-.76 1.05-1.81.93-2.86-.9.04-2 .6-2.65 1.36-.58.66-1.09 1.74-.96 2.76 1.01.08 2.05-.51 2.68-1.26z";
const PLAY = "M3.609 1.814 13.792 12 3.61 22.186a.996.996 0 0 1-.61-.92V2.734a1 1 0 0 1 .609-.92zm10.89 10.893 2.355 2.354-10.51 5.91zM6.345 2.029 16.85 7.94l-2.353 2.353zM20.16 10.81c.692.439.692 1.939.001 2.378l-2.566 1.443-2.834-2.831 2.835-2.832z";

interface Look { bg: string; border: string; fg: string; eyebrow: string; pad: string; radius: number; gap: number; glyph: [number, number]; eyebrowPx: number; namePx: number; nameTrack: string; shadow?: string }

function look(store: Store, lg: boolean, onInk: boolean): Look {
  if (!lg) {
    return {
      bg: onInk ? "rgba(255,255,255,0.06)" : "#ffffff", border: onInk ? "rgba(255,255,255,0.25)" : "#e4e4e7",
      fg: onInk ? "#ffffff" : "#09090b", eyebrow: onInk ? "rgba(255,255,255,0.6)" : "#71717a",
      pad: "8px 14px", radius: 12, gap: 10, glyph: [20, 22], eyebrowPx: 9, namePx: 13.5, nameTrack: "-0.01em",
    };
  }
  if (store === "apple") {
    return onInk
      ? { bg: "#ffffff", border: "#ffffff", fg: "#09090b", eyebrow: "#52525b", pad: "12px 22px 12px 18px", radius: 14, gap: 12, glyph: [26, 28], eyebrowPx: 11, namePx: 20, nameTrack: "-0.02em" }
      : { bg: "#09090b", border: "#09090b", fg: "#ffffff", eyebrow: "rgba(255,255,255,0.72)", pad: "12px 22px 12px 18px", radius: 14, gap: 12, glyph: [26, 28], eyebrowPx: 11, namePx: 20, nameTrack: "-0.02em", shadow: "0 14px 44px -28px rgba(0,0,0,.6)" };
  }
  return onInk
    ? { bg: "rgba(255,255,255,0.06)", border: "rgba(255,255,255,0.25)", fg: "#ffffff", eyebrow: "rgba(255,255,255,0.7)", pad: "14px 18px", radius: 14, gap: 12, glyph: [20, 22], eyebrowPx: 10, namePx: 15, nameTrack: "-0.01em" }
    : { bg: "#ffffff", border: "#e4e4e7", fg: "#09090b", eyebrow: "#71717a", pad: "10px 18px", radius: 14, gap: 12, glyph: [20, 22], eyebrowPx: 10, namePx: 15, nameTrack: "-0.01em" };
}

export function AppStoreBadge({ store, placement, size = "sm", inverse, dark, href, comingSoon, onClick, className = "" }: Props) {
  const onInk = inverse ?? dark ?? false;
  const url = href ?? (store === "apple" ? appStoreUrl(`web-${placement ?? "badge"}`) : PLAY_STORE_URL ?? undefined);
  const soon = comingSoon ?? (store === "google" && !PLAY_STORE_URL);
  const lg = size === "lg";
  const name = store === "apple" ? "App Store" : "Google Play";
  const L = look(store, lg, onInk);

  const inner = (
    <span
      className="inline-flex items-center"
      style={{
        gap: L.gap, padding: L.pad, background: L.bg, border: `1px solid ${L.border}`, borderRadius: L.radius,
        boxShadow: L.shadow, opacity: soon ? 0.55 : 1, cursor: soon ? "default" : "pointer",
      }}
    >
      <svg width={L.glyph[0]} height={L.glyph[1]} viewBox="0 0 24 24" fill={L.fg} aria-hidden="true"><path d={store === "apple" ? APPLE : PLAY} /></svg>
      <span style={{ lineHeight: 1.15, textAlign: "left" }}>
        <span style={{ display: "block", fontSize: L.eyebrowPx, color: L.eyebrow, letterSpacing: store === "google" || !lg ? "0.04em" : undefined }}>
          {soon ? "COMING SOON ON" : store === "apple" ? "Download on the" : "GET IT ON"}
        </span>
        <span style={{ display: "block", fontSize: L.namePx, fontWeight: 700, color: L.fg, letterSpacing: L.nameTrack }}>{name}</span>
      </span>
    </span>
  );

  if (soon || !url) {
    return (
      <span
        data-store={store}
        aria-disabled={soon || undefined}
        aria-label={soon ? `Coming soon on ${store === "apple" ? "the App Store" : "Google Play"}` : `${name} badge`}
        className={`inline-block ${className}`}
      >
        {inner}
      </span>
    );
  }

  return (
    <a
      href={url}
      ping={store === "apple" ? storeClickPing(placement ?? "badge") : undefined}
      target="_blank"
      rel="noopener noreferrer"
      data-store={store}
      onClick={() => {
        if (placement) trackStoreClick(store, placement);
        onClick?.();
      }}
      aria-label={`Download Axiom on ${store === "apple" ? "the App Store" : "Google Play"}`}
      className={`inline-block rounded-[14px] transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-foreground/15 ${className}`}
    >
      {inner}
    </a>
  );
}

/** App Store then Google Play. `stack` puts Play under the App Store badge (hero, gate). */
export function StoreBadges({ placement, size = "sm", inverse = false, stack = false, className = "" }: { placement: StorePlacement; size?: "sm" | "lg"; inverse?: boolean; stack?: boolean; className?: string }) {
  return (
    <div className={`flex ${stack ? "flex-col items-start" : "flex-wrap items-center"} gap-2.5 ${className}`}>
      <AppStoreBadge store="apple" placement={placement} size={size} inverse={inverse} />
      <AppStoreBadge store="google" placement={placement} size={size} inverse={inverse} />
    </div>
  );
}
