// Companion routes over the real router and a temporary database: the routes
// do not exist for an account the engine is off for, every row is scoped to
// the caller, collection needs its consent switch, and the shadow log is
// admin-only.
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { tempDatabase } from '../companion/testing/harness.js';

const db = tempDatabase('routes');
process.env.ADMIN_EMAILS = 'admin@example.com';
process.env.COMPANION_ENGINE = 'off';

vi.mock('../middleware/requireAuth.js', () => ({ requireAuth: (req: any, res: any, next: any) => { const id = req.get('X-Test-User'); if (!id) return res.status(401).json({ error: 'Authentication required' }); req.user = { id, tier: 'pro', email: req.get('X-Test-Email') ?? null }; next(); } }));

let app: express.Express;
let prisma: any;
const id = { on: '', other: '', off: '', admin: '' };
const as = (user: string, email?: string) => (r: request.Test) => (email ? r.set('X-Test-User', user).set('X-Test-Email', email) : r.set('X-Test-User', user));

beforeAll(async () => {
  prisma = (await import('../db.js')).prisma;
  const mk = async (email: string) => (await prisma.user.create({ data: { email, tier: 'pro', timezone: 'America/Toronto' } })).id;
  id.on = await mk('on@example.com'); id.other = await mk('other@example.com'); id.off = await mk('off@example.com'); id.admin = await mk('admin@example.com');
  process.env.COMPANION_SHADOW_USERS = [id.on, id.other, id.admin].join(',');
  const { default: router } = await import('../routes/companion.js');
  app = express(); app.use(express.json()); app.use('/api', router);
}, 120_000);
afterAll(async () => { await prisma?.$disconnect?.(); db.cleanup(); });

describe('access', () => {
  it('needs a signed-in user, and does not exist for an account the engine is off for', async () => {
    expect((await request(app).get('/api/companion/state')).status).toBe(401);
    expect((await as(id.off)(request(app).get('/api/companion/state'))).status).toBe(404);
    expect((await as(id.off)(request(app).post('/api/signals/place').send({ placeId: 'x', transition: 'entered', occurredAt: new Date().toISOString() }))).status).toBe(404);
    const ok = await as(id.on)(request(app).get('/api/companion/state'));
    expect(ok.status).toBe(200);
    expect(ok.body.consent).toMatchObject({ location_geofence: false, calendar_read: false, proactive_food_nudges: true });
  });
});

describe('saved places', () => {
  let placeId = '';
  it('saves a place; watching it needs the location switch', async () => {
    const bad = await as(id.on)(request(app).post('/api/companion/places').send({ label: 'lair', lat: 999, lng: 0 }));
    expect(bad.status).toBe(400);
    const res = await as(id.on)(request(app).post('/api/companion/places').send({ label: 'gym', name: 'Iron <b>Works</b>', lat: 43.55, lng: -80.25, geofenceEnabled: true }));
    expect(res.status).toBe(201);
    expect(res.body.place).toMatchObject({ label: 'gym', name: 'Iron  b Works /b', geofenceEnabled: false });
    placeId = res.body.place.id;
    await as(id.on)(request(app).put('/api/companion/consent').send({ category: 'location_geofence', granted: true }));
    const on = await as(id.on)(request(app).patch(`/api/companion/places/${placeId}`).send({ geofenceEnabled: true }));
    expect(on.body.place.geofenceEnabled).toBe(true);
  });
  it('another user cannot read, change, signal or delete it', async () => {
    expect((await as(id.other)(request(app).get('/api/companion/state'))).body.places).toEqual([]);
    expect((await as(id.other)(request(app).patch(`/api/companion/places/${placeId}`).send({ name: 'mine now' }))).status).toBe(404);
    expect((await as(id.other)(request(app).delete(`/api/companion/places/${placeId}`))).status).toBe(404);
    await as(id.other)(request(app).put('/api/companion/consent').send({ category: 'location_geofence', granted: true }));
    const sig = await as(id.other)(request(app).post('/api/signals/place').send({ placeId, transition: 'entered', occurredAt: new Date().toISOString() }));
    expect(sig.body).toEqual({ accepted: false, reason: 'unknown_place' });
    expect((await prisma.userPlace.findUnique({ where: { id: placeId } })).lastTransition).toBeNull();
  });
  it('accepts a crossing by place id only, and rejects a body that tries to send coordinates as the signal', async () => {
    const ok = await as(id.on)(request(app).post('/api/signals/place').send({ placeId, transition: 'entered', occurredAt: new Date().toISOString(), eventId: 'abc' }));
    expect(ok.status).toBe(202);
    expect(ok.body).toEqual({ accepted: true });
    expect((await as(id.on)(request(app).post('/api/signals/place').send({ lat: 43.5, lng: -80.2, transition: 'entered', occurredAt: new Date().toISOString() }))).status).toBe(400);
    expect((await as(id.on)(request(app).post('/api/signals/place').send({ placeId, transition: 'teleported', occurredAt: new Date().toISOString() }))).status).toBe(400);
    const ev = await prisma.domainEvent.findMany({ where: { userId: id.on } });
    expect(ev).toHaveLength(1);
    expect(ev[0].payloadJson).not.toMatch(/43\.5|80\.2/);
  });
  it('turning the switch off answers every later crossing with no_consent', async () => {
    const off = await as(id.on)(request(app).put('/api/companion/consent').send({ category: 'location_geofence', granted: false }));
    expect(off.body).toMatchObject({ purged: true, consent: { location_geofence: false } });
    const sig = await as(id.on)(request(app).post('/api/signals/place').send({ placeId, transition: 'exited', occurredAt: new Date().toISOString() }));
    expect(sig.body).toEqual({ accepted: false, reason: 'no_consent' });
    expect(await prisma.domainEvent.count({ where: { userId: id.on, type: 'place_transition' } })).toBe(0);
    expect((await as(id.on)(request(app).put('/api/companion/consent').send({ category: 'everything', granted: true }))).status).toBe(400);
  });
});

