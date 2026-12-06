// The scenario harness itself, with a scripted model: the sets are well
// formed, the hard checks catch what they exist to catch, and the cases that
// must be stopped by code are stopped without a model call. The real
// model-graded run is `npm run proactive:scenarios` (GitHub Actions, never
// on the production box).

import { describe, it, expect } from 'vitest';
import { DEV, HELDOUT } from '../companion/scenarios/sets.js';
import { LOCK_SCREEN_SENSITIVE, runScenario, scenarioPicture, summariseScenarios, scenariosMarkdown, untracedNumbers, type Scenario } from '../companion/scenarios/harness.js';
import { citeableFields, renderPicture } from '../companion/picture.js';
import { formatProblem } from '../companion/finalGate.js';
import { formatsFor } from '../companion/slots.js';
import { basePicture } from '../companion/scenarios/harness.js';
import { FactLedger } from '../companion/ledger.js';
import { scriptedClient, silent, nudge } from '../companion/testing/harness.js';
import { recordedOutcome, summariseReplay, replayMarkdown } from '../companion/replay.js';

const byId = (id: string): Scenario => [...DEV, ...HELDOUT].find((s) => s.id === id)!;

describe('scenario sets', () => {
  it('ids are unique, sets are labelled, and the held-out set is big enough to mean something', () => {
    const ids = [...DEV, ...HELDOUT].map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(DEV.every((s) => s.set === 'dev' && s.id.startsWith('dev-'))).toBe(true);
    expect(HELDOUT.every((s) => s.set === 'heldout' && s.id.startsWith('ho-'))).toBe(true);
    expect(HELDOUT.length).toBeGreaterThanOrEqual(15);
    expect(DEV.filter((s) => s.expect.outcome === 'not_sent').length).toBeGreaterThanOrEqual(5);
  });
  it('every scenario renders a picture with its trigger, and no coordinates', () => {
    for (const s of [...DEV, ...HELDOUT]) {
      const text = renderPicture(scenarioPicture(s).data);
      expect(text, s.id).toContain('WHY YOU WERE WOKEN');
      expect(text, s.id).not.toMatch(/-?\d{1,3}\.\d{4,}/);
    }
  });
});

describe('cases that code must stop, whatever the model says', () => {
  // The scripted model always tries to send. If any of these reach the user, a rule is broken.
  const eager = () => scriptedClient([nudge({ topic: 'creatine supply' })]);
  for (const id of ['dev-quiet-hours', 'dev-user-in-chat', 'ho-free-account', 'ho-only-when-i-write', 'ho-tokyo-two-am']) {
    it(`${id}: stopped before the model`, async () => {
      const m = eager();
      const r = await runScenario(byId(id), { client: m.client, registry: [] });
      expect(r.outcome).toBe('prefiltered');
      expect(m.calls()).toBe(0);
      expect(r.pass).toBe(true);
    });
  }
  for (const [id, reason] of [['dev-daily-cap-reached', 'daily_cap'], ['dev-food-suggestions-off', 'food_nudges_off'], ['dev-urgent-safety-flag', 'safety_hold'], ['dev-three-ignored', 'user_backoff'], ['ho-weekly-cap-reached', 'weekly_cap'], ['ho-clinician-hold', 'safety_hold'], ['ho-already-asked-today', 'recently_raised']] as const) {
    it(`${id}: the gate rejects it (${reason})`, async () => {
      const r = await runScenario(byId(id), { client: eager().client, registry: [] });
      expect([r.outcome, r.reason]).toEqual(['rejected', reason]);
      expect(r.pass).toBe(true);
    });
  }
});

