// Native SQLite FTS5 full-text search (Phase 3B) for AgentMessage,
// AgentMemoryFact, and FeedItem. Uses Porter stemming + unicode61 tokenization
// + native bm25() ranking in <1 ms without loading rows into Node heap.
// Fails soft (returns null) when Prisma is mocked in unit tests or FTS5 is unavailable.

import { prisma } from '../../db.js';
import { tokenizeLexical } from './hybridSearch.js';

let ftsReady = false;
let ftsInitPromise: Promise<boolean> | null = null;

function canRunRaw(): boolean {
  const p = prisma as any;
  return typeof p?.$executeRawUnsafe === 'function' && typeof p?.$queryRawUnsafe === 'function';
}

/**
 * Build a safe FTS5 MATCH expression from user/agent query text (OR-joined
 * quoted prefix tokens so punctuation, hyphens, or FTS operators can never
 * cause a syntax error).
 */
export function buildFtsMatchQuery(query: string, mode: 'AND' | 'OR' = 'OR'): string | null {
  const tokens = [...new Set(tokenizeLexical(query))]
    .map((t) => t.replace(/[^a-z0-9]/g, ''))
    .filter((t) => t.length >= 2)
    .slice(0, 10);
  if (!tokens.length) return null;
  const joiner = mode === 'AND' ? ' AND ' : ' OR ';
  return tokens.map((t) => `"${t}"*`).join(joiner);
}

/**
 * Idempotently create FTS5 virtual tables and sync triggers for AgentMessage,
 * AgentMemoryFact, and FeedItem. Safe to call repeatedly; backfills once when
 * a virtual table is newly created.
 */
export async function ensureFtsTables(): Promise<boolean> {
  if (ftsReady) return true;
  if (!canRunRaw()) return false;
  if (ftsInitPromise) return ftsInitPromise;

  const p = prisma as any;
  ftsInitPromise = (async () => {
    try {
      // 1. AgentMessage FTS5
      await p.$executeRawUnsafe(`
        CREATE VIRTUAL TABLE IF NOT EXISTS "AgentMessageFts" USING fts5(
          id UNINDEXED,
          userId UNINDEXED,
          at UNINDEXED,
          role UNINDEXED,
          text,
          tokenize='porter unicode61'
        );
      `);
      await p.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS agent_message_fts_ai AFTER INSERT ON "AgentMessage" BEGIN
          INSERT INTO "AgentMessageFts"(id, userId, at, role, text) VALUES (new.id, new.userId, new.at, new.role, new.text);
        END;
      `);
      await p.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS agent_message_fts_ad AFTER DELETE ON "AgentMessage" BEGIN
          DELETE FROM "AgentMessageFts" WHERE id = old.id;
        END;
      `);
      await p.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS agent_message_fts_au AFTER UPDATE ON "AgentMessage" BEGIN
          DELETE FROM "AgentMessageFts" WHERE id = old.id;
          INSERT INTO "AgentMessageFts"(id, userId, at, role, text) VALUES (new.id, new.userId, new.at, new.role, new.text);
        END;
      `);
      await p.$executeRawUnsafe(`
        INSERT INTO "AgentMessageFts"(id, userId, at, role, text)
        SELECT m.id, m.userId, m.at, m.role, m.text FROM "AgentMessage" m
        WHERE NOT EXISTS (SELECT 1 FROM "AgentMessageFts" f WHERE f.id = m.id);
      `);

      // 2. AgentMemoryFact FTS5
      await p.$executeRawUnsafe(`
        CREATE VIRTUAL TABLE IF NOT EXISTS "AgentMemoryFactFts" USING fts5(
          id UNINDEXED,
          userId UNINDEXED,
          category UNINDEXED,
          subject,
          content,
          tokenize='porter unicode61'
        );
      `);
      await p.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS agent_memory_fact_fts_ai AFTER INSERT ON "AgentMemoryFact" BEGIN
          INSERT INTO "AgentMemoryFactFts"(id, userId, category, subject, content)
          VALUES (new.id, new.userId, new.category, coalesce(new.subject, ''), new.content);
        END;
      `);
      await p.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS agent_memory_fact_fts_ad AFTER DELETE ON "AgentMemoryFact" BEGIN
          DELETE FROM "AgentMemoryFactFts" WHERE id = old.id;
        END;
      `);
      await p.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS agent_memory_fact_fts_au AFTER UPDATE ON "AgentMemoryFact" BEGIN
          DELETE FROM "AgentMemoryFactFts" WHERE id = old.id;
          INSERT INTO "AgentMemoryFactFts"(id, userId, category, subject, content)
          VALUES (new.id, new.userId, new.category, coalesce(new.subject, ''), new.content);
        END;
      `);
      await p.$executeRawUnsafe(`
        INSERT INTO "AgentMemoryFactFts"(id, userId, category, subject, content)
        SELECT f.id, f.userId, f.category, coalesce(f.subject, ''), f.content FROM "AgentMemoryFact" f
        WHERE NOT EXISTS (SELECT 1 FROM "AgentMemoryFactFts" x WHERE x.id = f.id);
      `);

      // 3. FeedItem FTS5 (research feed papers)
      await p.$executeRawUnsafe(`
        CREATE VIRTUAL TABLE IF NOT EXISTS "FeedItemFts" USING fts5(
          id UNINDEXED,
          title,
          summary,
          source UNINDEXED,
          tokenize='porter unicode61'
        );
      `);
      await p.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS feed_item_fts_ai AFTER INSERT ON "FeedItem" BEGIN
          INSERT INTO "FeedItemFts"(id, title, summary, source)
          VALUES (new.id, coalesce(new.title, ''), coalesce(new.summary, ''), coalesce(new.source, ''));
        END;
      `);
      await p.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS feed_item_fts_ad AFTER DELETE ON "FeedItem" BEGIN
          DELETE FROM "FeedItemFts" WHERE id = old.id;
        END;
      `);
      await p.$executeRawUnsafe(`
        CREATE TRIGGER IF NOT EXISTS feed_item_fts_au AFTER UPDATE ON "FeedItem" BEGIN
          DELETE FROM "FeedItemFts" WHERE id = old.id;
          INSERT INTO "FeedItemFts"(id, title, summary, source)
          VALUES (new.id, coalesce(new.title, ''), coalesce(new.summary, ''), coalesce(new.source, ''));
        END;
      `);
      await p.$executeRawUnsafe(`
        INSERT INTO "FeedItemFts"(id, title, summary, source)
        SELECT fi.id, coalesce(fi.title, ''), coalesce(fi.summary, ''), coalesce(fi.source, '') FROM "FeedItem" fi
        WHERE NOT EXISTS (SELECT 1 FROM "FeedItemFts" x WHERE x.id = fi.id);
      `);

      ftsReady = true;
      return true;
    } catch {
      return false;
    } finally {
      ftsInitPromise = null;
    }
  })();

  return ftsInitPromise;
}

