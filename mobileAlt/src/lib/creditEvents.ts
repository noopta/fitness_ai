// Credits (server CREDITS_ENABLED / CREDITS_USERS): a tiny bus between the
// API layer and the v2 shell. apiFetch / apiUpload / the agent stream emit
// `outOfCredits` on a 402 { code: 'out_of_credits' }; the shell's sheet
// listens. `changed` asks the meter to re-read GET /credits.

export interface OutOfCreditsBody { code: 'out_of_credits'; error?: string; balance: number; cost: number; resetsAt: string }

type Fn<T> = (v: T) => void;
const outSubs = new Set<Fn<OutOfCreditsBody>>();
const changedSubs = new Set<Fn<void>>();

export function isOutOfCredits(status: number, body: any): body is OutOfCreditsBody {
  return status === 402 && body?.code === 'out_of_credits';
}

export function emitOutOfCredits(body: OutOfCreditsBody) {
  outSubs.forEach((f) => { try { f(body); } catch { /* a listener never breaks the request path */ } });
  emitCreditsChanged();
}
export function onOutOfCredits(f: Fn<OutOfCreditsBody>): () => void { outSubs.add(f); return () => { outSubs.delete(f); }; }

export function emitCreditsChanged() {
  changedSubs.forEach((f) => { try { f(); } catch { /* ignore */ } });
}
export function onCreditsChanged(f: Fn<void>): () => void { changedSubs.add(f); return () => { changedSubs.delete(f); }; }
