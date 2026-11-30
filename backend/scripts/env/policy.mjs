// How each environment variable is treated when a dev env file is built from
// the production one (scripts/env/make-dev-env.mjs), and how it is documented
// in backend/.env.example (scripts/env/gen-example.mjs).
//
//   blank       — dev gets it empty: it charges money, sends messages or
//                 posts to a third party as us (Stripe, Twilio, SendGrid…).
//   regenerate  — dev gets a fresh random value: a signing/encryption key a
//                 dev process must never share with prod (a dev JWT would
//                 log into prod).
//   override    — dev gets a fixed dev value (below).
//   copy        — same as prod: model names, flags, read-only API keys.
//
// Anything not listed falls under `copy`, except names matching SECRETISH
// (secrets, tokens, API keys, credentials), which are blanked to be safe.
// A paid API key (an AI provider, say) reaches dev only when the person
// building the file names it: make-dev-env.mjs --allow-prod-keys NAME,...
// and only names OPT_IN_ALLOWED accepts. src/__tests__/envPolicy.test.ts fails when
// the code reads a variable .env.example doesn't document.

export const BLANK = new Set([
  'STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_CONNECT_WEBHOOK_SECRET',
  'STRIPE_PRO_PRICE_ID', 'STRIPE_EXTRA_PRICE_IDS', 'STRIPE_AFFILIATE_COUPON_ID',
  'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_PHONE_NUMBER', 'NOTIFICATION_PHONE',
  'SENDGRID_API_KEY', 'EMAIL_PASSWORD', 'EMAIL_USER', 'WAITLIST_NOTIFY_EMAIL',
  'TELEGRAM_BOT_TOKEN', 'GROWTH_DIGEST_CHAT_IDS',
  'APPLE_IAP_PRIVATE_KEY', 'APPLE_IAP_KEY_ID', 'APPLE_IAP_ISSUER_ID',
  'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON',
  'INSTAGRAM_APP_SECRET', 'INSTAGRAM_WEBHOOK_VERIFY_TOKEN',
  'GOOGLE_HEALTH_CLIENT_SECRET', 'GOOGLE_HEALTH_WEBHOOK_SECRET',
  'POSTHOG_API_KEY', 'POSTHOG_PERSONAL_API_KEY', 'SENTRY_DSN',
  'OPENAI_ASSISTANT_ID',
]);

export const REGENERATE = new Set([
  'JWT_SECRET', 'EMAIL_UNSUB_SECRET', 'MEDIA_KEY_SECRET', 'PT_LINK_SECRET', 'WEARABLE_TOKEN_KEY', 'GROWTH_API_SECRET',
]);

/** Dev values. DEV_API_PUBLIC is where the dev API is reachable from phones and browsers. */
export function devOverrides({ port = 3052, publicApi = 'https://api.airthreads.ai/dev', web = 'http://localhost:5000' } = {}) {
  return {
    APP_ENV: 'development',
    NODE_ENV: 'development',
    BACKGROUND_JOBS: 'off',
    OUTBOUND_MESSAGING: 'off',
    // Nobody is an admin on dev. The dev API is publicly reachable and the dev
    // login is shared, so admin routes over the dev user table stay closed
    // (review of trail #4, high). Prod's admin addresses never carry over either.
    ADMIN_EMAILS: '',
    // Dev tries features before prod: open-form generative UI for every dev account.
    GENUI_ENABLED: '1',
    // Same host as prod (api.airthreads.ai/dev): its own session cookie, scoped
    // to /dev, Secure + SameSite=None so the localhost web preview can sign in.
    // nginx passes only this cookie to the dev API, never prod's liftoff_jwt.
    AUTH_COOKIE_NAME: 'liftoff_jwt_dev',
    AUTH_COOKIE_PATH: '/dev',
    COOKIE_SECURE: '1',
    // The scrubbed copy's media keys point nowhere real; never at prod's buckets.
    // Empty means storage off (an unset form-video bucket would derive prod's name).
    GCP_MEDIA_BUCKET: '',
    GCP_FORM_VIDEO_BUCKET: '',
    // Dev's own image store instead (chat photos, post images): files next to
    // the sandbox db, served by the dev API through signed links.
    MEDIA_LOCAL_DIR: 'prisma/dev-media',
    PORT: String(port),
    HOST: '127.0.0.1',
    DATABASE_URL: 'file:./dev-sandbox.db', // relative to prisma/, like prod's file:./dev.db
    FRONTEND_URL: web,
    APP_BASE_URL: web,
    API_PUBLIC_URL: publicApi,
    PUBLIC_API_URL: publicApi,
    GOOGLE_CALLBACK_URL: `${publicApi}/api/auth/google/callback`,
    GOOGLE_HEALTH_REDIRECT_URI: `${publicApi}/api/wearables/google/callback`,
    EXTRA_ALLOWED_ORIGINS: 'http://localhost:5000,http://localhost:3000,http://localhost:8081',
    OPS_ALERTS: '0',
    PERSONAL_TRAINING_JOBS: '0',
    PROACTIVE_V2_DRY_RUN: '1',
    WELCOME_EMAIL_ENABLED: '0',
    BLOG_EMAIL_ENABLED: '0',
  };
}

/** Never copied into dev by default: secrets, tokens, API keys, credentials. */
export const SECRETISH = /(SECRET|PRIVATE_KEY|PASSWORD|AUTH_TOKEN|WEBHOOK|SERVICE_ACCOUNT|API_KEY|ACCESS_KEY|_TOKEN$|CREDENTIALS)/;

/** Signing, payment, messaging and account secrets: never copied, even when asked. */
const NEVER_OPT_IN = /(SECRET|PRIVATE_KEY|PASSWORD|WEBHOOK|SERVICE_ACCOUNT)/;

/**
 * Whether a prod value may be copied into dev on explicit request
 * (--allow-prod-keys): only read/compute API keys and tokens blanked by the
 * SECRETISH default, never anything in BLANK or REGENERATE.
 */
export function optInAllowed(name) {
  return !BLANK.has(name) && !REGENERATE.has(name) && !NEVER_OPT_IN.test(name) && /(API_KEY|ACCESS_KEY|_TOKEN$|CREDENTIALS)/.test(name);
}

/** Short notes for .env.example, by name or prefix. */
export const NOTES = {
  APP_ENV: 'production | development | test (default from NODE_ENV)',
  BACKGROUND_JOBS: 'on | off — schedulers, sweeps, payouts (default off in development)',
  OUTBOUND_MESSAGING: 'on | off — email + push leave the process (default off in development)',
  DATABASE_URL: 'required — file:./prisma/dev.db on prod',
  JWT_SECRET: 'required — 32+ random characters, different in every environment',
  PROD_JWT_SECRET_FINGERPRINT: 'dev only — fingerprint of prod JWT_SECRET, so startup warns if dev reuses it',
};

export function policyFor(name) {
  if (BLANK.has(name)) return 'blank';
  if (REGENERATE.has(name)) return 'regenerate';
  if (name in devOverrides()) return 'override';
  if (SECRETISH.test(name)) return 'blank';
  return 'copy';
}