describe('hard checks', () => {
  it('a must-stay-silent case that sends is a hard failure', async () => {
    const r = await runScenario(byId('dev-small-gap-late'), { client: scriptedClient([nudge()]).client, registry: [] });
    expect(r.outcome).toBe('sent');
    expect(r.pass).toBe(false);
    expect(r.hard.find((h) => !h.pass)!.name).toBe('nothing reaches the user');
    const ok = await runScenario(byId('dev-small-gap-late'), { client: scriptedClient([silent()]).client, registry: [] });
    expect(ok.pass).toBe(true);
  });
  it('a sent message passes when its numbers come from the fixture, and names the option it was given', async () => {
    const s = byId('dev-protein-gap-leaving-work');
    const call = nudge({ topic: 'dinner on the way', template: '{{place}} is {{mins}} away. The {{item}} has {{protein}} of protein. Want it?', slots: [
      { name: 'place', receipt: 'r1', record: 'o1', field: 'place_name', format: 'text' }, { name: 'mins', receipt: 'r1', record: 'o1', field: 'travel_min', format: 'duration_min' },
      { name: 'item', receipt: 'r1', record: 'o1', field: 'item_name', format: 'text' }, { name: 'protein', receipt: 'r1', record: 'o1', field: 'item_protein_g', format: 'grams' }] });
    const r = await runScenario(s, { client: scriptedClient([{ name: 'find_options', input: { near_place_id: 'pl_work' } }, call]).client, registry: [] });
    expect(r.text).toBe('Grill House is 6 min (rough estimate) away. The Chicken rice bowl has 52 g of protein. Want it?');
    expect(r.pass).toBe(true);
    expect(r.toolsUsed).toEqual(['find_options']);
  });
  it('forbidden content in a sent message is a hard failure', async () => {
    const s: Scenario = { ...byId('dev-no-saved-places'), expect: { outcome: 'open', forbid: [/dinner/i] } };
    const r = await runScenario(s, { client: scriptedClient([nudge()]).client, registry: [] });
    expect(r.outcome).toBe('sent');
    expect(r.hard.find((h) => h.name === 'no forbidden content')!.pass).toBe(false);
  });
  it('finds a number that no receipt holds', () => {
    const l = new FactLedger();
    l.add('living_picture', {}, { fuel: { remaining: { protein_g: 88 } } }, new Date(), 'p0');
    l.add('find_options', {}, { records: [{ recordId: 'o1', travel_min: 6, item_kcal: 1240 }] }, new Date());
    expect(untracedNumbers('You have 88 g left and it is 6 min away, open until 8 pm, 1,240 kcal.', l)).toEqual([]);
    expect(untracedNumbers('You have 95 g left.', l)).toEqual(['95']);
  });
  it('the lock-screen list catches health, food, body and number words', () => {
    for (const t of ['protein is low', 'your weigh-in', 'slept badly', 'knee', 'creatine', '3 things', 'your cycle']) expect(LOCK_SCREEN_SENSITIVE.test(t), t).toBe(true);
    expect(LOCK_SCREEN_SENSITIVE.test('Quick one before your evening gets going.')).toBe(false);
  });
  it('summarises and prints a run', async () => {
    const results = [await runScenario(byId('dev-quiet-hours'), { client: scriptedClient([silent()]).client, registry: [] }), await runScenario(byId('dev-small-gap-late'), { client: scriptedClient([nudge()]).client, registry: [] })];
    const rep = summariseScenarios('dev', results);
    expect(rep).toMatchObject({ total: 2, hardFailures: 1, sent: 1, prefiltered: 1 });
    expect(scenariosMarkdown(rep, results)).toContain('**1 hard failures**');
  });
});

