// App Store / Google Play badges. Every primary CTA on the site is one of these
// (app-only acquisition). The Play badge reads its state from PLAY_STORE_URL:
// "Coming soon" (disabled, 55% opacity) until that is set, then a live link.
//
// size "sm": the light lozenge used in rows of badges.
// size "lg": the larger ink badge (20px "App Store") for primary CTAs.
// inverse: for dark sections (light badge on ink).
import { APP_STORE_URL, PLAY_STORE_URL, trackStoreClick, type Store, type StorePlacement } from "@/lib/appLinks";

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
}

function Glyph({ store, size, color }: { store: Store; size: number; color: string }) {
  return store === "apple" ? (
    <svg width={size} height={size + 2} viewBox="0 0 24 24" fill={color} aria-hidden="true">
      <path d="M17.05 12.04c.02-2.27 1.86-3.36 1.94-3.41-1.06-1.55-2.71-1.76-3.29-1.78-1.39-.14-2.73.83-3.44.83-.72 0-1.81-.81-2.98-.79-1.53.02-2.95.89-3.74 2.27-1.6 2.77-.41 6.86 1.14 9.1.76 1.1 1.66 2.33 2.84 2.29 1.14-.05 1.57-.74 2.95-.74s1.77.74 2.98.71c1.23-.02 2.01-1.11 2.76-2.22.87-1.27 1.23-2.51 1.25-2.57-.03-.01-2.39-.92-2.41-3.69zM14.91 5.32c.62-.76 1.05-1.81.93-2.86-.9.04-2 .6-2.65 1.36-.58.66-1.09 1.74-.96 2.76 1.01.08 2.05-.51 2.68-1.26z" />
    </svg>
  ) : (
    <svg width={size} height={size + 2} viewBox="0 0 24 24" fill={color} aria-hidden="true">
      <path d="M3.609 1.814 13.792 12 3.61 22.186a.996.996 0 0 1-.61-.92V2.734a1 1 0 0 1 .609-.92zm10.89 10.893 2.355 2.354-10.51 5.91zM6.345 2.029 16.85 7.94l-2.353 2.353zM20.16 10.81c.692.439.692 1.939.001 2.378l-2.566 1.443-2.834-2.831 2.835-2.832z" />
    </svg>
  );
}

export function AppStoreBadge({ store, placement, size = "sm", inverse, dark, href, comingSoon, onClick }: Props) {
  const onInk = inverse ?? dark ?? false;
  const url = href ?? (store === "apple" ? APP_STORE_URL : PLAY_STORE_URL ?? undefined);
  const soon = comingSoon ?? (store === "google" && !PLAY_STORE_URL);
  const lg = size === "lg";
  const name = store === "apple" ? "App Store" : "Google Play";

  // lg on white is an ink badge; lg on ink (inverse) is a white badge. sm stays a light lozenge.
  const solid = lg;
  const bg = solid ? (onInk ? "#ffffff" : "#09090b") : onInk ? "rgba(255,255,255,0.06)" : "#ffffff";
  const fg = solid ? (onInk ? "#09090b" : "#ffffff") : onInk ? "#ffffff" : "#09090b";
  const border = solid ? "transparent" : onInk ? "rgba(255,255,255,0.25)" : "var(--border, #e4e4e7)";
  const muted = solid ? (onInk ? "#52525b" : "rgba(255,255,255,0.7)") : onInk ? "rgba(255,255,255,0.6)" : "#71717a";

  const inner = (
    <span
      className="inline-flex items-center"
      style={{
        gap: lg ? 12 : 10,
        padding: lg ? "11px 20px 11px 16px" : "8px 14px",
        background: bg,
        border: `1px solid ${border}`,
        borderRadius: lg ? 14 : 12,
        opacity: soon ? 0.55 : 1,
        cursor: soon ? "default" : "pointer",
      }}
    >
      <Glyph store={store} size={lg ? 24 : 20} color={fg} />
      <span style={{ lineHeight: 1.15, textAlign: "left" }}>
        <span style={{ display: "block", fontSize: lg ? 10.5 : 9, color: muted, letterSpacing: "0.04em" }}>
          {soon ? "COMING SOON ON" : store === "apple" ? "Download on the" : "GET IT ON"}
        </span>
        <span style={{ display: "block", fontSize: lg ? 20 : 13.5, fontWeight: 700, color: fg, letterSpacing: "-0.01em" }}>
          {name}
        </span>
      </span>
    </span>
  );

  if (soon || !url) {
    return (
      <span
        data-store={store}
        aria-disabled={soon || undefined}
        aria-label={soon ? `Coming soon on ${store === "apple" ? "the App Store" : "Google Play"}` : `${name} badge`}
        className="inline-block"
      >
        {inner}
      </span>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      data-store={store}
      onClick={() => {
        if (placement) trackStoreClick(store, placement);
        onClick?.();
      }}
      aria-label={`Download Axiom on ${store === "apple" ? "the App Store" : "Google Play"}`}
      className="inline-block rounded-[14px] transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-foreground/15"
    >
      {inner}
    </a>
  );
}

/** The App Store badge and the Play badge side by side. */
export function StoreBadges({ placement, size = "sm", inverse = false, className = "" }: { placement: StorePlacement; size?: "sm" | "lg"; inverse?: boolean; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-2.5 ${className}`}>
      <AppStoreBadge store="apple" placement={placement} size={size} inverse={inverse} />
      <AppStoreBadge store="google" placement={placement} size={size} inverse={inverse} />
    </div>
  );
}
