// The agent stream routes over the real router (model loop mocked): the
// X-UI-Protocol header switches to AG-UI, old clients get the old frames
// unchanged, and POST /coach/agent/ag-ui accepts RunAgentInput including a
// surface tap (forwardedProps.a2uiAction), checked server-side.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';

const dir = mkdtempSync(join(tmpdir(), 'genui-routes-'));
process.env.DATABASE_URL = `file:${join(dir, 'test.db')}`;
process.env.AGENT_ENABLED = 'true';

const seen = vi.hoisted(() => ({ messages: [] as string[], contracts: [] as number[] }));
vi.mock('../middleware/requireAuth.js', () => ({ requireAuth: (req: any, _res: any, next: any) => { req.user = { id: req.get('X-Test-User'), tier: 'pro', email: null }; next(); } }));
vi.mock('../middleware/checkAgentRateLimit.js', () => ({ checkAgentRateLimit: (_q: any, _s: any, n: any) => n() }));
vi.mock('../middleware/rateLimiter.js', async (orig) => ({ ...(await orig<any>()), aiLimiter: (_q: any, _s: any, n: any) => n() }));
vi.mock('../services/moderationService.js', () => ({ moderateText: async () => ({ allowed: true }) }));
vi.mock('../services/productEvents.js', () => ({ track: () => {} }));
vi.mock('../agent/conversation.js', () => ({ loadTurn: async (_u: string, m: string) => ({ message: m, history: [] }), appendTurn: async () => {}, clearConversation: async () => {}, loadStoredMessages: async () => [] }));
vi.mock('../agent/loop.js', async (orig) => ({
  ...(await orig<any>()),
  streamAgentTurn: async (_u: string, message: string, send: (e: any) => void, opts: any) => {
    seen.messages.push(message); seen.contracts.push(opts.cardContract);
    send({ type: 'receipt', id: 'r1', verb: 'Reading', text: 'Your week' });
    send({ type: 'delta', text: 'Done.' });
    const card = { id: 'card-1', fn: 'X-01', pattern: 'glance', rule: 'show', meta: { label: 'Week' }, state: { status: 'live' } };
    if (opts.cardContract === 2) send({ type: 'card2', turnId: 't1', card });
    send({ type: 'done', reply: 'Done.', toolsUsed: [], iterations: 1, cards: opts.cardContract === 2 ? [card] : [], turnId: 't1' });
    return { reply: 'Done.', cards: opts.cardContract === 2 ? [card] : [], toolsUsed: [] };
  },
}));

let app: express.Express;
let prisma: any;
let store: typeof import('../agent/cards/store.js');
let user = '';
const frames = (text: string) => text.split('\n\n').filter((f) => f.startsWith('data: ')).map((f) => JSON.parse(f.slice(6)));

beforeAll(async () => {
  execSync('./node_modules/.bin/prisma db push --skip-generate --schema prisma/schema.prisma', { env: process.env, stdio: 'ignore' });
  const { PrismaClient } = await import('@prisma/client');
  prisma = new PrismaClient();
  user = (await prisma.user.create({ data: { email: 'r@example.com', tier: 'pro' } })).id;
  store = await import('../agent/cards/store.js');
  const { default: agent } = await import('../routes/agent.js');
  app = express(); app.use(express.json()); app.use('/api', agent);
}, 60_000);
afterAll(async () => { await prisma?.$disconnect(); rmSync(dir, { recursive: true, force: true }); });

describe('agent stream protocol negotiation', () => {
  it('no header: the old frames, contract from X-Card-Contract, ending with event: end', async () => {
    const res = await request(app).post('/api/coach/agent/stream').set('X-Test-User', user).send({ message: 'hi' });
    expect(res.status).toBe(200);
    expect(frames(res.text).map((e) => e.type)).toEqual(['receipt', 'delta', 'done']);
    expect(res.text.trimEnd().endsWith('event: end\ndata: {}')).toBe(true);
    expect(seen.contracts.at(-1)).toBe(1);
  });
  it('X-UI-Protocol: ag-ui → AG-UI events, contract 2, cards as surfaces, no legacy end frame', async () => {
    const res = await request(app).post('/api/coach/agent/stream').set('X-Test-User', user).set('X-UI-Protocol', 'ag-ui').send({ message: 'hi' });
    const ev = frames(res.text);
    expect(ev.map((e) => e.type)).toEqual(['RUN_STARTED', 'CUSTOM', 'TEXT_MESSAGE_START', 'TEXT_MESSAGE_CONTENT', 'ACTIVITY_SNAPSHOT', 'TEXT_MESSAGE_END', 'RUN_FINISHED']);
    expect(ev[4]).toMatchObject({ activityType: 'a2ui-surface', messageId: 'a2ui-card-1' });
    expect(res.text).not.toContain('event: end');
    expect(seen.contracts.at(-1)).toBe(2);
  });
});

