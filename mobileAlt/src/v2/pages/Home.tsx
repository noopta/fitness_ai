// Anakin (index 0) — home. Layout to RN_QA_REVIEW_03 §B; motion to the
// Dreamcore spec (2 Oct), "lag-free brief → chat".
//
// Brief: the Dreamcore video (HomeVideo) under bottom-anchored white content —
// read → session row (`Begin →`) → composer, 112 pt above
// the tab bar. The read starts below the video's orb.
//
// Chat: a white thread with the day's read as one 15 pt line on top, the
// session row under it, and the composer 40 pt from the bottom.
//
// Both are mounted from the start, as separate layers, and the morph between
// them is one shared value (the shell's `p`) read on the UI thread. Only
// opacity, transforms and colours animate — nothing changes size, so there is
// no layout pass, no re-measuring of the thread and no scroll-to-end during
// it. Opening changes no React tree beyond `pointerEvents`:
//   brief block   fades out by p = .45 and lifts 40 pt (it is not resized)
//   chat line     a separate 15 pt line that fades in over p .5 → 1
//   chat body     row + thread: opacity p, 24 pt rise
//   composer      one place: drops 72 pt as the tab bar leaves; hairline,
//                 ground and text recolour; rides the keyboard by transform
// The keyboard is asked for once the open has landed, not on the tap: bringing it up is work
// on the UI thread, the thread that runs the morph. A tapped suggestion opens
// chat and sends without the keyboard. Closing dismisses the keyboard first.
//
// The thread's scroll view is laid out once at its chat size; on iOS it rides
// the keyboard by transform with a matching top inset, on Android its bottom
// pad grows. Each morph's frame times are reported (`v2_morph_perf`).
//
// Typing feel "Thread" (handoff 1b, phase 1): the composer's top hairline is
// the instrument. Each keystroke (diffed in onChangeText) sends a ripple along
// it from the caret's x, with a thock and a selection haptic; sending lifts
// the text out and the ↑ (ink, hidden while empty) fades away. Turn motion,
// streaming and settle are in chat/SignedTurn + chat/ThreadFeel; sounds in
// chat/typingFeel.

import { todayStr } from '../../lib/localDate';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, ScrollView, StyleSheet, Keyboard, Platform, Dimensions, AppState, useWindowDimensions, type NativeSyntheticEvent, type NativeScrollEvent } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Pressable } from '../primitives/Pressable';
import { Enter } from '../primitives/Enter';
import { useAuth } from '../../context/AuthContext';
import Animated, { useSharedValue, useAnimatedStyle, useAnimatedReaction, useFrameCallback, runOnJS, interpolate, interpolateColor, FadeIn, FadeInDown, FadeOut, Extrapolation, withRepeat, withSequence, withTiming, Easing, type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { useKeyboardController, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import * as ScreenCapture from 'expo-screen-capture';
import { composerMode, latestAgentCards, allCards, signedLayout, awayCardLast, estimateTextWidth, type Turn, type Card } from '@axiom/agent-ui-core';
import { threadBus } from '../chat/captureBus';
import { AttachSheet, StagedTray, AttachButton } from '../chat/Attach';
import { ComposerRipples, ThreadSendButton, LiftingText, CARET_X_CAP, type RipplesHandle } from '../chat/ThreadFeel';
import { feel, classifyKeystroke, prepareTypingFeel } from '../chat/typingFeel';
import { ComposerField, type ComposerFieldHandle } from '../chat/ComposerField';
import { KEYBOARD_DONE_ID } from '../../components/ui/KeyboardDoneBar';
import { formBus } from '../chat/captureBus';
import { attachReducer, EMPTY_ATTACH, readyPhotoIds, attachPlaceholder, daysOutLabel, sendReady, stagedClip, attachRoom, clipTurnText, watchingReceipts, liftFromSession } from '@axiom/agent-ui-core';
import { proactiveApi } from '../api';
import { formAnalysisApi } from '../../lib/api';
import { useScreens, useProactiveOn } from '../data';
import { Dots } from '../primitives/Ask';
import { LinearGradient } from 'expo-linear-gradient';
import { CardHandlersProvider, type CardHandlers, type EditSession } from '../chat/card/context';
import { useCardActions } from '../chat/useCardActions';
import { v2Api } from '../api';
import { v2, T } from '../theme';
import { headerClearance } from '../shell/Header';
import { useShell } from '../shell/ShellContext';
import { useRequirePro } from '../shell/proGate';
import { useBrief, useInvalidate } from '../data';
import { useThread } from '../chat/useThread';
import { SignedTurn, TURN_GAP } from '../chat/SignedTurn';
import { CardView } from '../chat/card/CardView';
import { Orb } from '../home/Orb';
import { HomeVideo, useHomePlayer } from '../home/HomeVideo';
import { coachApi } from '../../lib/api';
import { posthog } from '../../lib/analytics';
import { haptics } from '../haptics';
import { sessionTitle, sessionCaption } from '../format';
import { usePausedDiagnostic } from './pushed/analyze';
import { MedicalDisclaimer } from '../../components/ui/MedicalDisclaimer';
import { useCostHint } from '../credits';
import { useGettingStarted, useGettingStartedHidden } from '../gettingStarted';

const C = v2.color;
const plain = (t: string) => t.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
let askSeq = 0;
// Review #5 §1.5: pieces settle in on open — opacity 0→1, translateY 8→0, 500 ms, staggered.
const settle = (delay: number) => FadeInDown.duration(500).delay(delay).easing(v2.motion.easeEnter).withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] });
const READ_LINE = 33; // the read's line height — its slot is reserved so a new read never moves the layout
/**
 * The keyboard is asked for once the open has landed. The spec says p ≥ .6,
 * but the phone's own frame reports (v2_morph_perf, 3 Oct) showed every open
 * with 2–3 frames of 50–120 ms while every close — no keyboard — stayed
 * smooth: bringing the keyboard up stalls the UI thread that runs the morph.
 */
const KEYBOARD_AT_P = 1;
/** The composer: one height in both states, 112 pt up in brief (above the tab bar), 40 pt in chat. */
const COMPOSER_H = 56;
const BRIEF_BOTTOM = 112;
const CHAT_BOTTOM = 40;
const IOS = Platform.OS === 'ios';
/** In chat the composer sits CHAT_BOTTOM from the screen edge; with the keyboard up, 12 pt above it. This much of the keyboard is absorbed before anything moves. */
const KB_FREE = CHAT_BOTTOM - 12;

/**
 * Frame times of each brief ↔ chat morph, measured on the UI thread and
 * reported when it lands. Idle cost is one comparison per frame.
 */
