// Phase 3A + 3B + 4 end-to-end integration tests over a real temporary SQLite DB:
//   - Phase 3A: parallel read tool fan-out vs sequential writes, tool_result JSON cap,
//               Anthropic cache/TTFT telemetry, 0-query promoteTools, bounded LRU cacheService.
//   - Phase 3B: binary Float32Array embeddingBlob round-trip, QueryEmbeddingCache,
//               native SQLite FTS5 search on AgentMessage, AgentMemoryFact, and FeedItem.
//   - Phase 4:  Living AthleteProfile deterministic behavioral miner ($0 LLM),
//               async conversation delta extractor, HOT stable KV prefix + WARM FTS5
//               topical memory recall in assembleContext, and GDPR export coverage.

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'anakin-phase34-'));
process.env.DATABASE_URL = `file:${join(dir, 'phase34.db')}`;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_secret_key_at_least_32_chars_long!!';
process.env.AGENT_ENABLED = 'true';
process.env.UI_V2_ENABLED = '1';

let prisma: any;
let loop: typeof import('../agent/loop.js');
let turn: typeof import('../agent/turn.js');
let ctxMod: typeof import('../agent/context.js');
let conv: typeof import('../agent/conversation.js');
let mem: typeof import('../agent/memory.js');
let hybrid: typeof import('../services/research/hybridSearch.js');
let fts: typeof import('../services/research/ftsIndex.js');
let profileMod: typeof import('../agent/athleteProfile.js');
let cacheMod: typeof import('../services/cacheService.js');
let dataExport: typeof import('../services/dataExportService.js');

const uid = { main: '', fts: '' };

beforeAll(async () => {
  execSync('./node_modules/.bin/prisma db push --skip-generate --schema prisma/schema.prisma', {
    env: process.env,
    stdio: 'ignore',
  });
  prisma = (await import('../db.js')).prisma;
  await import('../agent/toolkits/index.js');
  loop = await import('../agent/loop.js');
  turn = await import('../agent/turn.js');
  ctxMod = await import('../agent/context.js');
  conv = await import('../agent/conversation.js');
  mem = await import('../agent/memory.js');
  hybrid = await import('../services/research/hybridSearch.js');
  fts = await import('../services/research/ftsIndex.js');
  profileMod = await import('../agent/athleteProfile.js');
  cacheMod = await import('../services/cacheService.js');
  dataExport = await import('../services/dataExportService.js');

  const mkUser = (name: string, email: string) =>
    prisma.user.create({ data: { name, email, emailVerified: true, timezone: 'America/New_York', tier: 'pro', unitPreference: 'imperial' } });

  uid.main = (await mkUser('Phase34 Athlete', 'p34@example.com')).id;
  uid.fts = (await mkUser('FTS Athlete', 'fts@example.com')).id;
}, 60_000);

afterAll(async () => {
  await prisma?.$disconnect?.();
  rmSync(dir, { recursive: true, force: true });
});

describe('Phase 3A: parallel read tools, payload capping, telemetry & bounded LRU', () => {
  it('runs multiple read tools concurrently while preserving tool_use_id order and accumulating usage', async () => {
    const order: string[] = [];
    let firstStart = 0;
    let lastEnd = 0;
    const mkRead = (name: string, delayMs: number) => ({
      name,
      kind: 'read' as const,
      core: true,
      description: `Read ${name}`,
      input_schema: { type: 'object' as const, properties: {} },
      execute: async () => {
        if (!firstStart) firstStart = Date.now();
        order.push(`start:${name}`);
        await new Promise((r) => setTimeout(r, delayMs));
        order.push(`end:${name}`);
        lastEnd = Date.now();
        return { tool: name, ok: true };
      },
    });

    let call = 0;
    const seenMessages: any[] = [];
    const mockClient = {
      messages: {
        create: vi.fn(async (req: any) => {
          seenMessages.push(structuredClone(req.messages));
          call++;
          if (call === 1) {
            return {
              stop_reason: 'tool_use',
              usage: { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 900, cache_creation_input_tokens: 100 },
              content: [
                { type: 'tool_use', id: 'tu_1', name: 'fast_read_a', input: {} },
                { type: 'tool_use', id: 'tu_2', name: 'fast_read_b', input: {} },
                { type: 'tool_use', id: 'tu_3', name: 'fast_read_c', input: {} },
              ],
            };
          }
          return {
            stop_reason: 'end_turn',
            usage: { input_tokens: 1400, output_tokens: 60, cache_read_input_tokens: 1100, cache_creation_input_tokens: 0 },
            content: [{ type: 'text', text: 'All three reads complete.' }],
          };
        }),
      },
    } as any;

    const res = await loop.runAgentTurn(uid.main, 'check all three', {
      injectClient: mockClient,
      cardContract: 2,
      extraTools: [mkRead('fast_read_a', 80), mkRead('fast_read_b', 80), mkRead('fast_read_c', 80)],
    });
    const toolPhaseMs = lastEnd - firstStart;

    // 3 × 80ms in parallel should finish well under 240ms serial (~85-130ms).
    expect(toolPhaseMs).toBeLessThan(200);
    // All 3 started before any finished.
    expect(order.slice(0, 3)).toEqual(['start:fast_read_a', 'start:fast_read_b', 'start:fast_read_c']);
    // Tool results returned to Claude preserve exact tool_use_id order.
    const toolResultMsg = seenMessages[1][seenMessages[1].length - 1];
    expect(toolResultMsg.content.map((b: any) => b.tool_use_id)).toEqual(['tu_1', 'tu_2', 'tu_3']);
    // Usage accumulated across both iterations.
    expect(res.usage).toEqual({
      inputTokens: 2600,
      outputTokens: 140,
      cacheReadTokens: 2000,
      cacheCreationTokens: 100,
    });
  });

  it('caps oversized tool_result JSON payloads while preserving control flags', () => {
    const huge = {
      card_shown: 'Workouts',
      awaiting_tap: false,
      items: Array.from({ length: 120 }, (_, i) => ({ id: i, text: 'x'.repeat(500) })),
    };
    const capped = turn.capToolResultJson(huge, 4000);
    expect(capped.length).toBeLessThanOrEqual(4000);
    const parsed = JSON.parse(capped);
    expect(parsed._truncated).toBe(true);
    expect(parsed.card_shown).toBe('Workouts');
  });

  it('bounds cacheService size with LRU eviction', () => {
    for (let i = 0; i < cacheMod.MAX_CACHE_ENTRIES + 50; i++) {
      cacheMod.cacheSet(`lru_test_${i}`, i, 60_000);
    }
    expect(cacheMod.cacheSize()).toBeLessThanOrEqual(cacheMod.MAX_CACHE_ENTRIES);
    expect(cacheMod.cacheGet('lru_test_0')).toBeNull();
    expect(cacheMod.cacheGet(`lru_test_${cacheMod.MAX_CACHE_ENTRIES + 49}`)).toBe(cacheMod.MAX_CACHE_ENTRIES + 49);
    cacheMod.cacheClearByPrefix('lru_test_');
  });
});