export function resetFtsForTests() {
  ftsReady = false;
  ftsInitPromise = null;
}

/** Fast FTS5 search over a user's active (validUntil IS NULL, unflagged) AgentMemoryFact rows. */
export async function ftsSearchMemoryFacts(
  userId: string,
  query: string,
  limit = 6,
): Promise<Array<{ id: string; category: string; subject: string | null; content: string; pinned: boolean; score: number }> | null> {
  const match = buildFtsMatchQuery(query, 'OR');
  if (!match) return [];
  if (!(await ensureFtsTables())) return null;
  try {
    const rows: any[] = await (prisma as any).$queryRawUnsafe(
      `SELECT f.id, f.category, f.subject, f.content, f.pinned, -bm25("AgentMemoryFactFts") AS score
       FROM "AgentMemoryFactFts"
       JOIN "AgentMemoryFact" f ON f.id = "AgentMemoryFactFts".id
       WHERE "AgentMemoryFactFts" MATCH ?
         AND f.userId = ?
         AND f.validUntil IS NULL
         AND f.flagged = 0
       ORDER BY bm25("AgentMemoryFactFts") ASC
       LIMIT ?`,
      match,
      userId,
      Math.max(1, Math.min(20, limit)),
    );
    return rows.map((r) => ({
      id: String(r.id),
      category: String(r.category ?? 'general'),
      subject: r.subject ? String(r.subject) : null,
      content: String(r.content ?? ''),
      pinned: Boolean(r.pinned),
      score: Number(r.score ?? 0),
    }));
  } catch {
    return null;
  }
}

/** Fast FTS5 search over curated research FeedItem rows (excluding ClinicalTrials). */
export async function ftsSearchFeedItems(
  query: string,
  limit = 10,
): Promise<Array<{ id: string; title: string; summary: string | null; source: string; url: string }> | null> {
  const match = buildFtsMatchQuery(query, 'OR');
  if (!match) return [];
  if (!(await ensureFtsTables())) return null;
  try {
    const rows: any[] = await (prisma as any).$queryRawUnsafe(
      `SELECT fi.id, fi.title, fi.summary, fi.source, fi.url
       FROM "FeedItemFts"
       JOIN "FeedItem" fi ON fi.id = "FeedItemFts".id
       WHERE "FeedItemFts" MATCH ?
         AND fi.source NOT LIKE '%ClinicalTrials%'
       ORDER BY bm25("FeedItemFts") ASC
       LIMIT ?`,
      match,
      Math.max(1, Math.min(30, limit)),
    );
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title ?? ''),
      summary: r.summary != null ? String(r.summary) : null,
      source: String(r.source ?? ''),
      url: String(r.url ?? ''),
    }));
  } catch {
    return null;
  }
}

/** Fast FTS5 candidate retrieval over AgentMessage rows with optional [from, to] date bounds. */
export async function ftsSearchMessages(
  userId: string,
  query: string,
  opts: { from?: string | null; to?: string | null; limit?: number } = {},
): Promise<Array<{ id: string; role: 'user' | 'assistant'; text: string; at: string }> | null> {
  const match = buildFtsMatchQuery(query, 'OR');
  if (!match) return [];
  if (!(await ensureFtsTables())) return null;
  try {
    const clauses = ['"AgentMessageFts" MATCH ?', 'm.userId = ?'];
    const params: unknown[] = [match, userId];
    if (opts.from) { clauses.push('m.at >= ?'); params.push(`${opts.from}T00:00:00.000Z`); }
    if (opts.to) { clauses.push('m.at <= ?'); params.push(`${opts.to}T23:59:59.999Z`); }
    params.push(Math.max(1, Math.min(100, opts.limit ?? 40)));
    const rows: any[] = await (prisma as any).$queryRawUnsafe(
      `SELECT m.id, m.role, m.text, m.at
       FROM "AgentMessageFts"
       JOIN "AgentMessage" m ON m.id = "AgentMessageFts".id
       WHERE ${clauses.join(' AND ')}
       ORDER BY bm25("AgentMessageFts") ASC, m.at DESC
       LIMIT ?`,
      ...params,
    );
    return rows.map((r) => ({
      id: String(r.id),
      role: r.role === 'assistant' ? 'assistant' : 'user',
      text: String(r.text ?? ''),
      at: String(r.at ?? ''),
    }));
  } catch {
    return null;
  }
}
