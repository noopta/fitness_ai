// Shared PrismaClient singleton so SQLite WAL + busy_timeout apply to every
// query in the process instead of opening ~140 separate connection pools.
// Uses a lazy Proxy so Vitest per-file `vi.mock('@prisma/client', ...)` mocks
// still intercept instantiation cleanly.

import { PrismaClient } from '@prisma/client';

let _client: PrismaClient | null = null;
let _pragmasApplied = false;

export function getPrisma(): PrismaClient {
  if (!_client) {
    _client = new PrismaClient();
    const isTest = process.env.NODE_ENV === 'test' || !!process.env.VITEST;
    if (!_pragmasApplied && !isTest && typeof (_client as any).$queryRawUnsafe === 'function') {
      _pragmasApplied = true;
      void (_client as any)
        .$queryRawUnsafe('PRAGMA journal_mode=WAL;')
        .then(() => (_client as any).$queryRawUnsafe('PRAGMA busy_timeout=5000;'))
        .catch(() => {});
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