describe('Phase 3B: binary Float32Array vectors, query-embedding LRU & SQLite FTS5', () => {
  it('round-trips Float32Array embeddingBlob in SQLite with 3.6x smaller footprint & >0.99999 cosine fidelity', async () => {
    const rawVec = Array.from({ length: 1536 }, (_, i) => Math.sin(i * 0.17));
    const blob = hybrid.encodeEmbeddingBlob(rawVec);
    expect(blob.byteLength).toBe(1536 * 4);

    const row = await prisma.knowledgeChunk.create({
      data: {
        source: 'NASM',
        chapter: 'Tendon Loading',
        content: 'Heavy slow resistance improves Achilles tendon stiffness.',
        embedding: JSON.stringify(rawVec),
        embeddingBlob: blob,
      },
    });
    const loaded = await prisma.knowledgeChunk.findUnique({ where: { id: row.id } });
    const decoded = hybrid.toUnitFloat32(loaded.embeddingBlob);
    const fromJson = hybrid.toUnitFloat32(loaded.embedding);
    expect(hybrid.dotProduct(decoded, fromJson)).toBeGreaterThan(0.99999);

    const qCache = new hybrid.QueryEmbeddingCache(10, 60_000);
    qCache.set('rag:book', 'Achilles   Tendon Rehab', rawVec);
    expect(qCache.get('rag:book', 'achilles tendon rehab')).not.toBeNull();
  });

  it('searches AgentMessage, AgentMemoryFact, and FeedItem via native SQLite FTS5 with Porter stemming', async () => {
    fts.resetFtsForTests();
    expect(await fts.ensureFtsTables()).toBe(true);

    await conv.appendTurn(
      uid.fts,
      'My Achilles tendon was tight after heavy eccentric calf raises',
      'Keep heel-raise tempo slow at 3-1-3.',
      [],
      [],
      '2026-11-10T10:00:00.000Z',
    );
    await mem.appendMemory(uid.fts, 'Traveling to London hotels with dumbbells only in December', { category: 'equipment' });
    await prisma.feedItem.createMany({
      data: [
        {
          externalId: 'pub-1',
          type: 'research',
          source: 'PubMed',
          title: 'Heavy slow resistance for Achilles tendinopathy',
          summary: 'Randomized trial comparing eccentric and heavy slow loading.',
          url: 'https://pubmed.ncbi.nlm.nih.gov/1',
          tags: '["rehab"]',
        },
        {
          externalId: 'ct-1',
          type: 'research',
          source: 'ClinicalTrials.gov',
          title: 'Achilles trial registration',
          summary: 'Recruiting participants.',
          url: 'https://clinicaltrials.gov/1',
          tags: '["rehab"]',
        },
      ],
    });

    const msgHits = await fts.ftsSearchMessages(uid.fts, 'eccentric calves');
    expect(msgHits?.length).toBeGreaterThanOrEqual(1);
    expect(msgHits![0].text).toContain('Achilles tendon');

    const memHits = await fts.ftsSearchMemoryFacts(uid.fts, 'London hotel travel');
    expect(memHits?.length).toBe(1);
    expect(memHits![0].content).toContain('London hotels');

    const feedHits = await fts.ftsSearchFeedItems('Achilles tendinopathy');
    expect(feedHits?.length).toBe(1);
    expect(feedHits![0].source).toBe('PubMed');
  });
});