describe('calendar and supplies', () => {
  it('calendar sync needs its switch and validates its windows', async () => {
    const start = new Date(Date.now() + 3_600_000).toISOString(), end = new Date(Date.now() + 7_200_000).toISOString();
    const no = await as(id.on)(request(app).post('/api/signals/calendar-sync').send({ windows: [{ start, end, status: 'busy' }] }));
    expect(no.body).toMatchObject({ accepted: false, reason: 'no_consent' });
    await as(id.on)(request(app).put('/api/companion/consent').send({ category: 'calendar_read', granted: true }));
    expect((await as(id.on)(request(app).post('/api/signals/calendar-sync').send({ windows: [{ start, end, status: 'busy', label: 'Meeting with Priya' }] }))).status).toBe(400);
    const ok = await as(id.on)(request(app).post('/api/signals/calendar-sync').send({ windows: [{ start, end, status: 'busy', label: 'work' }] }));
    expect(ok.body).toMatchObject({ accepted: true, stored: 1 });
  });
  it('a supply can be answered or removed only by its owner', async () => {
    const { trackSupply } = await import('../companion/clocked.js');
    const s = await trackSupply(id.on, { name: 'Creatine', containerSize: 60, dailyDose: 1 });
    expect((await as(id.other)(request(app).post(`/api/companion/supplies/${s.id}/answer`).send({ answer: 'out' }))).status).toBe(404);
    expect((await as(id.on)(request(app).post(`/api/companion/supplies/${s.id}/answer`).send({ answer: 'gone' }))).status).toBe(400);
    expect((await as(id.on)(request(app).post(`/api/companion/supplies/${s.id}/answer`).send({ answer: 'plenty' }))).status).toBe(200);
    expect((await as(id.other)(request(app).delete(`/api/companion/supplies/${s.id}`))).status).toBe(404);
    expect((await as(id.on)(request(app).delete(`/api/companion/supplies/${s.id}`))).status).toBe(200);
    expect(await prisma.scheduledJob.count({ where: { dedupeKey: `clocked:consumable:${s.id}`, status: 'pending' } })).toBe(0);
  });
});

describe('admin: the shadow log', () => {
  it('is closed to ordinary users', async () => {
    for (const path of ['/api/admin/companion/summary', '/api/admin/companion/runs']) expect((await as(id.on, 'on@example.com')(request(app).get(path))).status).toBe(403);
    expect((await as(id.on, 'on@example.com')(request(app).post('/api/admin/companion/hold').send({ on: false }))).status).toBe(403);
  });
  it('an admin can read runs, review one, and a wrong fact in a sent message stops live delivery', async () => {
    const mk = (mode: string, gateDecision: string) => prisma.proactiveShadowRun.create({ data: { userId: id.on, mode, triggerJson: '{}', pictureText: 'p', pictureHash: 'h', decision: 'propose_nudge', gateDecision, renderedText: 'Want it?' } });
    const shadowRun = await mk('shadow', 'would_send');
    const liveRun = await mk('live', 'sent');
    const admin = as(id.admin, 'admin@example.com');
    const runs = await admin(request(app).get('/api/admin/companion/runs?gate=would_send'));
    expect(runs.body.runs.map((r: any) => r.id)).toEqual([shadowRun.id]);
    const a = await admin(request(app).post(`/api/admin/companion/runs/${shadowRun.id}/review`).send({ verdict: 'wrong_fact', note: 'wrong hours' }));
    expect(a.body).toEqual({ ok: true, hold: false });
    const b = await admin(request(app).post(`/api/admin/companion/runs/${liveRun.id}/review`).send({ verdict: 'wrong_fact' }));
    expect(b.body).toEqual({ ok: true, hold: true });
    const sum = await admin(request(app).get('/api/admin/companion/summary'));
    expect(sum.body.hold.reason).toContain('wrong_fact');
    expect(sum.body.summary.wouldSend).toBe(1);
    const cleared = await admin(request(app).post('/api/admin/companion/hold').send({ on: false }));
    expect(cleared.body).toEqual({ hold: null });
    expect((await admin(request(app).post(`/api/admin/companion/runs/${liveRun.id}/review`).send({ verdict: 'great' }))).status).toBe(400);
  });
});
