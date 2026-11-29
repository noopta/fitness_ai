// Phase 2 end-to-end integration tests over a real temporary SQLite database:
//   1. Concurrent append-only `AgentMessage` writes (`appendTurn` + `appendInitiated` + `appendUserNote`) lose zero messages.
//   2. Legacy `AgentConversation.messagesJson` & `AgentMemory.notesJson` seamlessly lazy-migrate on read/write.
//   3. `AgentMemoryFact` temporal reconciliation (`validUntil` + `supersededById`), distinct-allergen safety, and full Undo (`revertChange`).
//   4. Atomic `groupId` eviction of multi-part notes in SQLite so `(2/3)` is never orphaned.
//   5. DB-backed `searchStoredChatHistory` date pushdown + synonym ranking and GDPR `buildUserDataExport` coverage.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'anakin-phase2-'));
process.env.DATABASE_URL = `file:${join(dir, 'phase2.db')}`;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret_key_at_least_32_chars_long!!';
process.env.AGENT_ENABLED = 'true';
process.env.UI_V2_ENABLED = '1';

let prisma: any;
let conv: typeof import('../agent/conversation.js');
let mem: typeof import('../agent/memory.js');
let ops: typeof import('../agent/ops.js');
let registry: typeof import('../agent/registry.js');
let dataExport: typeof import('../services/dataExportService.js');

const uid = { concurrent: '', legacy: '', memory: '', eviction: '' };

beforeAll(async () => {
  execSync('./node_modules/.bin/prisma db push --skip-generate --schema prisma/schema.prisma', {
    env: process.env,
    stdio: 'ignore',
  });
  prisma = (await import('../db.js')).prisma;
  conv = await import('../agent/conversation.js');
  mem = await import('../agent/memory.js');
  ops = await import('../agent/ops.js');
  await import('../agent/toolkits/index.js');
  registry = await import('../agent/registry.js');
  dataExport = await import('../services/dataExportService.js');

  const mkUser = (name: string, email: string) =>
    prisma.user.create({ data: { name, email, emailVerified: true, timezone: 'America/New_York', tier: 'pro' } });

  uid.concurrent = (await mkUser('Concurrent User', 'concurrent@example.com')).id;
  uid.legacy = (await mkUser('Legacy User', 'legacy@example.com')).id;
  uid.memory = (await mkUser('Memory User', 'memory@example.com')).id;
  uid.eviction = (await mkUser('Eviction User', 'eviction@example.com')).id;
}, 60_000);

afterAll(async () => {
  await prisma?.$disconnect?.();
  rmSync(dir, { recursive: true, force: true });
});

describe('Phase 2 normalized AgentMessage storage & concurrency', () => {
  it('persists 100% of concurrent appendTurn, appendInitiated, and appendUserNote writes with zero lost updates', async () => {
    await Promise.all([
      conv.appendTurn(uid.concurrent, 'Logged 5x5 back squat at 140 kg', 'Solid work on the 5x5 squats.', [], [], '2026-11-28T10:00:00.000Z'),
      conv.appendInitiated(uid.concurrent, 'Form check ready — depth looked crisp on rep 4.', [], [{ verb: 'Checked', text: 'Set video' }]),
      conv.appendUserNote(uid.concurrent, 'Uploaded deadlift clip', { video: { analysisId: 'vid_1', lift: 'Deadlift', seconds: 14 } }),
      conv.appendTurn(uid.concurrent, 'My right shoulder was aching on bench', 'Let us swap flat bench for landmine press.', [], [], '2026-11-28T10:05:00.000Z'),
    ]);

    const rows = await prisma.agentMessage.findMany({
      where: { userId: uid.concurrent },
      orderBy: [{ at: 'asc' }, { seq: 'asc' }],
    });
    expect(rows).toHaveLength(6);

    const stored = await conv.loadStoredMessages(uid.concurrent);
    expect(stored).toHaveLength(6);
    expect(stored.some((m) => m.origin === 'anakin' && m.receipts?.[0]?.text === 'Set video')).toBe(true);
    expect(stored.some((m) => m.video?.analysisId === 'vid_1')).toBe(true);

    // Projected mirror on AgentConversation also contains all 6 messages without race loss.
    const mirror = await prisma.agentConversation.findUnique({ where: { userId: uid.concurrent } });
    expect(JSON.parse(mirror.messagesJson)).toHaveLength(6);

    // Bounded window read returns exact tail slice.
    const tail = await conv.loadRecentMessages(uid.concurrent, 3);
    expect(tail).toHaveLength(3);

    // DB-backed search with synonym expansion ("rotator cuff pain" -> "right shoulder was aching").
    const hits = await conv.searchStoredChatHistory(uid.concurrent, 'rotator cuff pain', '2026-11-28', '2026-11-28');
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].text).toContain('right shoulder was aching');
  });

  it('lazily backfills legacy AgentConversation.messagesJson & AgentMemory.notesJson on first access', async () => {
    await prisma.agentConversation.create({
      data: {
        userId: uid.legacy,
        messagesJson: JSON.stringify([
          { role: 'user', text: 'Fighting at 155 lb on March 14', at: '2026-11-01T12:00:00.000Z' },
          { role: 'assistant', text: 'Noted — March 14 at 155 lb.', at: '2026-11-01T12:00:05.000Z' },
        ]),
      },
    });
    await prisma.agentMemory.create({
      data: {
        userId: uid.legacy,
        notesJson: JSON.stringify([
          '[pinned] Weigh-in March 14 at 155 lb',
          'Trains 4 days per week in the morning',
        ]),
      },
    });

    // Appending a new proactive message triggers backfill first so legacy messages are preserved.
    await conv.appendInitiated(uid.legacy, 'Checking in on your camp weight.');
    const allMsgs = await conv.loadStoredMessages(uid.legacy);
    expect(allMsgs).toHaveLength(3);
    expect(allMsgs[0].text).toContain('155 lb');
    expect(await prisma.agentMessage.count({ where: { userId: uid.legacy } })).toBe(3);

    // Reading structured memory facts backfills legacy notes with inferred categories & subjects.
    const facts = await mem.readMemoryFacts(uid.legacy);
    expect(facts).toHaveLength(2);
    expect(facts[0]).toMatchObject({ category: 'goal', pinned: true });
    expect(facts[1]).toMatchObject({ category: 'schedule', subject: 'schedule:training_days', pinned: false });
  });
});