function useMorphProbe(p: SharedValue<number>, context: () => Record<string, unknown>) {
  const n = useSharedValue(0);
  const total = useSharedValue(0);
  const worst = useSharedValue(0);
  const over20 = useSharedValue(0);
  const over34 = useSharedValue(0);
  const over50 = useSharedValue(0);
  const from = useSharedValue(0);
  // Where the slow frames fall: progress at each frame over 34 ms (first 8), so a hitch can be placed — tap, mid-flight, keyboard.
  const slowAt = useSharedValue<number[]>([]);
  const report = useCallback((to: 'chat' | 'brief', frames: number, ms: number, max: number, a: number, b: number, c: number, at: number[]) => {
    try {
      posthog.capture('v2_morph_perf', {
        to, frames, duration_ms: Math.round(ms), avg_ms: Math.round((ms / Math.max(1, frames)) * 10) / 10, max_ms: Math.round(max),
        over_20ms: a, over_34ms: b, over_50ms: c, slow_at_p: at.map((x) => Math.round(x * 100) / 100), keyboard_at_p: KEYBOARD_AT_P,
        platform: Platform.OS, ...context(),
      });
    } catch { /* analytics must never break home */ }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useFrameCallback((info) => {
    'worklet';
    const v = p.value;
    if (v > 0 && v < 1) {
      if (n.value === 0) from.value = v;
      const dt = info.timeSincePreviousFrame ?? 16;
      // The first frame's interval includes the idle time before the tap; skip it.
      if (n.value > 0) {
        total.value += dt;
        if (dt > worst.value) worst.value = dt;
        if (dt > 20) over20.value += 1;
        if (dt > 34) { over34.value += 1; if (slowAt.value.length < 8) slowAt.value = [...slowAt.value, v]; }
        if (dt > 50) over50.value += 1;
      }
      n.value += 1;
    } else if (n.value > 0) {
      if (n.value > 5) runOnJS(report)(v >= 1 ? 'chat' : 'brief', n.value - 1, total.value, worst.value, over20.value, over34.value, over50.value, slowAt.value);
      n.value = 0; total.value = 0; worst.value = 0; over20.value = 0; over34.value = 0; over50.value = 0; slowAt.value = [];
    }
  }, true);
}

export function HomePage() {
  const insets = useSafeAreaInsets();
  const { width: SW, height: SH } = useWindowDimensions();
  // Short screens (iPhone SE): the video's orb sits ≈ 405 pt down, so the bottom-anchored
  // brief gets two lines of read instead of three to stay clear of it (video spec §7).
  const readLines = SH < 740 ? 2 : 3;
  const READ_SLOT = READ_LINE * readLines;
  const router = useRouter();
  const shell = useShell();
  const p = shell.progress;
  const brief = useBrief();
  const invalidate = useInvalidate();
  const thread = useThread();
  const requirePro = useRequirePro();
  // The server's Pro gate refused a turn the client thought was allowed (stale
  // tier): open the paywall once for that failure. "Go Pro →" stays under it.
  const proFailure = thread.failure?.pro ? thread.failure : null;
  useEffect(() => {
    if (proFailure) router.push({ pathname: '/(v2)/paywall', params: { gate: '1' } } as any);
  }, [proFailure]); // eslint-disable-line react-hooks/exhaustive-deps
  const chat = shell.mode === 'chat';
  // The composer's text lives in ComposerField (a keystroke re-renders only the field).
  // Here: a ref for reading it, and whether it's empty, for the ↑ button.
  const textRef = useRef('');
  const [hasText, setHasText] = useState(false);
  const hasTextRef = useRef(false);
  const field = useRef<ComposerFieldHandle>(null);
  const noteText = (v: string) => {
    textRef.current = v;
    const h = v.trim().length > 0;
    if (h !== hasTextRef.current) { hasTextRef.current = h; setHasText(h); }
  };
  const setText = useCallback((v: string) => { noteText(v); field.current?.setText(v); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Photos in chat (flow E): the tray's state machine lives in agent-ui-core; uploads run from Attach.tsx.
  const [attach, attachDispatch] = React.useReducer(attachReducer, EMPTY_ATTACH);
  const [attachOpen, setAttachOpen] = useState(false);
  const screens = useScreens();
  const proactiveOn = useProactiveOn();
  useEffect(() => formBus.on((uri, secs) => { attachDispatch({ type: 'add', uris: [uri], media: 'video', durationSec: secs }); enterChat(); }), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [focus, setFocus] = useState(false);
  const [askDone, setAskDone] = useState(false);
  const askAppended = useRef(false);
  const inputRef = useRef<TextInput>(null);
  const scrollRef = useRef<ScrollView>(null);
  const blurTimer = useRef<any>(null);

  useEffect(() => {
    shell.registerAsk((m) => { void thread.send(m); });
    if (shell.pendingAsk.current) { const m = shell.pendingAsk.current; shell.pendingAsk.current = null; void thread.send(m); }
  }, [shell, thread.send]); // eslint-disable-line react-hooks/exhaustive-deps
  // Load the thread, then pick up a turn Anakin is still working on (the app was closed or the screen left mid-answer).
  // While you were away (design 3b, flag awayDigest): after ≥ 8 h away the server folds what Anakin
  // posted into one card at the bottom; the last time chat was open lives on the phone.
  // Flag off: "While you were away · N" (spec §9) over the turns Anakin posted since the user last spoke.
  const awayCardOn = useAuth().getFeatures().awayDigest;
  const [away, setAway] = useState<{ start: number; end: number; count: number } | null>(null);
  useEffect(() => {
    if (!awayCardOn) { void thread.hydrate().then(setAway).then(() => thread.resume()); return; }
    void (async () => {
      await thread.hydrate();
      let last: string | null = null;
      try { last = await AsyncStorage.getItem(LAST_OPEN_KEY); } catch { /* first open on this phone: the server uses their last message */ }
      try { const r = await v2Api.awayOpen(last); if (r?.posted) await thread.hydrate(); } catch { /* the thread shows the messages unfolded */ }
      markOpen();
      thread.resume();
    })();
    const sub = AppState.addEventListener('change', (st) => { if (st !== 'active') markOpen(); });
    return () => sub.remove();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Turns folded into an away card stay hidden until one of its rows unfolds them.
  const [unfolded, setUnfolded] = useState<Set<number>>(() => new Set());
  const turnY = useRef(new Map<number, number>());
  const folded = useMemo(() => {
    const s = new Set<number>();
    for (const c of allCards(thread.state)) if (c.fn === 'AWAY-01') for (const at of c.away?.foldedAts ?? []) s.add(Date.parse(at));
    return s;
  }, [thread.state]);
  // Suggestions reach chat (feedback 8 Oct): pending ones chat hasn't shown yet arrive as Anakin's turn. At most every 10 min.
  const surfacedAt = useRef(0);
  const surface = useCallback(() => {
    if (Date.now() - surfacedAt.current < 10 * 60_000) return;
    surfacedAt.current = Date.now();
    void v2Api.surfaceAdaptations().then((r) => { if (r?.posted) void thread.hydrate().then((a) => { if (!awayCardOn) setAway(a); }); }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { surface(); }, [surface]);
  useEffect(() => threadBus.on(() => { void thread.hydrate(); }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Scroll: the thread stays pinned to its end unless the user drags it up
  //    more than 120 pt (then "↓ New"). Opening chat grows the viewport over
  //    850 ms and the keyboard grows the bottom pad — neither changes content
  //    size, so pinning re-runs on viewport, content and keyboard changes alike.
  const scrollY = useRef(0);
  const fromBottom = useRef(0);
  const pinned = useRef(true);
  const dragging = useRef(false);
  const [showNew, setShowNew] = useState(false);
  const pin = useCallback((animated = true) => {
    pinned.current = true;
    setShowNew(false);
    scrollRef.current?.scrollToEnd({ animated });
  }, []);
  const followIfPinned = useCallback(() => { if (pinned.current) scrollRef.current?.scrollToEnd({ animated: false }); }, []);
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    scrollY.current = contentOffset.y;
    fromBottom.current = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    // Only the user's own drag un-pins; programmatic scrolls never do.
    if (dragging.current) pinned.current = fromBottom.current < 120;
    if (pinned.current && showNew) setShowNew(false);
  };
  const onDragEnd = () => { dragging.current = false; pinned.current = fromBottom.current < 120; };
  const toEnd = useCallback(() => pin(true), [pin]);
  // New turns: follow if pinned, otherwise offer "↓ New".
  useEffect(() => {
    const t = setTimeout(() => { if (pinned.current) scrollRef.current?.scrollToEnd({ animated: true }); else setShowNew(true); }, 60);
    return () => clearTimeout(t);
  }, [thread.state.turns]);
  // Every open of the chat (and every composer focus) lands on the latest message.
  useEffect(() => { if (chat || focus) { const t = setTimeout(() => pin(false), 30); return () => clearTimeout(t); } }, [chat, focus, pin]);
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => followIfPinned());
    return () => sub.remove();
  }, [followIfPinned]);

  // ── Keyboard: keyboard-controller runs only while this screen is showing (the
  //    classic app and the Fuel page keep their own KeyboardAvoider) ──
  const kc = useKeyboardController();
  const [screenFocused, setScreenFocused] = useState(true);
  const kbOn = screenFocused && shell.index === 0;
  const kbOnRef = useRef(kbOn);
  kbOnRef.current = shell.index === 0;
  // Re-asserted on every focus: a pushed screen (the guided session's number sheet) may have switched it.
  useFocusEffect(useCallback(() => { setScreenFocused(true); kc.setEnabled(kbOnRef.current); return () => setScreenFocused(false); }, [])); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { kc.setEnabled(kbOn); }, [kbOn]); // eslint-disable-line react-hooks/exhaustive-deps

  // keyboard-controller's height is negative while the keyboard is up.
  const { height: kbHeight } = useReanimatedKeyboardAnimation();
  const bottomInset = insets.bottom;

  // Reveal (§7.1.3): the node's bottom sits 16 pt above the composer / Save bar once the keyboard is up.
  const pendingReveal = useRef<View | null>(null);
  const doReveal = useCallback((kbH: number) => {
    const node = pendingReveal.current;
    pendingReveal.current = null;
    node?.measureInWindow((_x, y, _w, h) => {
      const limit = Dimensions.get('window').height - kbH - COMPOSER_H - 16;
      let over = y + h - limit;
      if (IOS) {
        // The thread itself rises with the keyboard; count only the part of that rise still to come,
        // and never ask for more scroll than there is content.
        const lift = Math.max(0, kbH - KB_FREE);
        const applied = Math.max(0, -kbHeight.value - KB_FREE);
        over = Math.min(over - Math.max(0, lift - applied), Math.max(0, fromBottom.current));
      }
      if (over > 0) scrollRef.current?.scrollTo({ y: scrollY.current + over, animated: true });
    });
  }, [bottomInset, kbHeight]);
  useEffect(() => {
    const sub = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', (e) => { if (pendingReveal.current) doReveal(e.endCoordinates.height); });
    return () => sub.remove();
  }, [doReveal]);
  const reveal = useCallback((node: View | null) => {
    pendingReveal.current = node;
    const m = Keyboard.metrics();
    if (Keyboard.isVisible() && m) doReveal(m.height);
  }, [doReveal]);

  // ── Cards ──
  const actions = useCardActions(thread);
  const [editing, setEditing] = useState<EditSession | null>(null);
  const [typedFocus, setTypedFocus] = useState(false);
  const [draftEdit, setDraftEdit] = useState<string | null>(null);
  const [answering, setAnswering] = useState(false);
  const cmode = composerMode(latestAgentCards(thread.state), draftEdit);
  // Credits: the reply's cost in the placeholder (free users with metering on only).
  const chatHint = useCostHint('coach_chat');
  const findCard = (id: string): Card | undefined => allCards(thread.stateRef.current).find((c) => c.id === id);
  const editDraft = useCallback((c: Card) => { setDraftEdit(c.id); setText(c.draft?.body ?? ''); inputRef.current?.focus(); }, []);
  const handlers = useMemo<CardHandlers>(() => ({
    act: (c, a, x) => (c.pattern === 'draft' && a.id === 'edit' ? Promise.resolve(editDraft(c)) : actions.act(c, a, x)),
    undo: actions.undo, review: actions.review, awayOpened: actions.awayOpened, edit: actions.edit,
    unfold: (turnAt) => {
      const at = Date.parse(turnAt);
      setUnfolded((prev) => new Set(prev).add(at));
      pinned.current = false;
      // After the unfolded turn lays out, bring it into view.
      setTimeout(() => { const y = turnY.current.get(at); if (y != null) scrollRef.current?.scrollTo({ y: Math.max(0, y - 24), animated: true }); }, 120);
    }, toggle: actions.toggle, answer: actions.answer, uiAction: actions.uiAction,
    open: (c, r) => actions.open(c, r),
    typeInstead: () => { setAnswering(true); inputRef.current?.focus(); },
    editDraft,
    say: (m) => { if (requirePro() === false) return; pin(); void thread.send(m); },
    reveal, scrollToLatest: toEnd, setTypedFocus,
    editing,
    beginEdit: (x) => setEditing({ ...x, value: x.value ?? x.initial }),
    setEditValue: (v) => setEditing((e) => (e ? { ...e, value: v } : e)),
    endEdit: () => setEditing(null),
  }), [actions, editDraft, reveal, toEnd, editing, thread.send, pin, requirePro]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveEdit = () => {
    const e = editing; if (!e) return;
    setEditing(null); Keyboard.dismiss();
    const card = findCard(e.cardId);
    if (card && e.value.trim() && e.value.trim() !== e.initial) void actions.edit(card, e.field, e.value.trim());
  };

  // Private cards (§6.7): blur the app-switcher snapshot (iOS) / secure the window (Android) while one is in the thread.
  const hasPrivate = allCards(thread.state).some((c) => c.private);
  useEffect(() => {
    if (!hasPrivate) return;
    if (Platform.OS === 'ios') void ScreenCapture.enableAppSwitcherProtectionAsync(0.9).catch(() => {});
    else void ScreenCapture.preventScreenCaptureAsync('private-cards').catch(() => {});
    return () => {
      if (Platform.OS === 'ios') void ScreenCapture.disableAppSwitcherProtectionAsync().catch(() => {});
      else void ScreenCapture.allowScreenCaptureAsync('private-cards').catch(() => {});
    };
  }, [hasPrivate]);

  // ── Everything below runs from the one progress value, on the UI thread. Opacity, transforms, colours — nothing else. ──
  const briefLayer = useAnimatedStyle(() => ({
    opacity: interpolate(p.value, [0, 0.45], [1, 0], Extrapolation.CLAMP),
    transform: [{ translateY: -40 * p.value }],
  }));
  const chatLine = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0.5, 1], [0, 1], Extrapolation.CLAMP) }));
  // The white chat ground (spec §2.2): a full-screen #fff under the chat, opacity p. Without it the
  // chat's white pieces (the header fade, the composer) sat on a half-faded video as solid blocks.
  const whiteGround = useAnimatedStyle(() => ({ opacity: p.value }));
  // The header fade and the composer's white come in last, once the ground under them is nearly white.
  const topFadeIn = useAnimatedStyle(() => ({ opacity: interpolate(p.value, [0.8, 1], [0, 1], Extrapolation.CLAMP) }));
  const chatBody = useAnimatedStyle(() => ({ opacity: p.value, transform: [{ translateY: 24 * (1 - p.value) }] }));
  // The hairline stays #e4e4e7 in chat, focused or not: the keystroke ripples run along it in ink (Thread spec).
  const inputWrap = useAnimatedStyle(() => ({
    borderTopColor: interpolateColor(p.value, [0, 1], [C.darkInputLine, C.hairline]),
    backgroundColor: interpolateColor(p.value, [0, 0.6, 1], ['rgba(255,255,255,0)', 'rgba(255,255,255,0)', 'rgba(255,255,255,1)']),
  }));
  // Down 72 pt to its chat place as the tab bar leaves, then up with the keyboard.
  const composerMove = useAnimatedStyle(() => ({
    transform: [{ translateY: (BRIEF_BOTTOM - CHAT_BOTTOM) * p.value - Math.max(0, -kbHeight.value - KB_FREE) * p.value }],
  }));
  // iOS: the thread rides the keyboard by transform — no layout, no change of content size, nothing for JS to re-pin.
  // Android keeps the growing pad (it has no contentInset to keep the top of the thread reachable).
  // After the last turn: 24 pt, then the composer (signed-turns spec §2).
  const threadPad = useAnimatedStyle(() => ({ height: 24 + (IOS ? 0 : Math.max(0, -kbHeight.value - KB_FREE)) }));
  const threadLift = useAnimatedStyle(() => ({ transform: [{ translateY: IOS ? -Math.max(0, -kbHeight.value - KB_FREE) : 0 }] }));
  // What the lift pushes under the top edge stays reachable by scrolling.
  const [kbLift, setKbLift] = useState(0);
  useEffect(() => {
    if (!IOS) return;
    const a = Keyboard.addListener('keyboardDidShow', (e) => setKbLift(Math.max(0, e.endCoordinates.height - KB_FREE)));
    const b = Keyboard.addListener('keyboardDidHide', () => setKbLift(0));
    return () => { a.remove(); b.remove(); };
  }, []);
  const inputText = useAnimatedStyle(() => ({ color: interpolateColor(p.value, [0, 1], [C.darkInk, C.ink]) }));

  const loaded = !!brief.data;
  // The session row pushes Today (H-01) — its exercises, recovery and the Swap / Life happened / Check in actions; Begin is there.
  const openSession = useCallback(() => { haptics.select(); router.push({ pathname: '/(v2)/p/[key]', params: { key: 'today' } } as any); }, [router]);
  const sentence = loaded ? plain(brief.data!.sentence) : (brief.isError ? 'Tell me what you\'re working toward.' : '');
  // A changed read cross-fades (old out 200 ms, new in 500 ms); the first one just settles with the rest.
  const prevRead = useRef<string | null>(null);
  const swapRead = prevRead.current !== null && prevRead.current !== sentence;
  useEffect(() => { prevRead.current = sentence; }, [sentence]);
  const suggestions = brief.data?.suggestions ?? ["I can't train Thursday. Move it?", 'How\'s my bench?', 'Log lunch'];
  const session = brief.data?.session;
  useEffect(() => { if (session?.name || session?.focus) attachDispatch({ type: 'lift', lift: liftFromSession([session.name ?? '', session.focus ?? '']) }); }, [session?.name, session?.focus]);
  const ask = !askDone ? brief.data?.ask ?? null : null;

  // T-15: a diagnostic left part-way shows Continue → on Home.
  const paused = usePausedDiagnostic();
  // Getting started (first weeks): one row in the brief → the checklist page.
  const gs = useGettingStarted();
  const [gsHidden] = useGettingStartedHidden();
  const gsShow = !!gs.data?.show && gsHidden === false;
  const gsDone = gs.data?.done ?? 0;
  const gsOf = gs.data?.of ?? 0;
  const getStarted = useMemo(() => (gsShow ? { done: gsDone, of: gsOf } : null), [gsShow, gsDone, gsOf]);
  const openGetStarted = useCallback(() => { haptics.select(); router.push({ pathname: '/(v2)/p/[key]', params: { key: 'getstarted' } } as any); }, [router]);
  const openPaused = useCallback(() => { if (!paused.data) return; haptics.select(); router.push({ pathname: '/(v2)/diagnose', params: { sessionId: paused.data.id } } as any); }, [paused.data, router]);
  const homePlayer = useHomePlayer();
  const enterChat = () => {
    if (chat) return;
    surface();
    tapAt.current = Date.now();
    // Free the decoder for the morph — the video is fading out anyway (spec §2.5).
    try { homePlayer?.pause(); } catch { /* released */ }
    shell.setMode('chat');
    if (ask && !askAppended.current) {
      askAppended.current = true;
      void appendAskOncePerDay(() => thread.dispatch({ type: 'append_agent', turn: { id: `ask${Date.now().toString(36)}${askSeq++}`, kind: 'agent', text: '', receipts: [{ id: 'r-ask', verb: 'Checked', text: 'Wellness — no check-in today' }], done: true, ask } }));
    }
  };
  // Tap on the composer in brief: the morph starts now, the keyboard once it lands.
  const wantKeyboard = useSharedValue(0);
  const focusInput = useCallback(() => { inputRef.current?.focus(); }, []);
  useAnimatedReaction(
    () => wantKeyboard.value === 1 && p.value >= KEYBOARD_AT_P,
    (go) => { if (go) { wantKeyboard.value = 0; runOnJS(focusInput)(); } },
    [focusInput],
  );
  const openChat = () => {
    wantKeyboard.value = 1;
    enterChat();
  };
  useEffect(() => { if (!chat) wantKeyboard.value = 0; }, [chat]); // eslint-disable-line react-hooks/exhaustive-deps
  // ── Typing feel: a ripple from the caret's x on each keystroke ──
  // The ripple (Reanimated shared values) and the haptic (async) go out before
  // React re-renders for the new text, so they land with the key, not after it.
  // The caret's x is estimated from glyph widths rather than measured: a laid-out
  // Text cost two renders and a native round trip per key.
  const ripples = useRef<RipplesHandle>(null);
  const [inputX, setInputX] = useState(0);
  const onChangeText = (v: string) => {
    const c = chat ? classifyKeystroke(textRef.current, v) : null;
    if (c) {
      // Delete: haptic only, no ripple.
      if (c.kind !== 'delete') ripples.current?.fire(inputX + Math.min(estimateTextWidth(v.slice(0, c.caret)), CARET_X_CAP));
      feel.key(c.kind);
    }
    noteText(v);
  };
  // The sent text lifts out of the composer (140 ms) while the input is already clear.
  const [leaving, setLeaving] = useState<{ text: string; n: number } | null>(null);
  const leaveTimer = useRef<any>(null);
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  const liftOut = (t: string) => {
    clearTimeout(leaveTimer.current);
    setLeaving({ text: t, n: Date.now() });
    leaveTimer.current = setTimeout(() => setLeaving(null), 180);
  };

  const send = async (m?: string) => {
    const clip = stagedClip(attach);
    const photoIds = readyPhotoIds(attach);
    let msg = (m ?? textRef.current).trim();
    // Something staged may go without words: the intent says what to do with it.
    if (!msg && (photoIds.length || clip)) msg = clip ? '' : attach.intent === 'meal' ? 'Log this.' : attach.intent === 'label' ? 'Check this label against my targets.' : attach.intent === 'program' ? 'Import this program.' : 'What do you see?';
    if (!msg && !clip) return;
    // A reply is in flight: the composer keeps its text (Return used to clear it and drop the send).
    if (!m && thread.state.busy) return;
    // Chat is Pro under the direct-entry paywall; the draft stays in the composer.
    if (requirePro() === false) { Keyboard.dismiss(); return; }
    if (!m && textRef.current.trim()) liftOut(textRef.current.trim());
    enterChat(); setText('');
    // While a card waits, the composer answers or rewrites it instead (§7.2).
    if (!m && cmode.kind === 'draft') {
      feel.send();
      setDraftEdit(null);
      const card = findCard(cmode.cardId);
      try { const r = await v2Api.cardDraft(cmode.cardId, msg); thread.dispatch({ type: 'card_set', card: r.card }); }
      catch (e: any) { if (card) thread.dispatch({ type: 'card_set', card: { ...card, note: e?.message ?? 'Couldn’t update the draft — try again' } }); }
      return;
    }
    if (!m && cmode.kind === 'ask') {
      setAnswering(false);
      const card = findCard(cmode.cardId);
      if (card) { feel.send(); await actions.answer(card, { text: msg }).catch(() => {}); return; }
    }
    pin();
    if (clip) {
      // Flow H: the clip goes through the form-analysis pipeline; the thread shows the set and a watching turn
      // now, and the server's result turn (summary, receipts, card) replaces it when the read lands.
      feel.send();
      const lift = attach.lift;
      const turnText = clipTurnText(lift, msg);
      attachDispatch({ type: 'clear' });
      const agentId = thread.startClip(turnText, { analysisId: null, lift, seconds: clip.durationSec ?? null, localUri: clip.localUri }, watchingReceipts(lift, null));
      try {
        const started = await formAnalysisApi.start(clip.localUri, 'video/mp4', lift === 'Other' ? undefined : lift, false);
        await proactiveApi.formCheckSent({ analysisId: started.id, lift, seconds: clip.durationSec ?? null, text: turnText }).catch(() => {});
        void formAnalysisApi.pollUntilDone(started.id, { intervalMs: 4000 }).then(() => thread.hydrate()).catch(() => {});
        await thread.finishClip(agentId, { ok: true, text: 'Reading your set — about a minute. You can leave; it’ll be here, and in Archive.' });
      } catch (e: any) {
        await thread.finishClip(agentId, { ok: false, error: e?.status === 429 ? 'That’s today’s form check on the free plan. Pro has no limit.' : (e?.message ?? 'Couldn’t upload the set — try again.') });
      }
      return;
    }
    if (photoIds.length) attachDispatch({ type: 'clear' });
    await thread.send(msg, photoIds);
  };
  const answerAsk = (turn: Turn, o: string) => {
    if (requirePro() === false) return;
    const hours = /Under/.test(o) ? 5 : /6–7/.test(o) ? 6.5 : 7.5;
    thread.dispatch({ type: 'resolve', agentId: turn.id, resolution: `Logged — Wellness · sleep ${o.toLowerCase()}` });
    setAskDone(true);
    // Sleep alone — the answer given. Energy, mood and stress are never guessed from it (handoff H-04).
    void coachApi.postAnsweredCheckin({ date: todayStr(), sleepHours: hours }).catch(() => {}).then(() => invalidate.afterSchedule());
    void thread.send(`I slept ${o.toLowerCase()} last night. Does today change?`);
  };
  // Stable handlers so a turn re-renders only when the turn itself changes —
  // not on every keystroke, streamed token or mode change.
  const answerAskRef = useRef(answerAsk);
  answerAskRef.current = answerAsk;
  const onAskPick = useCallback((turn: Turn, o: string) => answerAskRef.current(turn, o), []);
  const askInComposer = useCallback((m: string) => { setText(m); inputRef.current?.focus(); }, []);
  useEffect(() => { shell.registerPrefill(askInComposer); }, [shell, askInComposer]);
  const onBlur = () => {
    setFocus(false);
    clearTimeout(blurTimer.current);
    blurTimer.current = setTimeout(() => { if (thread.state.turns.length === 0 && !textRef.current.trim()) shell.setMode('brief'); }, 250);
  };
  useEffect(() => () => clearTimeout(blurTimer.current), []);
  const busy = thread.state.busy;
  // Who signs what, where the time stamps go (signed-turns spec §4).
  // The away card stays the latest thing in chat; turns added after it without a user message render above it.
  const turns = useMemo(() => awayCardLast(thread.state.turns), [thread.state.turns]);
  const slots = useMemo(() => signedLayout(turns, Date.now()), [turns]);
  const emptyThread = thread.state.turns.length === 0;

  // Tap → first committed chat render, on the JS thread; reported with the frame times.
  const tapAt = useRef(0);
  const jsRenderMs = useRef(0);
  useEffect(() => { if (tapAt.current) { jsRenderMs.current = Date.now() - tapAt.current; tapAt.current = 0; } }, [chat]);
  const turnCount = useRef(0);
  turnCount.current = thread.state.turns.length;
  useMorphProbe(p, () => ({ js_render_ms: jsRenderMs.current, turns: turnCount.current, layered: true }));

  const editingDraft = !!draftEdit && cmode.kind === 'draft';
  const top = headerClearance(insets.top);

  return (
    <View style={styles.flex}>
      <HomeVideo mode={chat ? 'chat' : 'brief'} progress={p} homeVisible={screenFocused && shell.index === 0} />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: C.white }, whiteGround]} />
      <Orb mode={chat ? 'chat' : 'brief'} progress={p} working={busy} focused={screenFocused && shell.index === 0} />

      {/* Brief: bottom-anchored over the video, just above the composer. Fades and lifts away; never resized. */}
      <Animated.View style={[styles.briefLayer, { bottom: BRIEF_BOTTOM + COMPOSER_H }, briefLayer]} pointerEvents={chat ? 'none' : 'box-none'}>
        <BriefBlock
          event={screens.data?.event ?? null} sparse={screens.data?.sparse ?? null}
          sentence={sentence} swapRead={swapRead} readLines={readLines} readSlot={READ_SLOT} session={session} onBegin={openSession}
          paused={paused.data ? String(paused.data.lift ?? '').split('_').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') : null} onContinue={openPaused} getStarted={getStarted} onGetStarted={openGetStarted} />
      </Animated.View>

      {/* Chat: laid out once at its final size under the header, above the composer's chat place. */}
      <View style={[styles.chatLayer, { top, bottom: CHAT_BOTTOM + COMPOSER_H }]} pointerEvents={chat ? 'box-none' : 'none'}>
        <Animated.View style={chatLine}>
          {sentence ? <Text style={styles.chatRead} numberOfLines={3}>{sentence}</Text> : null}
        </Animated.View>
        <Animated.View style={[styles.flex, chatBody]}>
          {session ? <ChatSessionRow session={session} onBegin={openSession} /> : null}
          <View style={[styles.flex, { overflow: 'hidden' }]}>
            <Animated.ScrollView ref={scrollRef as any} style={[styles.flex, threadLift]}
              contentInset={IOS ? { top: kbLift } : undefined}
              contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end', paddingTop: 24 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive" onScroll={onScroll} scrollEventThrottle={32}
              onScrollBeginDrag={() => { dragging.current = true; }} onScrollEndDrag={onDragEnd} onMomentumScrollEnd={onDragEnd}
              onContentSizeChange={followIfPinned} onLayout={followIfPinned}>
              {emptyThread ? (
                <Animated.View exiting={FadeOut.duration(220)} style={{ gap: 16 }}>
                  {suggestions.slice(0, 3).map((l) => (
                    <Pressable key={l} onPress={() => void send(l)} hitSlop={4} accessibilityRole="button"><Text style={styles.suggestion}>{l}</Text></Pressable>
                  ))}
                  <MedicalDisclaimer color={C.muted} style={{ marginTop: 8 }} />
                </Animated.View>
              ) : null}
              <CardHandlersProvider value={handlers}>
              {turns.map((t, i) => {
                // While you were away (design 3b): its turn is a "Today · h:mm" divider and the card;
                // the turns it folds stay hidden until a row unfolds one.
                const awayCard = t.cards?.find((c) => c.fn === 'AWAY-01');
                if (awayCard) {
                  return (
                    <View key={t.id} style={{ marginTop: i === 0 ? 0 : TURN_GAP, gap: 12 }}>
                      {t.at ? <ReturnDivider at={t.at} /> : null}
                      <CardView card={awayCard} />
                    </View>
                  );
                }
                if (t.at && folded.has(t.at) && !unfolded.has(t.at)) return null;
                const sl = slots[i];
                const turn = <SignedTurn key={t.id} turn={t} first={i === 0 && !(away && i === away.start)} stamp={sl?.stamp ?? null} showLabel={sl?.showLabel ?? true} showSignature={sl?.showSignature ?? true} grouped={sl?.grouped ?? false}
                  dispatch={thread.dispatch} ask={askInComposer} onAsk={onAskPick} />;
                if (away && i === away.start) return <React.Fragment key={`away-${t.id}`}><View style={{ marginTop: i === 0 ? 0 : TURN_GAP }}><AwayDivider count={away.count} /></View>{turn}</React.Fragment>;
                if (t.at && folded.has(t.at)) return <View key={t.id} onLayout={(e) => turnY.current.set(t.at!, e.nativeEvent.layout.y)}>{turn}</View>;
                return turn;
              })}
              </CardHandlersProvider>
              {thread.state.error ? (
                <View style={{ marginTop: TURN_GAP, gap: 10 }}>
                  <Text style={T.caption}>{thread.state.error}</Text>
                  {thread.failure ? (
                    <View style={{ flexDirection: 'row', gap: 24 }}>
                      {thread.failure.limit
                        ? <Pressable onPress={() => router.push({ pathname: '/(v2)/paywall', params: { gate: '1' } } as any)} hitSlop={8} accessibilityRole="button"><Text style={[T.captionStrong, { color: C.crimson }]}>Go Pro →</Text></Pressable>
                        : <Pressable onPress={thread.retry} hitSlop={8} accessibilityRole="button"><Text style={[T.captionStrong, { color: C.crimson }]}>Try again</Text></Pressable>}
                    </View>
                  ) : null}
                </View>
              ) : null}
              <Animated.View style={threadPad} />
            </Animated.ScrollView>
            {/* The thread fades out under the header rather than being cut by it. */}
            <Animated.View pointerEvents="none" style={[styles.topFade, topFadeIn]}>
              <LinearGradient colors={['#ffffff', 'rgba(255,255,255,0)']} style={StyleSheet.absoluteFill} />
            </Animated.View>
            {showNew && chat ? (
              <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(200)} style={styles.newPillWrap} pointerEvents="box-none">
                <Pressable onPress={toEnd} style={styles.newPill} accessibilityRole="button" accessibilityLabel="Scroll to new messages">
                  <Text style={[T.captionStrong, { color: C.ink }]}>↓ New</Text>
                </Pressable>
              </Animated.View>
            ) : null}
          </View>
        </Animated.View>
      </View>

      {/* Composer: one hairline, "Ask Anakin", ↑ (crimson with text, unless busy). One place; moves by transform only. */}
      <Animated.View style={[styles.composer, { bottom: BRIEF_BOTTOM }, composerMove, typedFocus ? { opacity: 0 } : null]} pointerEvents={typedFocus ? 'none' : 'box-none'}>
      {/* The entrance lives on its own view so it never competes with the composer's moving transform. */}
      <Animated.View entering={settle(420)}>
        {editingDraft ? (
          <View style={styles.editingRow}>
            <Text style={T.caption} numberOfLines={1}>Editing draft to {cmode.to} · </Text>
            <Pressable onPress={() => { setDraftEdit(null); setText(''); }} hitSlop={10}><Text style={[T.caption, { color: C.ink }]}>Cancel</Text></Pressable>
          </View>
        ) : null}
        {chat && attach.items.length ? <View style={styles.trayWrap}><StagedTray state={attach} dispatch={attachDispatch} onMore={() => setAttachOpen(true)} /></View> : null}
        {editing ? (
          <Animated.View style={[styles.inputWrap, styles.saveBar, inputWrap]}>
            <Pressable onPress={() => { setEditing(null); Keyboard.dismiss(); }} hitSlop={12} accessibilityRole="button"><Text style={[T.body, { color: C.muted }]}>Cancel</Text></Pressable>
            <Pressable onPress={saveEdit} hitSlop={12} accessibilityRole="button"><Text style={[T.body, { color: C.crimson, fontFamily: v2.font.semibold }]}>Save</Text></Pressable>
          </Animated.View>
        ) : (
        <Animated.View style={[styles.inputWrap, inputWrap]}>
          {chat ? <ComposerRipples ref={ripples} /> : null}
          {leaving ? <LiftingText key={leaving.n} text={leaving.text} left={inputX} style={[styles.input, styles.measureText, { color: C.ink, flex: 0 }]} /> : null}
          {proactiveOn ? <AttachButton open={attachOpen} staged={attach.items.length > 0} dark={!chat} onPress={() => { haptics.select(); if (!chat) enterChat(); setAttachOpen(true); }} /> : null}
          <ComposerField
            ref={field}
            inputRef={inputRef}
            onChangeText={onChangeText}
            onLayout={(e) => setInputX(e.nativeEvent.layout.x)}
            inputAccessoryViewID={KEYBOARD_DONE_ID}
            // Brief: the row below takes the tap (morph first, keyboard once it lands).
            editable={chat}
            onFocus={() => { setFocus(true); enterChat(); prepareTypingFeel(); }}
            onBlur={() => { setAnswering(false); onBlur(); }}
            onSubmitEditing={() => void send()}
            placeholder={leaving ? '' : cmode.kind === 'ask' && answering ? 'Type your answer' : (attachPlaceholder(attach) ?? (chatHint && cmode.kind !== 'ask' ? `${cmode.placeholder} · ${chatHint}` : cmode.placeholder))}
            placeholderTextColor={C.placeholder}
            style={[styles.input, inputText]}
            returnKeyType="send"
            blurOnSubmit={false}
            // Thread spec: the composer caret is ink; crimson belongs to Anakin.
            cursorColor={C.ink}
            selectionColor={C.ink}
            accessibilityLabel="Ask Anakin"
          />
          <ThreadSendButton visible={sendReady(hasText ? 'x' : '', attach, false)} enabled={!busy} dark={!chat} onPress={() => void send()} />
          {chat ? null : <Pressable style={StyleSheet.absoluteFill} onPress={openChat} accessibilityRole="button" accessibilityLabel="Ask Anakin" />}
        </Animated.View>
        )}
      </Animated.View>
      </Animated.View>
      <AttachSheet visible={attachOpen} onClose={() => setAttachOpen(false)} room={Math.max(1, attachRoom(attach))} dispatch={attachDispatch} intent={attach.intent} />
    </View>
  );
}

