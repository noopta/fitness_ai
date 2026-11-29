// Surfaces under an assistant reply, rendered by CopilotKit's A2UI renderer
// with the Axiom catalog. One A2UIProvider per chat; each surface is fed to
// it once (a re-sent surface is deleted first, as A2UI requires).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { A2UIProvider, A2UIRenderer, useA2UI } from '@copilotkit/a2ui-renderer';
import { A2UI_VERSION, cardToSurface, toA2uiMessages } from '@axiom/genui-core';
import { axiomCatalog, axiomSurfaceStyle, GenUICardContext } from './catalog';
import { runCardAction, runCardUndo, runCardAnswer } from './agui';
import type { A2uiUserAction, SurfaceActivity } from './flag';

/**
 * Wrap the chat: taps on open-form surfaces go to `onAction`; declarative card
 * actions run here. `onSend` posts a message as the user (send_message
 * actions, answers the server turns into a message); `onNavigate` opens a web
 * route for open_page actions.
 */
export function GenUIProvider({ onAction, onSend, onNavigate, children }: { onAction: (a: A2uiUserAction) => void; onSend?: (text: string) => void; onNavigate?: (path: string) => void; children: ReactNode }) {
  // The provider gets one stable callback; the page's latest handler is read through a ref.
  const latest = useRef(onAction);
  latest.current = onAction;
  const stable = useCallback((msg: any) => { const a = msg?.userAction ?? msg?.action ?? msg; if (a?.name && a?.surfaceId) latest.current(a); }, []);
  return (
    <A2UIProvider catalog={axiomCatalog} onAction={stable}>
      <CardActions onSend={onSend} onNavigate={onNavigate}>{children}</CardActions>
    </A2UIProvider>
  );
}

function CardActions({ onSend, onNavigate, children }: { onSend?: (text: string) => void; onNavigate?: (path: string) => void; children: ReactNode }) {
  const { processMessages } = useA2UI();
  const redraw = (card: any) => {
    const s = cardToSurface(card);
    processMessages([{ version: A2UI_VERSION, deleteSurface: { surfaceId: s.surfaceId } }, ...toA2uiMessages(s)]);
  };
  const act = async (cardId: string, actionId: string, extra?: { choice?: number; typed?: string }) => redraw(await runCardAction(cardId, actionId, extra));
  // A card an answer returns without a new turn (the next assessment question) renders under the one answered.
  const [followUps, setFollowUps] = useState<Record<string, any>>({});
  const undo = async (cardId: string) => redraw(await runCardUndo(cardId));
  const answer = async (cardId: string, a: { option?: number; text?: string }) => {
    const r = await runCardAnswer(cardId, a);
    redraw(r.card);
    if (r.next) setFollowUps((f) => ({ ...f, [cardId]: r.next }));
    if (r.sendAsMessage) onSend?.(r.sendAsMessage);
  };
  return <GenUICardContext.Provider value={{ act, undo, answer, send: onSend, navigate: onNavigate, followUpOf: (id) => followUps[id] }}>{children}</GenUICardContext.Provider>;
}

export function GenUISurfaces({ surfaces }: { surfaces?: SurfaceActivity[] }) {
  const { processMessages } = useA2UI();
  const fed = useRef(new Map<string, string>());
  useEffect(() => {
    for (const s of surfaces ?? []) {
      const sig = JSON.stringify(s.operations);
      const prev = fed.current.get(s.surfaceId);
      if (prev === sig) continue;
      processMessages(prev ? [{ version: A2UI_VERSION, deleteSurface: { surfaceId: s.surfaceId } }, ...s.operations] : s.operations);
      fed.current.set(s.surfaceId, sig);
    }
  }, [surfaces, processMessages]);
  if (!surfaces?.length) return null;
  return (
    <div className="mt-3 flex flex-col gap-3" style={axiomSurfaceStyle as React.CSSProperties}>
      {surfaces.map((s) => <A2UIRenderer key={s.surfaceId} surfaceId={s.surfaceId} className="axiom-surface" />)}
    </div>
  );
}
