// App-only acquisition (spec: improvements/app_led_landing/instructions.md).
// Every join / sign-up / get-started action on the site leads to the app.
// One place for the store links, so flipping PLAY_STORE_URL from null to a URL
// enables the Google Play badge everywhere with no other change.
import { WebAnalytics } from "@/lib/analytics";

/** Country-neutral: Apple redirects to the visitor's own storefront. */
export const APP_STORE_URL = "https://apps.apple.com/app/id6761032954";
/** null until the Android app ships: the Play badge shows "Coming soon". */
export const PLAY_STORE_URL: string | null = null;
/** What the desktop QR code encodes. */
export const APP_QR_URL = APP_STORE_URL;
/** Opens the installed app (mobileAlt app.json "scheme": "axiom"). */
export const APP_DEEP_LINK = "axiom://";

export type Store = "apple" | "google";
export type StorePlacement =
  | "nav" | "hero" | "member_proof" | "cta_section" | "app_only_gate"
  | "blog" | "fix" | "pricing" | "vs" | "tools" | "analysis" | "chat" | "verify_email";

/** Analytics for every store-badge or get-the-app click (R8). */
export function trackStoreClick(store: Store, placement: StorePlacement): void {
  WebAnalytics.ctaClicked(store, placement);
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
