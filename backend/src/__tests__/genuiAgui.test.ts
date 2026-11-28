// AG-UI encoder (agent/genui/agui.ts): ordering the AG-UI 1.0 client enforces,
// cards as A2UI surfaces, and a golden stream the web app's test checks
// against the official @ag-ui/core schemas (frontend-v2 agui.contract.test.ts).
import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AguiEncoder, sseFrame, messageFromRunInput, surfaceActivity } from '../agent/genui/agui.js';
import type { Card } from '../agent/cards/types.js';

const card: Card = { id: 'c1', fn: 'NUT-03', pattern: 'setting', rule: 'change_undo', meta: { label: 'Daily targets' }, rows: [{ key: 'Protein', value: '180 g' }], state: { status: 'live' } };
const openForm: Card = {
  id: 'c2', fn: 'GEN-01', pattern: 'ask', rule: 'show', meta: { label: 'Deload check' }, state: { status: 'live' },
  surface: { surfaceId: 'g_abc', catalogId: 'axiom/v2@1', title: 'Deload check', dataModel: { rpe: 7 }, components: [
    { id: 'root', component: 'Column', children: ['t', 'b'] }, { id: 't', component: 'Text', text: 'Go' },
    { id: 'b', component: 'Button', child: 't', action: { event: { name: 'start_deload', context: { rpe: { '@path': '/rpe' } } } } },
  ] },
};

function run(events: any[]) {
  const enc = new AguiEncoder('thread-1', 'run-1');
  const out = events.flatMap((e) => enc.map(e));
  return { enc, out: [...out, ...enc.finish()] };
}