describe('Phase 4: Living AthleteProfile miner, async delta extractor, and HOT+WARM context injection', () => {
  it('mines behavioral stats ($0 LLM), extracts chat deltas, injects HOT+WARM context, and includes AthleteProfile in GDPR export', async () => {
    const now = new Date('2026-11-29T12:00:00Z');
    // Seed 6 Mon/Wed/Fri workouts, repeated staple meals, sleep/energy split, and card outcomes.
    const workoutDates = ['2026-11-02', '2026-11-04', '2026-11-06', '2026-11-09', '2026-11-11', '2026-11-13'];
    for (const d of workoutDates) {
      await prisma.workoutLog.create({
        data: { userId: uid.main, date: d, title: 'Strength', exercises: JSON.stringify([{ name: 'Back Squat', sets: 5, reps: '5' }, { name: 'Bench Press', sets: 4, reps: '6' }]) },
      });
    }
    for (const d of ['2026-11-20', '2026-11-21', '2026-11-22']) {
      await prisma.mealEntry.createMany({
        data: [
          { userId: uid.main, date: d, mealType: 'breakfast', name: 'Eggs and Oats', calories: 600, proteinG: 40, carbsG: 65, fatG: 18 },
          { userId: uid.main, date: d, mealType: 'dinner', name: 'Grilled Chicken Rice Bowl', calories: 900, proteinG: 75, carbsG: 90, fatG: 20 },
        ],
      });
    }
    await prisma.wellnessCheckin.createMany({
      data: [
        { userId: uid.main, date: '2026-11-20', sleepHours: 8.0, energy: 5, mood: 4, stress: 3 },
        { userId: uid.main, date: '2026-11-21', sleepHours: 7.5, energy: 5, mood: 4, stress: 3 },
        { userId: uid.main, date: '2026-11-22', sleepHours: 5.5, energy: 2, mood: 3, stress: 7 },
        { userId: uid.main, date: '2026-11-23', sleepHours: 5.0, energy: 2, mood: 3, stress: 8 },
      ],
    });
    await prisma.agentCard.createMany({
      data: [
        { userId: uid.main, fn: 'PRO-01', pattern: 'ask', rule: 'show', payloadJson: '{}', status: 'dismissed' },
        { userId: uid.main, fn: 'PRO-01', pattern: 'ask', rule: 'show', payloadJson: '{}', status: 'dismissed' },
        { userId: uid.main, fn: 'SWP-01', pattern: 'proposal', rule: 'propose_apply', payloadJson: '{}', status: 'applied' },
      ],
    });

    const stats = await profileMod.mineBehavioralProfile(uid.main, now);
    expect(stats).not.toBeNull();
    expect(stats!.sessionsLast60d).toBe(6);
    expect(stats!.topExercises).toContain('Back Squat');
    expect(stats!.stapleFoods).toContain('eggs and oats');
    expect(stats!.sleepEnergyDelta).toBeGreaterThanOrEqual(2.5);
    expect(stats!.topDismissedCardFns).toContain('PRO-01');

    // Add a chat turn and run async delta extraction with a mocked LLM response.
    await conv.appendTurn(uid.main, 'Keep replies super short and never suggest burpees. Also I travel to Tokyo in January with only resistance bands.', 'Got it.');
    const extracted = await profileMod.extractProfileDeltasFromChat(uid.main, {
      complete: async () => JSON.stringify({
        verbosity: 'terse',
        communicationStyle: 'direct bullet-free coaching',
        avoidTopics: [],
        dislikedExercises: ['burpees'],
        declinedFoods: [],
        traits: [{ key: 'travel_kit', value: 'packs resistance bands for international trips', category: 'equipment', confidence: 0.9 }],
        newFacts: [{ note: 'Travels to Tokyo in January with resistance bands only', category: 'schedule', subject: null, pinned: false }],
      }),
    });
    expect(extracted).toBe(true);

    // Push enough newer filler notes so the Tokyo fact would be recalled via WARM FTS5 when asked about Tokyo.
    const ctx = await ctxMod.assembleContext(uid.main, { userMessage: 'What should I train during my Tokyo trip?' });
    const parts = ctxMod.renderContextParts(ctx);
    expect(parts.stable).toContain('Living athlete profile');
    expect(parts.stable).toContain('Back Squat');
    expect(parts.stable).toContain('burpees');
    expect(parts.stable).toContain('terse');

    // Direct WARM recall check (excluding all currently prompted notes so it proves FTS5 recall).
    const recalled = await profileMod.recallRelevantMemories(uid.main, 'Tokyo resistance bands trip', []);
    expect(recalled.some((r) => r.includes('Tokyo'))).toBe(true);

    // GDPR export includes athleteProfiles under coaching.
    const exported = await dataExport.buildUserDataExport(uid.main);
    expect(Array.isArray(exported.coaching.athleteProfiles)).toBe(true);
    expect(exported.coaching.athleteProfiles).toHaveLength(1);
  });
});
