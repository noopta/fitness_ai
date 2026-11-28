// Prisma queries that type-checked loosely but were rejected by the query
// engine at runtime. Run against a real (temporary) SQLite database because
// a mocked client accepts any argument shape — the bug class this guards.
//  - delete_post with no postId filtered `recipientId: null` on a required
//    column (broadcasts store recipientId === sharerId) and threw.
//  - GET /growth/recommendations ordered by Recommendation.createdAt, a
//    column the model doesn't have, and 500'd.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';

const dir = mkdtempSync(join(tmpdir(), 'query-shapes-'));
process.env.DATABASE_URL = `file:${join(dir, 'test.db')}`;
process.env.GROWTH_API_SECRET = 'growth-test-secret';

let prisma: any;
let app: express.Express;
let social: typeof import('../agent/toolkits/social.js');
const me = { id: '' };
const friend = { id: '' };

beforeAll(async () => {
  execSync('./node_modules/.bin/prisma db push --skip-generate --schema prisma/schema.prisma', { env: process.env, stdio: 'ignore' });
  const { PrismaClient } = await import('@prisma/client');
  prisma = new PrismaClient();
  social = await import('../agent/toolkits/social.js');
  const { default: growth } = await import('../routes/growth.js');
  app = express();
  app.use(express.json());
  app.use('/api', growth);
  me.id = (await prisma.user.create({ data: { name: 'Me', email: 'me@example.com' } })).id;
  friend.id = (await prisma.user.create({ data: { name: 'Friend', email: 'friend@example.com' } })).id;
}, 60_000);

afterAll(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

describe('delete_post with no postId', () => {
  const tool = () => social.SOCIAL_TOOLS.find((t) => t.name === 'delete_post')!;
  const post = (over: Record<string, unknown>) => prisma.sharedItem.create({ data: { sharerId: me.id, recipientId: me.id, itemType: 'post', payload: '{}', ...over } });

  it('picks the latest broadcast post, not a direct share sent after it', async () => {
    await post({ caption: 'old post', createdAt: new Date('2026-11-01T10:00:00Z') });
    await post({ caption: 'new post', createdAt: new Date('2026-11-20T10:00:00Z') });
    await post({ caption: 'direct share to a friend', recipientId: friend.id, createdAt: new Date('2026-11-25T10:00:00Z') });
    const r: any = await tool().execute({}, me.id);
    expect(r.what).toBe('new post');
  });

  it('says so when the user has no posts, instead of crashing on the query', async () => {
    await expect(tool().execute({}, friend.id)).rejects.toThrow('That isn’t one of your posts.');
  });
});

describe('GET /growth/recommendations', () => {
  it('returns pending recommendations, newest digest first', async () => {
    const rec = { description: 'd', targetMetric: 'm', mechanism: 'x', effort: 'S', risk: 'low', falsification: 'f', tier: 'A' };
    const older = await prisma.dailyDigest.create({ data: { date: '2026-11-20', metricsJson: '{}', digestMarkdown: '', modelUsed: 't' } });
    const newer = await prisma.dailyDigest.create({ data: { date: '2026-11-27', metricsJson: '{}', digestMarkdown: '', modelUsed: 't' } });
    await prisma.recommendation.create({ data: { ...rec, digestId: older.id, title: 'from the older digest' } });
    await prisma.recommendation.create({ data: { ...rec, digestId: newer.id, title: 'from the newer digest' } });
    const res = await request(app).get('/api/growth/recommendations').set('x-growth-secret', 'growth-test-secret');
    expect(res.status).toBe(200);
    const titles = (res.body.recommendations ?? res.body.recs ?? res.body).map((r: any) => r.title);
    expect(titles).toEqual(['from the newer digest', 'from the older digest']);
  });
});