describe('AguiEncoder', () => {
  it('opens with RUN_STARTED, wraps text in START/CONTENT/END, ends with RUN_FINISHED', () => {
    const { out } = run([{ type: 'delta', text: 'Hi ' }, { type: 'delta', text: 'there' }, { type: 'done', reply: 'Hi there', toolsUsed: [], iterations: 1 }]);
    expect(out.map((e) => e.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END', 'RUN_FINISHED']);
    expect(out[0]).toMatchObject({ threadId: 'thread-1', runId: 'run-1', protocolVersion: '1.0' });
    const ids = new Set(out.filter((e) => e.type.startsWith('TEXT_')).map((e) => e.messageId));
    expect(ids.size).toBe(1);
  });
  it('cards interleave with streaming text; the text message closes once, at the end', () => {
    const { out } = run([{ type: 'delta', text: 'Here' }, { type: 'card2', turnId: 't', card }, { type: 'done', reply: 'Here', toolsUsed: ['x'], iterations: 1, cards: [card] }]);
    expect(out.map((e) => e.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'ACTIVITY_SNAPSHOT', 'TEXT_MESSAGE_END', 'RUN_FINISHED']);
    expect((out.at(-1) as any).result.cardIds).toEqual(['c1']);
  });
  it('a reply that never streamed still arrives as one text message', () => {
    const { out } = run([{ type: 'done', reply: 'Logged.', toolsUsed: [], iterations: 1 }]);
    expect(out.filter((e) => e.type === 'TEXT_MESSAGE_CONTENT').map((e) => e.delta)).toEqual(['Logged.']);
  });
  it('an error closes text and ends the run; nothing is emitted after', () => {
    const enc = new AguiEncoder('t', 'r');
    const out = [...enc.map({ type: 'delta', text: 'Work' } as any), ...enc.map({ type: 'error', error: 'boom' } as any), ...enc.map({ type: 'delta', text: 'late' } as any), ...enc.finish()];
    expect(out.map((e) => e.type)).toEqual(['RUN_STARTED', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'TEXT_MESSAGE_END', 'RUN_ERROR']);
  });
  it('finish() ends a run the loop left open, once', () => {
    const enc = new AguiEncoder('t', 'r');
    enc.map({ type: 'delta', text: 'x' } as any);
    expect(enc.finish().map((e) => e.type)).toEqual(['TEXT_MESSAGE_END', 'RUN_ERROR']);
    expect(enc.finish()).toEqual([]);
  });
  it('never emits null optional fields (the 1.0 client fails the run on them)', () => {
    const { out } = run([{ type: 'status', phase: 'tool', tool: undefined }, { type: 'receipt', id: 'r', verb: 'Read', text: 'x' }, { type: 'done', reply: '', toolsUsed: [], iterations: 0, turnId: undefined }]);
    for (const e of out) for (const v of Object.values(e)) expect(v).not.toBeNull();
    expect(JSON.stringify(out)).not.toMatch(/"(tool|indent|final)":null/);
  });
  it('a card is an AxiomCard surface; an open-form card carries its own surface; both name the card', () => {
    const a = surfaceActivity(card) as any;
    expect(a).toMatchObject({ type: 'ACTIVITY_SNAPSHOT', messageId: 'a2ui-c1', activityType: 'a2ui-surface', replace: true });
    expect(a.content.a2ui_operations[0].createSurface.components[0]).toMatchObject({ id: 'root', component: 'AxiomCard', card: { id: 'c1' } });
    expect(a.content.axiom_card).toMatchObject({ id: 'c1', open_form: false });
    const b = surfaceActivity(openForm) as any;
    expect(b.content.a2ui_operations[0].createSurface).toMatchObject({ surfaceId: 'g_abc', catalogId: 'axiom/v2@1', dataModel: { rpe: 7 } });
    expect(b.content.axiom_card.open_form).toBe(true);
  });
  it('card_update re-emits the whole surface for a card it has seen', () => {
    const enc = new AguiEncoder('t', 'r');
    enc.map({ type: 'card2', turnId: 't', card } as any);
    const [ev] = enc.map({ type: 'card_update', cardId: 'c1', patch: { state: { status: 'applied', line: 'Applied' } } } as any) as any[];
    expect(ev.type).toBe('ACTIVITY_SNAPSHOT');
    expect(ev.content.axiom_card.state.status).toBe('applied');
  });
  it('SSE frames are one data line and an LF-only blank line', () => {
    expect(sseFrame({ type: 'RUN_STARTED', threadId: 't', runId: 'r' })).toBe('data: {"type":"RUN_STARTED","threadId":"t","runId":"r"}\n\n');
  });
  it('reads the user message from RunAgentInput (string or text parts)', () => {
    expect(messageFromRunInput({ messages: [{ role: 'user', content: 'old' }, { role: 'assistant', content: 'a' }, { role: 'user', content: 'new' }] })).toBe('new');
    expect(messageFromRunInput({ messages: [{ role: 'user', content: [{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }] }] })).toBe('a\nb');
    expect(messageFromRunInput({ messages: [] })).toBe('');
  });
  it('matches the golden stream the web contract test validates', () => {
    const { out } = run([
      { type: 'status', phase: 'thinking' }, { type: 'receipt', id: 'r1', verb: 'Reading', text: 'Your week' },
      { type: 'delta', text: 'Here is your check.' }, { type: 'card2', turnId: 't1', card }, { type: 'card2', turnId: 't1', card: openForm },
      { type: 'receipt', id: 'r1', verb: 'Read', text: 'Your week', final: true },
      { type: 'done', reply: 'Here is your check.', toolsUsed: ['render_ui'], iterations: 2, cards: [card, openForm], turnId: 't1' },
    ]);
    const stable = JSON.parse(JSON.stringify(out).replace(/msg-run-1-[0-9a-f]{8}/g, 'msg-run-1-x'));
    const golden = fileURLToPath(new URL('../../../frontend-v2/client/src/__tests__/fixtures/agui-golden.json', import.meta.url));
    if (process.env.UPDATE_GOLDEN || !existsSync(golden)) writeFileSync(golden, JSON.stringify(stable, null, 2) + '\n');
    expect(stable).toEqual(JSON.parse(readFileSync(golden, 'utf8')));
  });
});
