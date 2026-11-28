// The API this build talks to. Set per environment by Vite env files:
//   .env.development → the dev API (https://api.airthreads.ai/dev/api), used by `vite dev`
//   .env.production  → prod, used by `npm run build` (what Replit publishes)
// A VITE_API_URL in the shell or Replit secrets overrides both.
export const PROD_API_URL = 'https://api.airthreads.ai:4009/api';

export function resolveApiBase(env: { VITE_API_URL?: string }): string {
  const v = env.VITE_API_URL?.trim();
  return v ? v.replace(/\/+$/, '') : PROD_API_URL;
}

export const API_BASE_URL: string = resolveApiBase(import.meta.env as { VITE_API_URL?: string });
