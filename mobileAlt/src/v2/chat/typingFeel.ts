// Chat typing feel — "Thread" (design handoff option 1b, phase 1).
//
// Sound and haptics for the Anakin chat loop: a thock per keystroke, a rising
// fifth on send, a very quiet tick every second streamed word, and a settle
// chord when the reply lands. The sounds are short 48 kHz mono WAVs rendered
// by scripts/gen-typing-sounds.js (all peak under −24 dBFS) and played from a
// pool of preloaded expo-audio players.
//
// Audio session: ambient (`playsInSilentMode: false` + `mixWithOthers`), so the
// iOS silent switch mutes it and music is never ducked or interrupted. The
// in-app switch (You → Account → Chat sounds, default on) mutes it too; haptics
// stay either way, as the spec says.
//
// expo-audio and expo-haptics are both in the 3.2.0 binary, but like
// haptics.ts every native call is guarded: a binary without the module plays
// nothing and never throws.
//
// Latency (founder device test, 30 Nov 2026): expo-audio's play() is a
// synchronous call on the JS thread that runs AVAudioSession.setActive(true),
// and the module deactivates the session ~100 ms after the last sound ends.
// With a sound per keystroke that meant re-activating the audio session on
// nearly every key, on the JS thread: typing, ripples and the send button all
// lagged. So the high-frequency sounds (keys, streamed-word ticks) are off
// until a low-latency player ships in a native build; send and settle (once
// per message) stay. Haptics are async and stay on every key.
const KEY_SOUNDS = false;
const TICK_SOUNDS = false;

import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { KeyKind } from '@axiom/agent-ui-core';
import { haptics } from '../haptics';

type AudioModule = typeof import('expo-audio');
type Player = ReturnType<AudioModule['createAudioPlayer']>;

let audio: AudioModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  audio = require('expo-audio');
} catch {
  audio = null;
}

const SOURCES = {
  keyA: [
    require('../../../assets/v2/sounds/thock-a1.wav'),
    require('../../../assets/v2/sounds/thock-a2.wav'),
    require('../../../assets/v2/sounds/thock-a3.wav'),
    require('../../../assets/v2/sounds/thock-a4.wav'),
  ],
  space: [require('../../../assets/v2/sounds/thock-b.wav')],
  del: [require('../../../assets/v2/sounds/thock-c.wav')],
  send: [require('../../../assets/v2/sounds/send.wav')],
  tick: [require('../../../assets/v2/sounds/tick.wav')],
  settle: [require('../../../assets/v2/sounds/settle.wav')],
} as const;
type SoundName = keyof typeof SOURCES;
/** Rough length of each file, after which a player is rewound for its next use. */
const LENGTH_MS: Record<SoundName, number> = { keyA: 60, space: 80, del: 50, send: 320, tick: 50, settle: 600 };

// ── The in-app setting ───────────────────────────────────────────────────────
const SOUND_KEY = 'v2.chat.sounds';
let soundOn = true;
let loaded = false;
const listeners = new Set<(on: boolean) => void>();
void AsyncStorage.getItem(SOUND_KEY).then((v) => { if (v === '0') soundOn = false; loaded = true; listeners.forEach((l) => l(soundOn)); }).catch(() => { loaded = true; });

export function setChatSounds(on: boolean) {
  soundOn = on;
  listeners.forEach((l) => l(on));
  void AsyncStorage.setItem(SOUND_KEY, on ? '1' : '0').catch(() => {});
  if (on) prepareTypingFeel();
}

/** [on, set] for the Account switch. */
export function useChatSounds(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(soundOn);
  useEffect(() => {
    listeners.add(setOn);
    if (loaded) setOn(soundOn);
    return () => { listeners.delete(setOn); };
  }, []);
  return [on, setChatSounds];
}

/** False when this binary has no expo-audio (sounds then need a native build). */
export const soundsAvailable = () => audio != null;

