// One card, any function (CHAT_CARDS_RN_SPEC §5): a pattern is just which
// blocks a payload carries, so the renderer walks the blocks in the spec's
// top-to-bottom order. The card holds only local tap state (busy action,
// typed text, reveal timer, chosen option); everything durable comes back
// from the server as a new card.

import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Animated, { Easing, LinearTransition, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { isLive, type Card, type CardAction, swapSessionsAsk } from '@axiom/agent-ui-core';
import { K, S } from './tokens';
import { useCardHandlers } from './context';
import {
  MetaLine, Rows, ChangeValue, DiffRows, Why, Note, EmptyLine, AskBlock, Segmented, FlowProgress,
  DraftBody, LoseList, TypedConfirm, HandoffButton, Actions, StateLine, CoachInvite,
} from './primitives';
import { Hero, Sparkline, Bars, WeekTiles, Media, Skeleton, CapturePlaceholder } from './charts';
import { BatchView, type BatchPick } from './Batch';
import { ReviewView } from './Review';
import { AwayView } from './Away';
import { SurfaceView } from './Surface';
import { MacroBarsView } from './widgets';
import { MomentPrompt, useOpenMoment } from '../../moments/MomentPrompt';

const REVEAL_MS = 30_000;
/** Acted-on cards fold to their meta line over 350 ms (signed-turns spec §4, "Old cards"). */
const COLLAPSE = LinearTransition.duration(350).easing(Easing.bezier(0.16, 1, 0.3, 1));

export function CardView({ card }: { card: Card }) {
  // While you were away (design 3b) is its own dark card, not the hairline card shell.
  return card.away ? <AwayView card={card} /> : <CardBody card={card} />;
}

function CardBody({ card }: { card: Card }) {
  const h = useCardHandlers();
  const openMoment = useOpenMoment();
  const live = isLive(card);
  // A progress moment rides on MOM-01 (under a Logged card) or on a logged batch; gone once undone.
  const moment = card.moment && card.state?.status !== 'undone' ? card.moment : null;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [choice, setChoice] = useState(card.choice?.value ?? 0);
  const [chosen, setChosen] = useState<number | null>(null);
  const [revealed, setRevealed] = useState(false);
  // Past workouts: ticks and dates stay on the phone until the tap (spec Q3/Q4).
  const [skipped, setSkipped] = useState<Set<number>>(() => new Set());
  const [dates, setDates] = useState<Record<string, string>>({});
  const batchPick: BatchPick = {
    ticked: (s) => !skipped.has(s.i) && !!(s.date ?? dates[String(s.i)]),
    toggle: (s) => setSkipped((prev) => { const n = new Set(prev); if (n.has(s.i)) n.delete(s.i); else n.add(s.i); return n; }),
    dateFor: (s) => dates[String(s.i)],
    setDate: (s, d) => { setDates((prev) => ({ ...prev, [String(s.i)]: d })); setSkipped((prev) => { const n = new Set(prev); n.delete(s.i); return n; }); },
  };
  const batchTicked = card.batch ? (card.batch.selectable ? card.batch.sessions.filter((s) => batchPick.ticked(s)).length : card.batch.sessions.length) : 0;
  const shellRef = useRef<View>(null);
  useEffect(() => { if (!revealed) return; const t = setTimeout(() => setRevealed(false), REVEAL_MS); return () => clearTimeout(t); }, [revealed]);
  useEffect(() => { if (!live) setChosen(null); }, [live]);

  // Acted on (applied, undone, replaced, logged, changed) → the card folds to its meta line at .45
  // plus one state line at full ink ("Applied 1:58 · Undo"); Pro previews sit at .40 while live.
  // A batch card stays open at .45 once acted on: the list is the record of what went in (spec E).
  // The log review digest stays open too: resolved rows keep their Undo while the card is in view.
  const collapsed = !live && !!card.state?.line && !card.batch && !card.review;
  const target = card.review ? 1 : !live ? K.actedOpacity : card.pro ? K.proOpacity : 1;
  const o = useSharedValue(target);
  useEffect(() => { o.value = withTiming(target, { duration: K.fade }); }, [target, o]);
  const body = useAnimatedStyle(() => ({ opacity: o.value }));

  const run = async (a: CardAction) => {
    setBusyId(a.id);
    const selection = card.batch?.selectable && a.id === 'apply'
      ? { skip: card.batch.sessions.filter((s) => !batchPick.ticked(s)).map((s) => s.i), dates }
      : undefined;
    try { await h.act(card, a, { typed: a.requiresTyped ? typed : undefined, choice: card.choice ? choice : undefined, selection }); }
    finally { setBusyId(null); }
  };
  // The primary follows the ticks ("Log 7 workouts"); while logging it reads "Logging 7…" and the rest hide (spec D).
  const noun = (n: number) => `${n} workout${n === 1 ? '' : 's'}`;
  const batchLabel = card.batch ? (a: CardAction) => (a.id === 'apply' ? `Log ${noun(batchTicked)}` : a.label) : undefined;
  const pick = (i: number) => { setChosen(i); void h.answer(card, { option: i }).catch(() => setChosen(null)); };
  const masked = !!card.private && !revealed;
  // A render_ui widget draws its own shell and header (widgets.tsx); the card frame would double it.
  const widgetRoot = !!card.surface?.components.some((c) => c.id === 'root' && c.component === 'Widget');
  const reveal = () => setRevealed(true);
  const open = card.meta?.open ? () => h.open(card, card.meta!.open!) : undefined;
  const videoAction = card.actions?.find((a) => a.client?.action === 'play_video');

  return (
    <Animated.View ref={shellRef as any} collapsable={false} style={widgetRoot ? st.frameless : st.shell} layout={COLLAPSE} accessible={false}
      accessibilityRole="summary" accessibilityLabel={`${card.meta?.label ?? card.fn}, ${card.pattern}`}>
      <Animated.View style={[st.body, body]} pointerEvents={live || card.review ? 'auto' : 'box-none'}>
        {card.review ? <ReviewView card={card} /> : null}
        {card.meta && !card.review && !widgetRoot ? <MetaLine label={card.step ? `${card.meta.label} · ${card.step.i} of ${card.step.n}` : card.meta.label} onOpen={open} /> : null}
        {collapsed ? null : (<>
        {card.step?.done.length ? <FlowProgress done={card.step.done} /> : null}
        {card.invite ? <CoachInvite invite={card.invite} /> : null}
        {card.hero ? (masked ? <Rows card={card} rows={[{ key: card.meta?.label ?? 'Value', value: card.hero.value }]} masked onReveal={reveal} /> : <Hero cardId={card.id} hero={card.hero} />) : null}
        {card.line?.length ? <Sparkline cardId={card.id} data={card.line} /> : null}
        {card.bars?.v.length ? <Bars cardId={card.id} bars={card.bars} /> : null}
        {card.tiles?.length ? (
          <WeekTiles tiles={card.tiles} disabled={!live}
            onSwap={(a, b) => h.say(swapSessionsAsk(card.tiles![a], card.tiles![b]))} />
        ) : null}
        {card.media ? <Media media={card.media} onPress={videoAction ? () => void run(videoAction) : undefined} /> : null}
        {card.pattern === 'capture' && live ? <CapturePlaceholder /> : null}
        {card.change ? (masked ? <Rows card={card} rows={[{ key: card.change.key, value: card.change.to }]} masked onReveal={reveal} /> : <ChangeValue change={card.change} />) : null}
        {card.diff?.length ? <DiffRows diff={card.diff} /> : null}
        {card.macros && card.macros.rows.length > 0 && !masked ? <MacroBarsView rows={card.macros.rows} /> : null}
        {card.rows?.length ? <Rows card={card} rows={card.rows} masked={masked} onReveal={reveal} disabled={!live && card.pattern !== 'setting'} /> : null}
        {card.batch ? <BatchView cardId={card.id} batch={card.batch} live={live} pick={batchPick} /> : null}
        {card.surface ? (
          <SurfaceView surface={card.surface} live={live}
            onTap={(t) => h.uiAction(card, { name: t.name, sourceComponentId: t.sourceComponentId, context: t.context }).catch(() => {})} />
        ) : null}
        {card.ask && live ? <AskBlock q={card.ask.q} options={card.ask.options} typeInstead={card.ask.typeInstead} onPick={pick} onType={() => h.typeInstead(card)} chosen={chosen} /> : null}
        {!card.ask && card.options?.length && live ? <AskBlock options={card.options} onPick={pick} chosen={chosen} /> : null}
        {card.choice ? <Segmented options={card.choice.options} value={choice} onChange={setChoice} disabled={!live} /> : null}
        {card.draft ? <DraftBody draft={card.draft} /> : null}
        {card.lose ? <LoseList items={card.lose.items} keep={card.lose.keep} /> : null}
        {card.lose?.typed && live ? (
          <TypedConfirm word={card.lose.typed} value={typed} onChange={setTyped}
            onFocusField={(on) => { h.setTypedFocus(on); if (on) setTimeout(() => h.reveal(shellRef.current), 60); }} />
        ) : null}
        {card.why ? <Why text={card.why} /> : null}
        {moment ? <MomentPrompt moment={moment} compact hideLabel={card.meta?.label === moment.label} onShare={() => openMoment(moment)} /> : null}
        {card.note && !moment ? <Note text={card.note} /> : null}
        {card.empty ? <EmptyLine text={card.empty} /> : null}
        {card.skeleton ? <Skeleton rows={card.skeleton} /> : null}
        {card.handoff && live ? <HandoffButton label={card.handoff.label} onPress={() => void run({ id: 'handoff', label: card.handoff!.label, kind: 'primary', client: { action: card.handoff!.action, args: card.handoff!.args } })} /> : null}
        </>)}
      </Animated.View>

      {/* Actions stay at full opacity on a Pro preview ("Unlock with Pro →"); they unmount once acted on. */}
      {live && card.actions?.length ? (
        <Actions
          actions={card.actions.filter((a) => (a.client?.action !== 'play_video' || !card.media) && (!card.batch || !busyId || a.id === busyId))}
          onPress={(a) => void run(a)} busyId={busyId} typed={typed}
          labelFor={batchLabel}
          busyLabelFor={card.batch ? (a) => (a.id === 'apply' ? `Logging ${batchTicked}…` : `${a.label}…`) : undefined}
          disabledFor={card.batch?.selectable ? (a) => a.id === 'apply' && batchTicked === 0 : undefined}
        />
      ) : null}
      {!live && card.state?.line && !card.review ? (
        <StateLine card={card} line={card.state.line} onUndo={() => void h.undo(card)} onOpen={card.batch ? undefined : open} onReplaced={h.scrollToLatest}
          accent={!!card.batch}
          onRedo={card.state.status === 'undone' && card.state.redoUntil && Date.parse(card.state.redoUntil) > Date.now()
            ? () => void h.act(card, { id: 'redo', label: 'Redo', kind: 'primary' }) : undefined} />
      ) : null}
      {card.batch?.bests && card.state?.status === 'applied' ? <Text style={S.note}>{card.batch.bests}</Text> : null}
    </Animated.View>
  );
}

/** Loading slot while a tool runs longer than 400 ms (spec §6.4). */
export function CardSkeleton({ rows = 2 }: { rows?: number }) {
  return <View style={st.shell}><Skeleton rows={rows} /></View>;
}

const st = StyleSheet.create({
  shell: { borderTopWidth: 1, borderBottomWidth: 1, borderColor: K.hairline, paddingTop: 14, paddingBottom: 16, gap: 14 },
  frameless: { paddingVertical: 4, gap: 14 },
  body: { gap: 14 },
});