describe('Phase 2 AgentMemoryFact temporal reconciliation, Undo, grouped eviction, and GDPR export', () => {
  it('supersedes contradicted injuries with validUntil + supersededById, keeps distinct allergies separate, and supports Undo', async () => {
    const remember = registry.AGENT_TOOLS.find((t) => t.name === 'remember')!;

    await ops.withWriteGuard('allow', 'test', async () => {
      await remember.execute({ note: 'Left knee meniscus tear — avoid deep knee flexion', pinned: true }, uid.memory);
      await remember.execute({ note: 'Allergic to peanuts', pinned: true }, uid.memory);
      await remember.execute({ note: 'Allergic to shellfish', pinned: true }, uid.memory);
    });

    let activeNotes = await mem.readMemory(uid.memory);
    expect(activeNotes).toHaveLength(3);

    // Now clear the left knee injury — should temporally supersede the meniscus tear note while inheriting pinned!
    let clearResult: any;
    await ops.withWriteGuard('allow', 'test', async () => {
      clearResult = await remember.execute({ note: 'Left knee cleared by physio — back to full-depth squats' }, uid.memory);
    });

    expect(clearResult.superseded).toEqual(['[pinned] Left knee meniscus tear — avoid deep knee flexion']);
    activeNotes = await mem.readMemory(uid.memory);
    expect(activeNotes).toHaveLength(3);
    expect(activeNotes.some((n) => n.includes('meniscus tear'))).toBe(false);
    expect(activeNotes.some((n) => n.includes('[pinned] Left knee cleared by physio'))).toBe(true);
    expect(activeNotes.filter((n) => n.includes('Allergic to'))).toHaveLength(2);

    // Full temporal history keeps the invalidated fact with validUntil and supersededById!
    const history = await mem.readMemoryFacts(uid.memory, { includeHistory: true });
    const oldKnee = history.find((f) => f.content.includes('meniscus tear'))!;
    const newKnee = history.find((f) => f.content.includes('cleared by physio'))!;
    expect(oldKnee.validUntil).not.toBeNull();
    expect(oldKnee.supersededById).toBe(newKnee.id);
    expect(newKnee.validUntil).toBeNull();

    // Undo (`revertChange`) restores the exact prior active memory state!
    const undo = await ops.revertChange(uid.memory, clearResult._change.changeId);
    expect(undo.alreadyReverted).toBe(false);
    const restored = await mem.readMemory(uid.memory);
    expect(restored).toContain('[pinned] Left knee meniscus tear — avoid deep knee flexion');
    expect(restored.some((n) => n.includes('cleared by physio'))).toBe(false);

    // GDPR export includes both normalized tables under coaching.
    const exported = await dataExport.buildUserDataExport(uid.memory);
    expect(Array.isArray(exported.coaching.agentMemoryFacts)).toBe(true);
    expect(exported.coaching.agentMemoryFacts.length).toBeGreaterThanOrEqual(4);
    expect(Array.isArray(exported.coaching.agentMessages)).toBe(true);
  });

  it('evicts multi-part splitNote groups atomically via groupId so (2/3) is never orphaned in SQLite', async () => {
    const longNote = Array.from({ length: 65 }, (_, i) => `Detailed rehab week ${i + 1} eccentric loading progression step with tempo 4-1-1.`).join(' ');
    await mem.appendMemory(uid.eviction, longNote);
    const initialFacts = await mem.readMemoryFacts(uid.eviction);
    expect(initialFacts.length).toBe(3);
    expect(initialFacts[0].groupId).toBeTruthy();
    expect(initialFacts.every((f) => f.groupId === initialFacts[0].groupId)).toBe(true);

    // Push enough single notes to trigger eviction of the oldest unpinned note (which is the 3-part group).
    for (let i = 0; i < mem.MAX_NOTES - 1; i++) {
      await mem.appendMemory(uid.eviction, `Distinct training log observation #${i}`);
    }
    const afterCap = await mem.readMemory(uid.eviction);
    expect(afterCap.some((n) => /\(\d+\/\d+\)$/.test(n))).toBe(false);
  });
});
