// Web chat over AG-UI (@ag-ui/client HttpAgent → POST /coach/agent/ag-ui).
// Text streams as TEXT_MESSAGE_CONTENT; cards arrive as A2UI surfaces in
// a2ui-surface ACTIVITY_SNAPSHOTs (rendered with CopilotKit, see GenUI.tsx);
// a tap on a surface starts the next run with forwardedProps.a2uiAction,
// which the server checks against the stored surface.
import { HttpAgent } from '@ag-ui/client';
import { authFetch } from '@/lib/api';
import { API_BASE_URL } from '@/lib/apiBase';
import { A2UI_ACTIVITY } from '@axiom/genui-core';

import type { SurfaceActivity, A2uiUserAction } from './flag';
export type { SurfaceActivity, A2uiUserAction } from './flag';
export { GENUI_WEB_ENABLED } from './flag';

/** A surface from one ACTIVITY_SNAPSHOT event, or null when it isn't ours. */
export function surfaceFromActivity(event: { activityType?: string; messageId?: string; content?: any }): SurfaceActivity | null {
  if (event.activityType !== A2UI_ACTIVITY) return null;
  const ops = Array.isArray(event.content?.a2ui_operations) ? event.content.a2ui_operations : [];
  const surfaceId = ops.find((o: any) => o?.createSurface)?.createSurface?.surfaceId;
  if (!surfaceId) return null;
  return { messageId: String(event.messageId), surfaceId, cardId: String(event.content?.axiom_card?.id ?? ''), openForm: !!event.content?.axiom_card?.open_form, operations: ops };
}

/**
 * The agent isn't available to this user (the server's 404 for users outside
 * the agent rollout, routes/agent.ts): the chat falls back to the classic
 * coach, exactly as the legacy stream helper does.
 */
export class AgentUnavailableError extends Error { constructor() { super('agent unavailable'); this.name = 'AgentUnavailableError'; } }

/** authFetch, with a 404 turned into AgentUnavailableError before the AG-UI client sees it. */
export const aguiFetch: typeof fetch = async (input, init) => {
  const res = await authFetch(input as any, init as any);
  if (res.status === 404) throw new AgentUnavailableError();
  return res;
};

let agent: HttpAgent | null = null;
const agentFor = () => (agent ??= new HttpAgent({ url: `${API_BASE_URL}/coach/agent/ag-ui`, fetch: aguiFetch }));

export async function streamCoachAgui(opts: {
  message?: string;
  action?: A2uiUserAction;
  onText: (delta: string) => void;
  onSurface: (s: SurfaceActivity) => void;
  onStatus?: (phase: string) => void;
  /** The authoritative reply when the run ends; the server may correct or drop text it already streamed. */
  onFinal?: (reply: string) => void;
}): Promise<void> {
  const a = agentFor();
  // The server keeps the conversation; each run sends only the new user turn.
  a.messages = opts.message ? [{ id: `u-${Date.now()}`, role: 'user', content: opts.message }] : [];
  let failed: string | null = null;
  await a.runAgent(opts.action ? { forwardedProps: { a2uiAction: { userAction: opts.action } } } : {}, {
    onTextMessageContentEvent: ({ event }) => opts.onText(event.delta),
    onActivitySnapshotEvent: ({ event }) => { const s = surfaceFromActivity(event as any); if (s) opts.onSurface(s); },
    onCustomEvent: ({ event }) => { if (event.name === 'axiom.status') opts.onStatus?.(String((event.value as any)?.phase ?? '')); },
    onRunErrorEvent: ({ event }) => { failed = event.message; },
    onRunFinishedEvent: ({ event }) => { const r = (event as any).result?.reply; if (typeof r === 'string') opts.onFinal?.(r); },
  });
  if (failed) throw new Error(failed);
}

/** Undo an applied card while its window is open; returns the updated card. */
export async function runCardUndo(cardId: string): Promise<any> {
  const res = await authFetch(`${API_BASE_URL}/coach/agent/cards/${encodeURIComponent(cardId)}/undo`, { method: 'POST', body: '{}' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'That couldn’t be undone');
  return data.card;
}

/** Answer a card's question (an option index or typed text); the server may return a message to send and a next card. */
export async function runCardAnswer(cardId: string, answer: { option?: number; text?: string }): Promise<{ card: any; sendAsMessage?: string; next?: any | null }> {
  const res = await authFetch(`${API_BASE_URL}/coach/agent/cards/${encodeURIComponent(cardId)}/answer`, { method: 'POST', body: JSON.stringify(answer) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'That answer didn’t go through');
  return data;
}

/** Run a declarative card's action (Apply, Keep…); returns the updated card. */
export async function runCardAction(cardId: string, actionId: string, extra: { choice?: number; typed?: string } = {}): Promise<any> {
  const res = await authFetch(`${API_BASE_URL}/coach/agent/cards/${encodeURIComponent(cardId)}/action`, { method: 'POST', body: JSON.stringify({ actionId, ...extra }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'That didn’t go through');
  return data.card;
}