type BriefSession = NonNullable<ReturnType<typeof useBrief>['data']>['session'];

/** The brief's own content. Memoised: opening chat doesn't re-render it — it only fades. */
const BriefBlock = React.memo(function BriefBlock({ sentence, swapRead, readLines, readSlot, session, onBegin, paused, onContinue, event, sparse, getStarted, onGetStarted }: {
  sentence: string; swapRead: boolean;
  /** D1: an open event thread takes an extra block above the read — eyebrow, phase band, 64pt countdown. */
  event?: { title: string; dateLabel: string; daysOut: number; phases: string[]; phaseIndex: number; sub: string | null } | null;
  /** G2: the sparse-data note, said once, with the dots. */
  sparse?: { text: string; progress: { done: number; of: number } } | null;
  readLines: number; readSlot: number; session: BriefSession | null | undefined; onBegin: () => void;
  /** A paused diagnostic's lift name, or null. */
  paused?: string | null; onContinue?: () => void;
  /** First-weeks checklist progress, or null when hidden/finished. */
  getStarted?: { done: number; of: number } | null; onGetStarted?: () => void;
}) {
  return (
    <>
      {/* The receipts summary line ("Checked N things") was dropped 6 Oct: low-contrast and read as tool calls. */}

      {event ? (
        <Animated.View entering={settle(200)} style={{ marginBottom: 22 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <Text style={[T.eyebrow, { color: C.darkMuted }]}>{event.title} · {event.dateLabel}</Text>
            <Text style={[T.caption, { color: C.darkMuted }]} numberOfLines={1}>{event.phases.map((p, i) => (i === event.phaseIndex ? p : p)).join(' · ')}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10, marginTop: 6 }}>
            <Text style={{ fontFamily: v2.font.bold, ...v2.type.hero, color: C.darkInk }}>{event.daysOut}</Text>
            <Text style={[T.row, { color: C.darkMuted }]}>{daysOutLabel(event.daysOut).replace(/^\d+ /, '')}</Text>
          </View>
          {event.sub ? <Text style={[T.caption, { color: C.darkMuted, marginTop: 4 }]} numberOfLines={1}>{event.sub}</Text> : null}
        </Animated.View>
      ) : null}
      {sparse && !sentence ? (
        <View style={{ marginBottom: 22 }}>
          <Text style={[styles.read, { color: C.darkInk }]} numberOfLines={4}>{sparse.text}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10 }}>
            <Dots states={Array.from({ length: sparse.progress.of }, (_, i) => i < sparse.progress.done)} tone="dark" />
            <Text style={[T.caption, { color: C.darkMuted }]}>{sparse.progress.done} of {sparse.progress.of} sessions</Text>
          </View>
        </View>
      ) : null}
      {/* The read: 27 / 600 / −0.02em / 1.22. Its slot is reserved so a new read never moves the layout. */}
      <Animated.View entering={settle(240)} style={{ marginBottom: 22, minHeight: readSlot }}>
        {sentence ? (
          <Animated.Text key={sentence} entering={swapRead ? settle(0) : undefined} exiting={FadeOut.duration(200)} style={[styles.read, { color: C.darkInk }]} numberOfLines={readLines}>{sentence}</Animated.Text>
        ) : (
          <Checking />
        )}
      </Animated.View>

      {getStarted ? (
        <Animated.View entering={settle(280)}>
          <Pressable onPress={onGetStarted} accessibilityRole="button" accessibilityLabel={`Get started, ${getStarted.done} of ${getStarted.of} done`}>
            <View style={[styles.sessionRow, { paddingVertical: 12, borderColor: C.darkHairline, borderBottomWidth: 0 }]}>
              <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Dots states={Array.from({ length: getStarted.of }, (_, i) => i < getStarted.done)} tone="dark" />
                <Text style={[T.caption, { color: C.darkMuted }]} numberOfLines={1}>Get started · {getStarted.done} of {getStarted.of}</Text>
              </View>
              <Text style={[styles.begin, { color: C.darkInk, fontSize: 14 }]}>Open →</Text>
            </View>
          </Pressable>
        </Animated.View>
      ) : null}
      {paused ? (
        <Animated.View entering={settle(300)}>
          <Pressable onPress={onContinue} accessibilityRole="button" accessibilityLabel={`${paused} diagnostic, paused. Continue`}>
            <View style={[styles.sessionRow, { paddingVertical: 12, borderColor: C.darkHairline, borderBottomWidth: 0 }]}>
              <Text style={[T.caption, { color: C.darkMuted, flex: 1 }]} numberOfLines={1}>{paused} diagnostic · paused</Text>
              <Text style={[styles.begin, { color: C.darkInk, fontSize: 14 }]}>Continue →</Text>
            </View>
          </Pressable>
        </Animated.View>
      ) : null}
      {/* Session row: name · minutes, caption, `Begin →`. Opens the workout. */}
      {session ? (
        <Animated.View entering={settle(330)}>
          <Pressable onPress={session.isLogged ? undefined : onBegin} accessibilityRole="button">
            <View style={[styles.sessionRow, { paddingVertical: 20, borderColor: C.darkHairline }]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.rowName, { color: C.darkInk }]} numberOfLines={1}>{sessionLabel(session)}</Text>
                {session.focus ? <Text style={[T.caption, { color: C.darkMuted, marginTop: 4 }]} numberOfLines={1}>{sessionCaption(session.focus)}</Text> : null}
              </View>
              <Text style={[styles.begin, { color: C.darkInk }]}>{session.isLogged ? 'Done' : 'Begin →'}</Text>
            </View>
          </Pressable>
        </Animated.View>
      ) : null}
    </>
  );
});

