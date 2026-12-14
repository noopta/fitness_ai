// The chat thread: streaming turns, the busy lock, history, and the recovery
// path for replies that finish after the connection died.
//
// Send → open the SSE stream → feed events to threadReducer. If the stream
// can't open (older binary, proxy, network) fall back to the non-streaming
// turn and synthesise receipts from toolsUsed. If a stream dies mid-turn the
// server still persists the reply, so we poll history once and take the last
// assistant message — the same recovery ChatTab shipped for the 499s.
//
// Cards (contract 2): card2 events land on the turn; history brings card ids
// that are fetched in one batch. The server has no live push yet, so after
// every turn (and when the app comes back) the thread refetches its live
// cards — that's how "Replaced" and "Changed since" reach older cards.

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { emitCreditsChanged } from '../../lib/creditEvents';
import { AppState } from 'react-native';
import { threadReducer, emptyThread, canSend, turnFromResult, allCards, isLive, isWriteVerb, type Turn, type ThreadState, type StreamEvent, type ReceiptVerb, awayRange, historyReceipts  } from '@axiom/agent-ui-core';
import { v2Api, receiptForTool } from '../api';
import { useShellOptional } from '../shell/ShellContext';
import { useInvalidate } from '../data';
import { feel } from './typingFeel';
import { track } from '../track';

const MUTATING = new Set(['log_meal', 'log_workout', 'log_body_weight', 'log_wellness', 'adjust_macros', 'apply_program_update', 'swap_exercise_in_program']);

let idSeq = 0;
const nextId = (p: string) => `${p}${Date.now().toString(36)}${(idSeq++).toString(36)}`;

export type Thread = ReturnType<typeof useThread>;