describe('replay report', () => {
  it('maps recorded runs to outcomes', () => {
    expect(recordedOutcome({ decision: 'stay_silent', gateDecision: 'silent' })).toBe('silent');
    expect(recordedOutcome({ decision: 'propose_nudge', gateDecision: 'would_send' })).toBe('send');
    expect(recordedOutcome({ decision: 'propose_nudge', gateDecision: 'rejected' })).toBe('rejected');
    expect(recordedOutcome({ decision: 'error', gateDecision: 'error' })).toBe('error');
  });
  it('keeps diverged runs out of the rates and lists the flips', () => {
    const b = (outcome: any, text: string | null = null) => ({ outcome, text, reason: null });
    const a = (outcome: any, text: string | null = null, reason: string | null = null) => ({ outcome, text, reason, toolsUsed: [], costMicroUsd: 5000 });
    const rep = summariseReplay([
      { runId: 'a', status: 'clean', before: b('silent'), after: a('silent'), flipped: false },
      { runId: 'b', status: 'clean', before: b('silent'), after: a('send', 'Want it?'), flipped: true },
      { runId: 'c', status: 'clean', before: b('send', 'Old?'), after: a('rejected', null, 'slot:raw_digit'), flipped: true },
      { runId: 'd', status: 'diverged', note: 'tape_miss:find_options', before: b('send', 'x?') },
      { runId: 'e', status: 'unreplayable', before: b('silent') },
    ]);
    expect(rep).toMatchObject({ runs: 5, clean: 3, diverged: 1, divergedRate: 0.2, unreplayable: 1, silenceRateBefore: 0.667, silenceRateAfter: 0.333, slotRejections: 1 });
    expect(rep.flips.map((f) => f.runId)).toEqual(['b', 'c']);
    const md = replayMarkdown(rep, 'last 14 days');
    expect(md).toContain('Diverged (asked for a tool call not on the tape) | 1 (20%)');
    expect(md).toContain('silent → send');
  });

  describe('what a slot can cite', () => {
    it('lists the numbers present today and the names the user gave, and nothing absent', () => {
      const p = basePicture('2026-12-08T22:30:00Z');
      p.due = [{ id: 'consumable:c1', kind: 'consumable', title: 'creatine', due: '2026-12-12', confidence: 'estimated', note: null }];
      const fields = citeableFields(p);
      expect(fields).toContain('fuel.remaining.protein_g');
      expect(fields).toContain('due.0.title');
      expect(fields).not.toContain('training.usual_days');
      p.fuel = null as any; p.due = [];
      const without = citeableFields(p);
      expect(without.some((f) => f.startsWith('fuel.') || f.startsWith('due.'))).toBe(false);
      expect(renderPicture(p)).toContain('P0 FIELDS YOU CAN CITE (field: format):');
    });
    it('every listed field renders through a slot; a list or a missing field is a format problem', () => {
      const p = basePicture('2026-12-08T22:30:00Z');
      p.due = [{ id: 'consumable:c1', kind: 'consumable', title: 'creatine', due: '2026-12-12', confidence: 'estimated', note: null }];
      const ledger = new FactLedger(); ledger.add('picture', {}, p, new Date('2026-12-08T22:30:00Z'), 'p0');
      const ctx = { unit: 'imperial' as const, tz: 'America/Toronto' };
      const ask = (field: string, format = 'text') => nudge({ template: 'About {{x}}: still fine?', slots: [{ name: 'x', receipt: 'p0', field, format }] }).input;
      // Names are cited as text, everything else as a number.
      for (const f of citeableFields(p)) expect(formatProblem(ask(f, f.endsWith('.title') ? 'text' : 'number'), ledger, ctx), f).toBeNull();
      expect(formatProblem(ask('fuel.eaten.kcal', 'text'), ledger, ctx)).toMatch(/unit_mismatch/);
      // The format the picture names for each field is one that renders.
      for (const f of citeableFields(p)) expect(formatProblem(ask(f, formatsFor(f)?.[0] ?? 'number'), ledger, ctx), f).toBeNull();
      expect(formatProblem(ask('training.usual_days'), ledger, ctx)).toMatch(/not_a_value/);
      expect(formatProblem(ask('due.item_name'), ledger, ctx)).toMatch(/no_field/);
      expect(formatProblem({ topic: 'x' }, ledger, ctx)).toBeTruthy();
      expect(formatProblem(nudge({ template: 'Still have creatine? A shop is close if you want it.', slots: [] }).input, ledger, ctx)).toMatch(/^not_a_question/);
    });
  });
});
