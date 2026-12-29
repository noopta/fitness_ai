// App-only acquisition (design handoff "Landing App Only v2/v3": README,
// ENGINEERING_SPEC and SOCIAL_PROOF_SPEC).
// Every join / sign-up / get-started action on the site leads to the app.
// One place for the store links, so flipping PLAY_STORE_URL from null to a URL
// enables the Google Play badge everywhere with no other change.
import { WebAnalytics } from "@/lib/analytics";

/** Country-neutral: Apple redirects to the visitor's own storefront. */
export const APP_STORE_URL = "https://apps.apple.com/app/id6761032954";
/** null until the Android app ships: the Play badge shows "Coming soon". */
export const PLAY_STORE_URL: string | null = null;
/**
 * App Store campaign links (App Store Connect → App Analytics → Sources → Campaigns):
 * pt is the team's provider token, ct names the placement, so downloads are
 * attributed per channel. Until VITE_APPSTORE_PT is set, links stay plain.
 */
export const APP_STORE_PT: string = ((import.meta as any).env?.VITE_APPSTORE_PT ?? "").trim();
export function appStoreUrl(campaign: string): string {
  if (!APP_STORE_PT) return APP_STORE_URL;
  const ct = campaign.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").slice(0, 40);
  return `${APP_STORE_URL}?pt=${encodeURIComponent(APP_STORE_PT)}&ct=${ct}&mt=8`;
}
/**
 * Counts App Store clicks in our own server log, for the `ping` attribute of a
 * store link: the browser POSTs here as it follows the link. No cookie, no
 * identifier and no script, so it works on the static pages and does not
 * depend on analytics consent. nginx answers 204; aeo/scripts/weekly_report.py
 * adds the clicks up per placement.
 */
export function storeClickPing(placement: string): string {
  return `/c/app-store?p=${placement.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60)}`;
}
/** What the desktop QR code encodes. */
export const APP_QR_URL = appStoreUrl("web-qr");
/** Opens the installed app (mobileAlt app.json "scheme": "axiom"). */
export const APP_DEEP_LINK = "axiom://";

export type Store = "apple" | "google";
export type StorePlacement =
  | "nav" | "hero" | "member_proof" | "cta_section" | "app_only_gate"
  | "blog" | "fix" | "pricing" | "vs" | "tools" | "analysis" | "chat" | "verify_email";

/** The analytics label for each store (handoff: "App Store", "Google Play"). */
export const STORE_LABEL: Record<Store, string> = { apple: "App Store", google: "Google Play" };

/** Analytics for every store-badge or get-the-app click (R8): ctaClicked(label, placement). */
export function trackStoreClick(store: Store, placement: StorePlacement): void {
  WebAnalytics.ctaClicked(STORE_LABEL[store], placement);
}

/** Android live yet? Flips the copy below and the Play badge everywhere. */
export const androidLive = (): boolean => PLAY_STORE_URL != null;
/** Eyebrow next to the crimson dot (hero, gate, download section). */
export const platformLine = (): string => (androidLive() ? "Available on iPhone and Android" : "Now on iPhone · Android coming soon");
/** Step 01 in the download section. */
export const storeLine = (): string => (androidLive() ? "Free on the App Store and Google Play." : "Free on the App Store. Android is coming soon.");

// ── Instagram (SOCIAL_PROOF_SPEC §4) ───────────────────────────────────────────
export const SOCIAL = { instagram: "https://www.instagram.com/axiomtrainingapp/", handle: "@axiomtrainingapp" } as const;
export const ATHLETE_IG = {
  saeed: "https://www.instagram.com/saeed_abiissa/",
  youssef: "https://www.instagram.com/themorocandevil/",
  kavi: "https://www.instagram.com/kavi_l1fts/",
} as const;
export type InstagramPlacement = "nav" | "social_proof_band" | "footer" | "athlete_saeed" | "athlete_youssef" | "athlete_kavi";
export function trackInstagram(placement: InstagramPlacement): void {
  WebAnalytics.ctaClicked("instagram", placement);
}

/** iPhone, iPad or Android: where "Open Axiom" can open the installed app. */
export function isMobileDevice(ua: string = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean {
  return /iPhone|iPad|iPod|Android/i.test(ua);
}

/** The landing page's download section. */
export const DOWNLOAD_ANCHOR = "download";
const NAV_OFFSET = 70;

/**
 * "Get the App": on the landing page, scroll to #download (offset for the
 * sticky nav); anywhere else, go to /#download.
 */
export function goToDownload(pathname: string = typeof window === "undefined" ? "/" : window.location.pathname): void {
  if (typeof window === "undefined") return;
  const el = document.getElementById(DOWNLOAD_ANCHOR);
  if (pathname === "/" && el) {
    const top = el.getBoundingClientRect().top + window.scrollY - NAV_OFFSET;
    window.scrollTo({ top, behavior: "smooth" });
    return;
  }
  window.location.assign(`/#${DOWNLOAD_ANCHOR}`);
}