describe('POST /coach/agent/ag-ui (RunAgentInput)', () => {
  it('runs the last user message and echoes threadId/runId', async () => {
    const res = await request(app).post('/api/coach/agent/ag-ui').set('X-Test-User', user)
      .send({ threadId: 'th-9', runId: 'run-9', messages: [{ id: 'a', role: 'user', content: 'first' }, { id: 'b', role: 'user', content: 'plan my week' }], tools: [], context: [] });
    const ev = frames(res.text);
    expect(ev[0]).toMatchObject({ type: 'RUN_STARTED', threadId: 'th-9', runId: 'run-9' });
    expect(ev.at(-1)).toMatchObject({ type: 'RUN_FINISHED', threadId: 'th-9', runId: 'run-9' });
    expect(seen.messages.at(-1)).toBe('plan my week');
  });
  it('a surface tap becomes the checked label message; an undeclared one is refused before any run', async () => {
    const card = await store.saveCard(user, { fn: 'GEN-01', pattern: 'ask', rule: 'show', meta: { label: 'Pick' }, surface: { surfaceId: 'g_route1', catalogId: 'axiom/v2@1', title: 'Pick', components: [
      { id: 'root', component: 'Button', child: 'l', action: { event: { name: 'choose', context: { day: 'mon' } } } }, { id: 'l', component: 'Text', text: 'Monday works' },
    ] } } as any);
    const ok = await request(app).post('/api/coach/agent/ag-ui').set('X-Test-User', user)
      .send({ messages: [], forwardedProps: { a2uiAction: { userAction: { name: 'choose', surfaceId: 'g_route1', sourceComponentId: 'root', context: { day: 'sun' }, timestamp: 'x' } } } });
    expect(ok.status).toBe(200);
    expect(seen.messages.at(-1)).toBe('Monday works');   // the label only; values wait in agent/uiTap.ts
    expect((await store.getCard(user, card.id)).state?.status).toBe('answered');
    const before = seen.messages.length;
    const bad = await request(app).post('/api/coach/agent/ag-ui').set('X-Test-User', user)
      .send({ messages: [], forwardedProps: { a2uiAction: { userAction: { name: 'transfer_money', surfaceId: 'g_route1', sourceComponentId: 'root' } } } });
    expect(bad.status).toBe(409); // already answered; an undeclared name on a live card is 400 (store test)
    const unknown = await request(app).post('/api/coach/agent/ag-ui').set('X-Test-User', user)
      .send({ messages: [], forwardedProps: { a2uiAction: { userAction: { name: 'choose', surfaceId: 'g_nope', sourceComponentId: 'root' } } } });
    expect(unknown.status).toBe(404);
    expect(seen.messages.length).toBe(before);
  });
  it('never consumes a tap while another turn runs; a refused turn reopens the card (review of trail #4)', async () => {
    const { startRun, finishRun } = await import('../agent/turnRun.js');
    const uiTap = await import('../agent/uiTap.js');
    const card = await store.saveCard(user, { fn: 'GEN-01', pattern: 'ask', rule: 'show', meta: { label: 'Pick' }, surface: { surfaceId: 'g_busy', catalogId: 'axiom/v2@1', title: 'Pick', components: [
      { id: 'root', component: 'Button', child: 'l', action: { event: { name: 'choose', context: { day: 'mon' } } } }, { id: 'l', component: 'Text', text: 'Monday works' },
    ] } } as any);
    const tap = { messages: [], forwardedProps: { a2uiAction: { userAction: { name: 'choose', surfaceId: 'g_busy', sourceComponentId: 'root', context: {} } } } };
    const run = startRun(user, 'another tab')!;
    const busy = await request(app).post('/api/coach/agent/ag-ui').set('X-Test-User', user).send(tap);
    expect(busy.status).toBe(409);
    expect((await store.getCard(user, card.id)).state?.status ?? 'live').toBe('live');
    finishRun(run);
    // The run lock is taken between the check and the turn (a race): the tap is given back.
    await store.uiActionCard(user, card.id, { name: 'choose', sourceComponentId: 'root', context: {} });
    expect((await store.getCard(user, card.id)).state?.status).toBe('answered');
    expect(await store.reopenUiCard(user, card.id, 'Monday works')).toBe(true);
    expect((await store.getCard(user, card.id)).state).toBeUndefined();
    expect(uiTap.takeTap(user, 'Monday works')).toBeNull();
    expect(await store.reopenUiCard(user, card.id, 'Something else')).toBe(false);
    const ok = await request(app).post('/api/coach/agent/ag-ui').set('X-Test-User', user).send(tap);
    expect(ok.status).toBe(200);
  });
  it('list values from Chips, ChoiceCard and ChoicePicker arrive as JSON, bounded (review of trail #4)', async () => {
    const uiTap = await import('../agent/uiTap.js');
    await store.saveCard(user, { fn: 'GEN-01', pattern: 'ask', rule: 'show', meta: { label: 'Kit' }, surface: { surfaceId: 'g_list', catalogId: 'axiom/v2@1', title: 'Kit', dataModel: { kit: [] }, components: [
      { id: 'root', component: 'Column', children: ['c', 'go'] },
      { id: 'c', component: 'Chips', multi: true, options: [{ label: 'DB', value: 'db' }, { label: 'Bench', value: 'bench' }], value: { '@path': '/kit' } },
      { id: 'go', component: 'Button', child: 'l', action: { event: { name: 'build', context: { kit: { '@path': '/kit' }, note: { '@path': '/note' } } } } }, { id: 'l', component: 'Text', text: 'Build it' },
    ] } } as any);
    const res = await request(app).post('/api/coach/agent/ag-ui').set('X-Test-User', user)
      .send({ messages: [], forwardedProps: { a2uiAction: { userAction: { name: 'build', surfaceId: 'g_list', sourceComponentId: 'go', context: { kit: ['db', 'bench'], note: { nested: 'object' } } } } } });
    expect(res.status).toBe(200);
    const t = uiTap.takeTap(user, 'Build it');
    // takeTap after the turn: the mocked loadTurn didn't consume it, so it's still waiting here.
    expect(t?.values).toEqual({ kit: '["db","bench"]', note: null });
  });
  it('rejects a RunAgentInput with no user message', async () => {
    const res = await request(app).post('/api/coach/agent/ag-ui').set('X-Test-User', user).send({ messages: [{ role: 'assistant', content: 'x' }] });
    expect(res.status).toBe(400);
  });
});