/** The session row as it sits in chat: 15 pt, tight, light hairlines. Pre-mounted; it fades in with the thread. */
const ChatSessionRow = React.memo(function ChatSessionRow({ session, onBegin }: { session: NonNullable<BriefSession>; onBegin: () => void }) {
  return (
    <Pressable onPress={session.isLogged ? undefined : onBegin} accessibilityRole="button" style={{ marginTop: 14 }}>
      <View style={[styles.sessionRow, { paddingVertical: 10, borderColor: C.hairline }]}>
        <Text style={[styles.rowName, { fontSize: 15, lineHeight: 20, color: C.ink, flex: 1 }]} numberOfLines={1}>{sessionLabel(session)}</Text>
        <Text style={[styles.begin, { color: C.ink }]}>{session.isLogged ? 'Done' : 'Begin →'}</Text>
      </View>
    </Pressable>
  );
});

function sessionLabel(session: NonNullable<BriefSession>): string {
  return `${session.isToday ? '' : 'Tomorrow · '}${sessionTitle(session.name)}${session.minutes ? ` · ${session.minutes} min` : ''}`;
}

export function dismissKeyboard() { Keyboard.dismiss(); }

const LAST_OPEN_KEY = 'v2.chat.lastOpenAt';
const SLEEP_ASK_KEY = 'v2.sleepAsk.shownOn';
/**
 * "How did you sleep?" once a day: it used to be appended every time chat
 * opened without a check-in, so again after each app restart. The phone
 * remembers the day it showed it, and tells the server (which also stops the
 * brief and the agent from asking again that day).
 */
