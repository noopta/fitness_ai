// Surfaces under an assistant reply, rendered by CopilotKit's A2UI renderer
// with the Axiom catalog. One A2UIProvider per chat; each surface is fed to
// it once (a re-sent surface is deleted first, as A2UI requires).
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { A2UIProvider, A2UIRenderer, useA2UI } from '@copilotkit/a2ui-renderer';
import { A2UI_VERSION, cardToSurface, toA2uiMessages } from '@axiom/genui-core';
import { axiomCatalog, axiomSurfaceStyle, GenUICardContext } from './catalog';
import { runCardAction, runCardUndo } from './agui';
import type { A2uiUserAction, SurfaceActivity } from './flag';

/** Wrap the chat: taps on open-form surfaces go to `onAction`; declarative card actions run here. */
export function GenUIProvider({ onAction, children }: { onAction: (a: A2uiUserAction) => void; children: ReactNode }) {
  // The provider gets one stable callback; the page's latest handler is read through a ref.
  const latest = useRef(onAction);
  latest.current = onAction;
  const stable = useCallback((msg: any) => { const a = msg?.userAction ?? msg?.action ?? msg; if (a?.name && a?.surfaceId) latest.current(a); }, []);
  return (
    <A2UIProvider catalog={axiomCatalog} onAction={stable}>
      <CardActions>{children}</CardActions>
    </A2UIProvider>
  );
}

function CardActions({ children }: { children: ReactNode }) {
  const { processMessages } = useA2UI();
  const redraw = (card: any) => {
    const s = cardToSurface(card);
    processMessages([{ version: A2UI_VERSION, deleteSurface: { surfaceId: s.surfaceId } }, ...toA2uiMessages(s)]);
  };
  const act = async (cardId: string, actionId: string) => redraw(await runCardAction(cardId, actionId));
  const undo = async (cardId: string) => redraw(await runCardUndo(cardId));
  return <GenUICardContext.Provider value={{ act, undo }}>{children}</GenUICardContext.Provider>;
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
