// Shared PrismaClient singleton so SQLite WAL + performance pragmas apply to
// every query in the process instead of opening ~140 separate connection pools.
// Uses a lazy Proxy so Vitest per-file `vi.mock('@prisma/client', ...)` mocks
// still intercept instantiation cleanly.

import { PrismaClient } from '@prisma/client';

let _client: PrismaClient | null = null;
let _pragmasApplied = false;

export const SQLITE_RUNTIME_PRAGMAS = [
  'PRAGMA journal_mode=WAL;',
  'PRAGMA busy_timeout=5000;',
  'PRAGMA synchronous=NORMAL;',
  'PRAGMA cache_size=-32000;',
  'PRAGMA mmap_size=134217728;',
  'PRAGMA temp_store=MEMORY;',
] as const;

export function getPrisma(): PrismaClient {
  if (!_client) {
    _client = new PrismaClient();
    const isTest = process.env.NODE_ENV === 'test' || !!process.env.VITEST;
    if (!_pragmasApplied && !isTest && typeof (_client as any).$queryRawUnsafe === 'function') {
      _pragmasApplied = true;
      void (async () => {
        for (const sql of SQLITE_RUNTIME_PRAGMAS) {
          await (_client as any).$queryRawUnsafe(sql).catch(() => {});
        }
      })();
    }
  }
  return _client;
}

export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const client = getPrisma() as any;
    const val = client[prop];
    return typeof val === 'function' ? val.bind(client) : val;
  },
});