async function appendAskOncePerDay(append: () => void) {
  const today = todayStr();
  try { if ((await AsyncStorage.getItem(SLEEP_ASK_KEY)) === today) return; } catch { /* storage unavailable: the server's marker still holds */ }
  append();
  void AsyncStorage.setItem(SLEEP_ASK_KEY, today).catch(() => {});
  void v2Api.briefAskShown().catch(() => {});
}
/** The last time chat was open on this phone: the start of the next absence. */
function markOpen() { void AsyncStorage.setItem(LAST_OPEN_KEY, new Date().toISOString()).catch(() => {}); }

/** "While you were away · 3" (flag off) — a divider over what Anakin posted while they were gone; the messages show open below it. */
function AwayDivider({ count }: { count: number }) {
  return (
    <Enter exit={false}>
      <View style={styles.awayRow} accessibilityRole="header" accessibilityLabel={`While you were away, ${count} new from Anakin`}>
        <Text style={[T.eyebrow, { flex: 1 }]}>While you were away · {count} new</Text>
      </View>
    </Enter>
  );
}

/** "Today · 7:58 AM" — marks where they came back, above the away card (design 3b). */
function ReturnDivider({ at }: { at: number }) {
  const d = new Date(at);
  const today = new Date().toDateString() === d.toDateString();
  const label = `${today ? 'Today' : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  return (
    <View style={styles.returnRow} accessibilityRole="header">
      <View style={styles.returnLine} /><Text style={[T.caption, { color: C.muted }]}>{label}</Text><View style={styles.returnLine} />
    </View>
  );
}

/** First launch with nothing cached (review #5 §1.4): the read slot says so, pulsing 1 → .25 → 1 over 1.6 s — never a blank area. */
function Checking() {
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = withRepeat(withSequence(withTiming(0.25, { duration: 800, easing: Easing.inOut(Easing.ease) }), withTiming(1, { duration: 800, easing: Easing.inOut(Easing.ease) })), -1, false);
  }, [o]);
  const st = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.Text exiting={FadeOut.duration(200)} style={[styles.read, { color: C.darkMuted }, st]}>Checking your day…</Animated.Text>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  briefLayer: { position: 'absolute', left: v2.space.gutter, right: v2.space.gutter },
  chatLayer: { position: 'absolute', left: v2.space.gutter, right: v2.space.gutter },
  chatRead: { fontFamily: v2.font.semibold, fontSize: 15, lineHeight: 20, color: C.muted },
  composer: { position: 'absolute', left: v2.space.gutter, right: v2.space.gutter },
  read: { fontFamily: v2.font.semibold, fontSize: 27, lineHeight: 33, letterSpacing: -0.54 },
  sessionRow: { flexDirection: 'row', alignItems: 'center', gap: 16, borderTopWidth: 1, borderBottomWidth: 1 },
  rowName: { fontFamily: v2.font.semibold, fontSize: 17, lineHeight: 22 },
  begin: { fontFamily: v2.font.semibold, fontSize: 15, lineHeight: 20 },
  suggestion: { fontFamily: v2.font.medium, fontSize: 20, lineHeight: 26, color: C.muted, letterSpacing: -0.3 },
  inputWrap: { height: COMPOSER_H, flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1 },
  // E1b: staged photos or a clip sit inside the composer, above the input, on white so the thread doesn't show through.
  trayWrap: { backgroundColor: v2.color.white, borderTopWidth: 1, borderTopColor: v2.color.hairline, paddingTop: 2 },
  input: { flex: 1, fontFamily: v2.font.regular, fontSize: 17, padding: 0 },
  send: { fontFamily: v2.font.semibold, fontSize: 17, lineHeight: 22 },
  measureText: { fontFamily: v2.font.regular, fontSize: 17, lineHeight: 24 },
  topFade: { position: 'absolute', left: 0, right: 0, top: 0, height: 56 },
  awayRow: { flexDirection: 'row', alignItems: 'center', minHeight: 32, paddingTop: 10, borderTopWidth: 1, borderColor: C.hairline },
  returnRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  returnLine: { flex: 1, height: 1, backgroundColor: C.hairline },
  saveBar: { justifyContent: 'space-between' },
  editingRow: { position: 'absolute', left: 0, right: 0, bottom: COMPOSER_H, height: 32, flexDirection: 'row', alignItems: 'center', backgroundColor: C.white },
  newPillWrap: { position: 'absolute', left: 0, right: 0, bottom: 84, alignItems: 'center' },
  newPill: { paddingHorizontal: 14, height: 32, borderRadius: 16, justifyContent: 'center', backgroundColor: C.white, borderWidth: 1, borderColor: C.hairline },
});
