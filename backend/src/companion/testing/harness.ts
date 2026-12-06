// Test and scenario harness for the companion engine. Three jobs:
//
//   1. Isolation. Agent tools call the API over loopback on the port the live
//      service uses, and Prisma follows DATABASE_URL: a test that forgets
//      either can write to production. tempDatabase() refuses any database
//      that is not a fresh file in the temp directory, and blockLoopback()
//      makes every loopback call throw.
//   2. A scripted model: a stand-in Anthropic client that replays the tool
//      calls a test lists, and records what it was sent.
//   3. Small builders for the things every test needs.

import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** Throws unless DATABASE_URL is a file inside the temp directory. */
export function assertIsolatedDatabase(url: string | undefined = process.env.DATABASE_URL): void {
  if (!url || !url.startsWith('file:')) throw new Error('companion tests need a file: DATABASE_URL');
  const path = resolve(url.slice('file:'.length));
  if (!path.startsWith(resolve(tmpdir())) || /dev\.db$/.test(path) || /fitness_ai_repo/.test(path)) throw new Error(`refusing to run against ${path}: not a temporary database`);
}

/** Create a fresh SQLite file with the current schema and point Prisma at it. Call before importing anything that imports db.ts. */
export function tempDatabase(name: string): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), `companion-${name}-`));
  process.env.DATABASE_URL = `file:${join(dir, 'test.db')}`;
  assertIsolatedDatabase();
  execSync('./node_modules/.bin/prisma db push --skip-generate --schema prisma/schema.prisma', { env: process.env, stdio: 'ignore' });
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Make every agent loopback call fail loudly instead of reaching whatever listens on the API port. */
export async function blockLoopback(): Promise<{ calls: string[] }> {
  const calls: string[] = [];
  const { setLoopbackFetcherForTests } = await import('../../agent/loopback.js');
  setLoopbackFetcherForTests((async (url: any) => { calls.push(String(url)); throw new Error(`loopback blocked in tests: ${String(url)}`); }) as any);
  return { calls };
}

export interface ScriptedCall { name: string; input: Record<string, unknown> }
export type ScriptStep = ScriptedCall | ScriptedCall[] | { text: string };

/** A stand-in for the Anthropic client. Each step is one model response. */
export function scriptedClient(steps: ScriptStep[], usage = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }) {
  const requests: any[] = [];
  let i = 0;
  let id = 0;
  const client = {
    messages: {
      create: async (req: any) => {
        requests.push(JSON.parse(JSON.stringify(req)));
        const step = steps[Math.min(i, steps.length - 1)];
        i++;
        if (!step) throw new Error('scripted client has no steps');
        if ('text' in (step as any)) return { content: [{ type: 'text', text: (step as any).text }], stop_reason: 'end_turn', usage };
        const calls = Array.isArray(step) ? step : [step as ScriptedCall];
        return { content: calls.map((c) => ({ type: 'tool_use', id: `tu_${++id}`, name: c.name, input: c.input })), stop_reason: 'tool_use', usage };
      },
    },
  };
  return { client: client as any, requests, calls: () => i };
}

export const silent = (reason = 'nothing worth saying', category = 'nothing_useful'): ScriptedCall => ({ name: 'stay_silent', input: { category, reason } });

export function nudge(over: Record<string, unknown> = {}): ScriptedCall {
  return { name: 'propose_nudge', input: {
    topic: 'protein gap', area: 'fuel', kind: 'checkin', basis: 'stated',
    template: 'You have {{left}} of protein left today. Want an idea for dinner?',
    slots: [{ name: 'left', receipt: 'p0', field: 'fuel.remaining.protein_g', format: 'grams' }],
    primary_reply: 'Yes, show me', valid_for_min: 120, why: 'protein is short and dinner is ahead',
    ...over,
  } };
}

export const trigger = (type: string, occurredAt: Date, payload: Record<string, unknown> = {}, eventId = `ev_${Math.random().toString(36).slice(2, 10)}`) => ({ eventId, type, occurredAt: occurredAt.toISOString(), payload }) as any;