export function useThread() {
  const [state, dispatch] = useReducer(threadReducer, undefined, emptyThread);
  const shell = useShellOptional();
  const invalidate = useInvalidate();
  const abortRef = useRef<AbortController | null>(null);
  const stateRef = useRef<ThreadState>(state);
  stateRef.current = state;
  const resetNext = useRef(false);

  useEffect(() => { shell?.setBusy(state.busy); }, [state.busy, shell]);
  useEffect(() => () => abortRef.current?.abort(), []);

  /** Refetch cards that are still live — they may have been replaced or acted on elsewhere. */
  const refreshLive = useCallback(async () => {
    const ids = allCards(stateRef.current).filter(isLive).map((c) => c.id);
    if (!ids.length) return;
    try { dispatch({ type: 'cards_set', cards: await v2Api.cards(ids) }); } catch { /* next time */ }
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void refreshLive(); });
    return () => sub.remove();
  }, [refreshLive]);

  /** Loads history; resolves the "While you were away" range (Anakin-initiated turns since the user last spoke). */
  const hydrate = useCallback(async (): Promise<{ start: number; end: number; count: number } | null> => {
    try {
      const h = await v2Api.history();
      const msgs = (h?.messages ?? []).slice(-40);
      const turns: Turn[] = msgs.map((m, i) => ({
        id: `h${i}`, kind: m.role === 'user' ? 'user' : 'agent', text: m.content, receipts: historyReceipts(m.receipts, `h${i}`), done: true,
        ...(m.photos?.length ? { photos: m.photos } : {}),
        ...(m.video ? { video: m.video } : {}),
        ...(m.cardIds?.length ? { cardIds: m.cardIds } : {}),
        ...(m.origin === 'anakin' ? { origin: 'anakin' as const, unprompted: true } : {}),
        ...(m.at ? { at: Date.parse(m.at) } : {}),
      }));
      dispatch({ type: 'hydrate', turns });
      const ids = turns.flatMap((t) => t.cardIds ?? []);
      if (ids.length) dispatch({ type: 'cards_set', cards: await v2Api.cards(ids).catch(() => []) });
      const away = awayRange(turns);
      return away ? { start: away.start, end: turns.length, count: away.count } : null;
    } catch { return null; /* history is optional */ }
  }, []);

  /**
   * The turn runs server-side whatever the phone does (left the screen, the
   * connection dropped, a 30-second program write). Wait on it: its steps
   * show as receipts while the server says it's running (up to 8 minutes),
   * then take the reply from history.
   */
  const recover = useCallback(async (agentId: string, sentText: string, signal?: AbortSignal) => {
    const deadline = Date.now() + 8 * 60_000;
    while (Date.now() < deadline) {
      if (signal?.aborted) return false;
      let st: Awaited<ReturnType<typeof v2Api.turnStatus>> | null = null;
      try { st = await v2Api.turnStatus(); } catch { st = null; }
      for (const step of st?.steps ?? []) dispatch({ type: 'event', agentId, event: { type: 'receipt', id: step.id, verb: step.verb as ReceiptVerb, text: step.text, final: !/ing$/.test(step.verb) } });
      if (st?.running) { await new Promise((r) => setTimeout(r, 3000)); continue; }
      // Finished (or the server has no record of it): the reply is in history.
      if (await fromHistory(agentId, sentText, signal)) return true;
      if (!st?.message) return false;
      await new Promise((r) => setTimeout(r, 3000));
    }
    return false;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** The reply to the exact message sent, from history — never an older reply standing in for it. */
  const fromHistory = useCallback(async (agentId: string, sentText: string, signal?: AbortSignal) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (signal?.aborted) return false;
      if (attempt) await new Promise((r) => setTimeout(r, 2000));
      try {
        const h = await v2Api.history();
        const msgs = h?.messages ?? [];
        const fromEnd = [...msgs].reverse().findIndex((m) => m.role === 'user' && m.content === sentText);
        if (fromEnd < 0) continue;
        const reply = msgs.slice(msgs.length - fromEnd).find((m) => m.role !== 'user');
        if (reply?.content) {
          dispatch({ type: 'event', agentId, event: { type: 'done', reply: reply.content, toolsUsed: [], iterations: 0 } });
          if (reply.cardIds?.length) {
            const cards = await v2Api.cards(reply.cardIds).catch(() => []);
            for (const card of cards) dispatch({ type: 'event', agentId, event: { type: 'card2', card } });
          }
          return true;
        }
      } catch { /* try again */ }
    }
    return false;
  }, []);

  /**
   * Coming back to chat while Anakin is still on the last message (another
   * screen, the app was in the background, or it was sent from elsewhere):
   * show that turn working and land its reply when it's done.
   */
  const resuming = useRef(false);
  const resume = useCallback(async () => {
    if (resuming.current || stateRef.current.busy) return;
    resuming.current = true;
    try {
      const st = await v2Api.turnStatus().catch(() => null);
      if (!st?.running || !st.message) return;
      const id = nextId('u'), agentId = nextId('a');
      dispatch({ type: 'send', id, agentId, text: st.message });
      const ok = await recover(agentId, st.message);
      if (!ok) dispatch({ type: 'fail', agentId, error: 'Anakin didn\'t answer in time. Try again.' });
      else { void invalidate.all(); void refreshLive(); }
    } finally { resuming.current = false; }
  }, [recover, invalidate, refreshLive]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void resume(); });
    return () => sub.remove();
  }, [resume]);

  // The last send that failed: shown under the thread with Try again (and Go Pro for the daily limit).
  // `pro`: the server's Pro gate refused the turn (403 pro_required) — Home opens the paywall.
  const [failure, setFailure] = useState<{ text: string; limit: boolean; pro?: boolean } | null>(null);

  const send = useCallback(async (text: string, photoIds?: string[]) => {
    const m = text.trim();
    if (!m || !canSend(stateRef.current)) return false;
    const id = nextId('u'), agentId = nextId('a');
    dispatch({ type: 'send', id, agentId, text: m, ...(photoIds?.length ? { photos: photoIds } : {}) });
    setFailure(null);
    track('chat_message_sent', { length: m.length });
    // Typing feel: the send sound (rising fifth) and a medium impact.
    feel.send();
    const ac = new AbortController();
    abortRef.current = ac;
    const reset = resetNext.current;
    resetNext.current = false;
    let toolsSeen: string[] = [];
    let wrote = false;
    let gotDone = false;
    let started = false;
    try {
      await v2Api.streamTurn(m, (e: StreamEvent) => {
        started = true;
        if (e.type === 'receipt') { toolsSeen.push(e.text); if (isWriteVerb(e.verb)) wrote = true; }
        if (e.type === 'card2' && e.card.state?.changeId) wrote = true;
        if (e.type === 'card_update' && e.patch.state?.changeId) wrote = true;
        if (e.type === 'done') { gotDone = true; toolsSeen = e.toolsUsed ?? toolsSeen; }
        dispatch({ type: 'event', agentId, event: e });
      }, { signal: ac.signal, resetConversation: reset, photoIds });
    } catch (err: any) {
      if (ac.signal.aborted) return true;
      // The server refused the turn (daily limit, auth…): it never ran — say so, don't retry it.
      // Still working on an earlier message (sent from elsewhere, or before the app was closed): wait on that one.
      if (err?.status === 409) {
        dispatch({ type: 'fail', agentId, error: 'Anakin is still on your last message — the answer will land here.' });
        void resume();
        return true;
      }
      // Credits on and the balance is short (402 out_of_credits): the turn never ran; the upgrade sheet is already up.
      if (err?.status === 402) {
        dispatch({ type: 'fail', agentId, error: 'You\'re out of credits. Pro has unlimited coaching.' });
        setFailure({ text: m, limit: true });
        return true;
      }
      // Coach chat is Pro-only server-side: free accounts get 403 pro_required.
      if (err?.status === 403 && err?.code === 'pro_required') {
        dispatch({ type: 'fail', agentId, error: 'Chat with Anakin is part of Pro.' });
        setFailure({ text: m, limit: true, pro: true });
        return true;
      }
      // The quota check couldn't run (503 limit_unavailable): the turn never ran — safe to retry.
      if (err?.status === 503 && err?.code === 'limit_unavailable') {
        dispatch({ type: 'fail', agentId, error: 'Anakin is busy right now. Try again in a moment.' });
        setFailure({ text: m, limit: false });
        return true;
      }
      if (typeof err?.status === 'number') {
        const limit = err.status === 429;
        dispatch({ type: 'fail', agentId, error: limit ? 'That\'s today\'s limit for Anakin. Pro has no daily limit.' : (err.message || 'Anakin couldn\'t take that. Try again.') });
        setFailure({ text: m, limit });
        return true;
      }
      // The stream started and then broke: the turn is running server-side. Wait for its reply —
      // re-sending it would run the turn twice (two meals logged, two swaps).
      if (started) {
        const ok = await recover(agentId, m, ac.signal);
        if (!ok) { dispatch({ type: 'fail', agentId, error: 'Anakin didn\'t answer in time. Try again.' }); setFailure({ text: m, limit: false }); }
        else gotDone = true;
      } else try {
        // The stream never opened (older proxy, no SSE): the non-streaming turn instead.
        const r: any = await v2Api.sendTurn(m);
        const turn = turnFromResult(agentId, { reply: r.reply, toolsUsed: r.toolsUsed, proposal: r.proposal ?? null }, receiptForTool);
        dispatch({ type: 'event', agentId, event: { type: 'done', reply: turn.text, toolsUsed: r.toolsUsed ?? [], iterations: r.iterations ?? 1, proposal: r.proposal ?? null } });
        for (const rc of turn.receipts) dispatch({ type: 'event', agentId, event: { type: 'receipt', id: rc.id, verb: rc.verb, text: rc.text, final: true } });
        for (const card of (r.cards ?? []) as any[]) dispatch({ type: 'event', agentId, event: { type: 'card2', card } });
        toolsSeen = r.toolsUsed ?? [];
        gotDone = true;
      } catch (err2: any) {
        // The reply may still have been saved server-side.
        const ok = await recover(agentId, m, ac.signal);
        if (!ok) {
          const pro = err2?.status === 403 && err2?.code === 'pro_required';
          const busy = err2?.status === 503 && err2?.code === 'limit_unavailable';
          dispatch({ type: 'fail', agentId, error: pro ? 'Chat with Anakin is part of Pro.' : busy ? 'Anakin is busy right now. Try again in a moment.' : (err2?.message ?? err?.message ?? 'Anakin didn\'t answer. Try again.') });
          setFailure({ text: m, limit: pro || err2?.status === 429, pro });
        }
        else gotDone = true;
      }
    }
    if (gotDone && (wrote || toolsSeen.some((t) => MUTATING.has(t)))) void invalidate.all();
    else if (gotDone) void invalidate.afterSchedule();
    if (gotDone) void refreshLive();
    // Credits: a finished reply was charged — re-read the meter.
    if (gotDone) emitCreditsChanged();
    return true;
  }, [recover, invalidate, refreshLive, resume]);

  const cancel = useCallback(() => { abortRef.current?.abort(); }, []);

  /** "New conversation" (ACC client action): clear the thread; the next send starts fresh server-side. */
  const newConversation = useCallback(() => {
    abortRef.current?.abort();
    resetNext.current = true;
    dispatch({ type: 'hydrate', turns: [] });
  }, []);

  /** Append a receipt line to the turn that holds a card (inline edit, toggle). */
  const receiptOnCard = useCallback((cardId: string, verb: ReceiptVerb, text: string) => {
    const turn = stateRef.current.turns.find((t) => t.cards?.some((c) => c.id === cardId));
    if (!turn) return;
    dispatch({ type: 'event', agentId: turn.id, event: { type: 'receipt', id: nextId('r'), verb, text, final: true } });
  }, []);

  const retry = useCallback(() => { if (failure) void send(failure.text); }, [failure, send]);

  /**
   * Flow H: a set clip. Puts the user's turn and a "watching" turn in the
   * thread at once (receipts, no text); the caller uploads and polls, then
   * finishClip ends the turn and re-reads history, where the server's result
   * turn — summary, receipts, card — has landed.
   */
  const startClip = useCallback((text: string, video: NonNullable<Turn['video']>, receipts: { verb: ReceiptVerb; text: string }[]) => {
    const id = nextId('u'), agentId = nextId('a');
    dispatch({ type: 'send', id, agentId, text, video });
    receipts.forEach((r, i) => dispatch({ type: 'event', agentId, event: { type: 'receipt', id: `${agentId}r${i}`, verb: r.verb, text: r.text, final: r.verb !== 'Reading' } }));
    return agentId;
  }, []);
  const finishClip = useCallback(async (agentId: string, outcome: { ok: true; text: string } | { ok: false; error: string }) => {
    if (outcome.ok) dispatch({ type: 'event', agentId, event: { type: 'done', reply: outcome.text, toolsUsed: [], iterations: 0 } });
    else dispatch({ type: 'fail', agentId, error: outcome.error });
    await hydrate();
  }, [hydrate]);
  return { state, stateRef, dispatch, send, hydrate, cancel, refreshLive, newConversation, receiptOnCard, failure, retry, resume, startClip, finishClip };
}
