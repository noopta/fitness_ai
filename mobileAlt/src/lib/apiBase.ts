// The API this bundle talks to. Expo inlines EXPO_PUBLIC_* at bundle time
// (expo start, eas build, eas update), set per lane:
//   eas.json build profiles · .depot/workflows/mobile.yml OTA jobs ·
//   .env.development (expo start) / .env.production
// dev → https://api.airthreads.ai/dev/api (scrubbed data, no emails/pushes)
// prod → https://api.airthreads.ai/api — also the fallback, so a lane that
// forgets the variable still ships a working prod app.
// Checked by scripts/check-api-base.js in CI.
export const PROD_API_URL = 'https://api.airthreads.ai/api';

export function resolveApiBase(v: string | undefined): string {
  const t = v?.trim();
  return t ? t.replace(/\/+$/, '') : PROD_API_URL;
}

// Direct property access: Expo only inlines the literal `process.env.EXPO_PUBLIC_…`.
export const API_BASE: string = resolveApiBase(process.env.EXPO_PUBLIC_API_URL);