// ── Player pool ──────────────────────────────────────────────────────────────
interface Slot { player: Player; dirty: boolean; rewind: ReturnType<typeof setTimeout> | null }
let pool: Partial<Record<SoundName, Slot[]>> | null = null;
let preparing: ReturnType<typeof setTimeout> | null = null;
/** Only the sounds that are on get a player: each one is a native object made on the JS thread. */
const ACTIVE: SoundName[] = [...(KEY_SOUNDS ? (['keyA', 'space', 'del'] as SoundName[]) : []), 'send', ...(TICK_SOUNDS ? (['tick'] as SoundName[]) : []), 'settle'];
const next: Partial<Record<SoundName, number>> = {};

function applyMode() {
  // Ambient: silent switch respected, other apps' audio mixed (never ducked).
  try {
    void audio?.setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers', allowsRecording: false, shouldPlayInBackground: false }).catch(() => {});
  } catch { /* no-op */ }
}

/**
 * Loads each active sound into its own player once, and (re)asserts the
 * ambient session — another screen (the classic voice log) may have switched
 * it to record-and-play. Call it when the composer is focused: the work waits
 * until the keyboard has finished opening, so focusing never stalls.
 */
export function prepareTypingFeel(delayMs = 700) {
  if (!audio || !soundOn || preparing) return;
  preparing = setTimeout(() => { preparing = null; loadPool(); }, delayMs);
}

function loadPool() {
  if (!audio || !soundOn) return;
  applyMode();
  if (pool) return;
  pool = {};
  try {
    for (const name of ACTIVE) {
      pool[name] = SOURCES[name].map((src) => {
        const player = audio!.createAudioPlayer(src, { updateInterval: 1000 });
        player.volume = 1;
        return { player, dirty: false, rewind: null };
      });
    }
  } catch {
    pool = null;
  }
}

function play(name: SoundName, variant?: number) {
  if (!soundOn || !audio) return;
  if (!pool) loadPool();
  const slots = pool?.[name];
  if (!slots?.length) return;
  const i = variant ?? ((next[name] = ((next[name] ?? -1) + 1) % slots.length));
  const slot = slots[i % slots.length];
  try {
    if (slot.rewind) { clearTimeout(slot.rewind); slot.rewind = null; }
    const go = () => {
      try { slot.player.play(); } catch { /* released */ }
      slot.dirty = true;
      // Rewind once it has finished, so the next press plays at once.
      slot.rewind = setTimeout(() => {
        slot.rewind = null;
        void slot.player.seekTo(0).then(() => { slot.dirty = false; }).catch(() => {});
      }, LENGTH_MS[name] + 40);
    };
    if (slot.dirty) void slot.player.seekTo(0).then(go).catch(() => {});
    else go();
  } catch { /* no-op */ }
}

// ── Keystrokes ───────────────────────────────────────────────────────────────
// classifyKeystroke (agent-ui-core/typing.ts) diffs each onChangeText step.
export { classifyKeystroke } from '@axiom/agent-ui-core';

/** After this frame: the press or the reply paints before the audio session wakes. */
const later = (f: () => void) => { setTimeout(f, 16); };

export const feel = {
  /** Key, space or delete: a thock and a selection tick. Delete on an empty input never reaches here (no change). */
  key(kind: KeyKind) {
    haptics.select();
    if (!KEY_SOUNDS) return;
    if (kind === 'space') play('space');
    else if (kind === 'delete') play('del');
    else play('keyA', Math.floor(Math.random() * SOURCES.keyA.length));
  },
  /** The message leaves: rising fifth + medium impact. */
  send() { haptics.medium(); later(() => play('send')); },
  /** Every second streamed word; the caller throttles (≥ 60 ms apart). */
  tick() { if (TICK_SOUNDS) play('tick'); },
  /** The reply has settled: G4 + D5 and one soft impact. */
  settle() { haptics.soft(); later(() => play('settle')); },
};
