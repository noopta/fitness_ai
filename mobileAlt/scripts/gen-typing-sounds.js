#!/usr/bin/env node
// Renders the chat "Thread" sounds (design handoff "Chat typing feel — Thread",
// option 1b, Sound spec) to 48 kHz mono 16-bit WAVs in assets/v2/sounds/.
//
// The recipes follow typing-lab.js → SFX.thread: a sine with an exponential
// attack/decay envelope (0.0001 → gain → 0.0001), optional exponential pitch
// glide, plus low-passed noise for the key thock. One global scale keeps the
// prototype's relative levels and puts the loudest sound (Thock A) at
// −24.5 dBFS, so every file peaks under −24 dBFS. Thock A is exported at four
// pitches (170/180/190/200 Hz) instead of pitching at runtime.
//
// Deterministic (seeded noise): re-running produces identical files.
//   node scripts/gen-typing-sounds.js

const fs = require('fs');
const path = require('path');

const SR = 48000;
const OUT = path.join(__dirname, '..', 'assets', 'v2', 'sounds');
const PEAK_DBFS = -24.5;

// Seeded PRNG (mulberry32) so the noise layer is reproducible.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Exponential ramp like Web Audio's exponentialRampToValueAtTime. */
const expRamp = (from, to, x) => from * Math.pow(to / from, Math.min(1, Math.max(0, x)));

/** Envelope: 0.0001 → gain over `attack`, → 0.0001 over `decay` (seconds). */
function env(t, gain, attack, decay) {
  if (t < 0) return 0;
  if (t < attack) return expRamp(0.0001, gain, t / attack);
  if (t < attack + decay) return expRamp(gain, 0.0001, (t - attack) / decay);
  return 0;
}

/** Adds a sine `tone(f, o)` into buf, matching typing-lab.js. */
function tone(buf, f, o = {}) {
  const attack = o.attack ?? 0.003, decay = o.decay ?? 0.1, gain = o.gain ?? 0.05, delay = o.delay ?? 0;
  const dur = attack + decay;
  let phase = 0;
  const start = Math.round(delay * SR), n = Math.ceil(dur * SR);
  for (let i = 0; i < n && start + i < buf.length; i++) {
    const t = i / SR;
    const freq = o.glide ? expRamp(f, o.glide, t / dur) : f;
    phase += (2 * Math.PI * freq) / SR;
    buf[start + i] += Math.sin(phase) * env(t, gain, attack, decay);
  }
}

/** Low-passed white noise (RBJ biquad), like hiss(f, { filter: 'lowpass' }). */
function hiss(buf, f, o = {}, seed = 1) {
  const attack = o.attack ?? 0.002, decay = o.decay ?? 0.03, gain = o.gain ?? 0.1, q = o.q ?? 1.2;
  const w0 = (2 * Math.PI * f) / SR, alpha = Math.sin(w0) / (2 * q), cw = Math.cos(w0);
  const b0 = (1 - cw) / 2, b1 = 1 - cw, b2 = (1 - cw) / 2, a0 = 1 + alpha, a1 = -2 * cw, a2 = 1 - alpha;
  const r = rng(seed);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const n = Math.ceil((attack + decay) * SR);
  for (let i = 0; i < n && i < buf.length; i++) {
    const x = r() * 2 - 1;
    const y = (b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    buf[i] += y * env(i / SR, gain, attack, decay);
  }
}

const make = (seconds) => new Float64Array(Math.ceil(seconds * SR));

const SOUNDS = {
  // Thock A (key): sine 170–200 Hz, 3 ms attack, 50 ms decay, .16; + LP noise 700 Hz, 20 ms, .05.
  ...Object.fromEntries([170, 180, 190, 200].map((f, i) => [`thock-a${i + 1}`, () => {
    const b = make(0.058); tone(b, f, { gain: 0.16, decay: 0.05 }); hiss(b, 700, { gain: 0.05, decay: 0.02 }, 11 + i); return b;
  }])),
  // Thock B (space): sine 130 Hz, 70 ms decay, .16.
  'thock-b': () => { const b = make(0.078); tone(b, 130, { gain: 0.16, decay: 0.07 }); return b; },
  // Thock C (delete): 150 → 110 Hz, 40 ms, .10.
  'thock-c': () => { const b = make(0.048); tone(b, 150, { gain: 0.1, decay: 0.04, glide: 110 }); return b; },
  // Send: 330 → 495 Hz, 10 ms attack, 300 ms decay, .08.
  send: () => { const b = make(0.315); tone(b, 330, { gain: 0.08, attack: 0.01, decay: 0.3, glide: 495 }); return b; },
  // Word tick: 220 Hz, 40 ms, .022.
  tick: () => { const b = make(0.048); tone(b, 220, { gain: 0.022, decay: 0.04 }); return b; },
  // Settle: G4 350 ms .05, then D5 at +90 ms, 500 ms, .04.
  settle: () => { const b = make(0.6); tone(b, 392, { gain: 0.05, decay: 0.35 }); tone(b, 587.3, { gain: 0.04, decay: 0.5, delay: 0.09 }); return b; },
};

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), i * 2);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24); h.writeUInt32LE(SR * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const peak = (b) => b.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rendered = Object.fromEntries(Object.entries(SOUNDS).map(([k, fn]) => [k, fn()]));
// One scale for all, so relative levels match the prototype; the loudest lands at PEAK_DBFS.
const loudest = Math.max(...Object.values(rendered).map(peak));
const scale = Math.pow(10, PEAK_DBFS / 20) / loudest;

fs.mkdirSync(OUT, { recursive: true });
for (const [name, buf] of Object.entries(rendered)) {
  for (let i = 0; i < buf.length; i++) buf[i] *= scale;
  const p = peak(buf);
  const db = 20 * Math.log10(p);
  if (db >= -24) throw new Error(`${name} peaks at ${db.toFixed(2)} dBFS (must be < −24)`);
  fs.writeFileSync(path.join(OUT, `${name}.wav`), wav(buf));
  console.log(`${name.padEnd(9)} ${String(Math.round((buf.length / SR) * 1000)).padStart(4)} ms  peak ${db.toFixed(1)} dBFS`);
}
