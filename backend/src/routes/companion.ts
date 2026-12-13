// Companion engine routes: what the phone reports (place crossings, calendar
// windows), the user's saved places, supplies and consent switches, and the
// admin view of shadow runs.
//
// Everything a user can reach is scoped to req.user.id. Coordinates are only
// ever accepted for a place the user is saving; signals carry a place id.

import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';
import { rateLimit } from '../middleware/rateLimiter.js';
import { engineModeFor } from '../companion/flags.js';
import { CONSENT_CATEGORIES, readCompanionConsent, setCompanionConsent } from '../companion/consent.js';
import { acceptCalendarSync, acceptPlaceSignal, CALENDAR_LABELS, MAX_PLACES, MAX_WINDOWS, PLACE_LABELS } from '../companion/signals.js';
import { applySupplyAnswer, SUPPLY_ANSWERS } from '../companion/clocked.js';
import { cancelJobs } from '../companion/jobs.js';

const router = Router();

// Keyed per signed-in user (the limiter's default). A phone sends a handful of crossings a day; 30 a minute is a bug or abuse.
const signalLimiter = rateLimit({ windowMs: 60_000, max: 30 });
const adminLimiter = rateLimit({ windowMs: 60_000, max: 60 });
// Settings screens: a person changes a place or a switch a few times, not hundreds.
const settingsLimiter = rateLimit({ windowMs: 60_000, max: 60 });

function fail(res: any, e: any, what: string) {
  console.error(`[companion] ${what}:`, e?.message ?? e);
  res.status(500).json({ error: `Couldn’t ${what}.` });
}

/** The engine is not on for this account: the routes do not exist for it. */
async function access(req: any, res: any, next: any) {
  try {
    const u = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, email: true, prefsJson: true } });
    if (!u || engineModeFor(u) === 'off') return res.status(404).json({ error: 'Not found' });
    next();
  } catch (e) { fail(res, e, 'check access'); }
}

const placeOut = (p: any) => ({ id: p.id, label: p.label, name: p.name, lat: p.lat, lng: p.lng, radiusM: p.radiusM, geofenceEnabled: p.geofenceEnabled });

// ── State, consent ───────────────────────────────────────────────────────────

router.get('/companion/state', requireAuth, settingsLimiter, access, async (req, res) => {
  try {
    const userId = req.user!.id;
    const [consent, places, supplies] = await Promise.all([
      readCompanionConsent(userId),
      prisma.userPlace.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } }),
      prisma.userConsumable.findMany({ where: { userId, status: 'active' }, orderBy: { createdAt: 'asc' } }),
    ]);
    res.json({ consent, places: places.map(placeOut), supplies: supplies.map((s) => ({ id: s.id, name: s.name, estimatedRunoutAt: s.estimatedRunoutAt?.toISOString() ?? null, confidence: s.confidence })) });
  } catch (e) { fail(res, e, 'load your settings'); }
});

const consentBody = z.object({ category: z.enum(CONSENT_CATEGORIES), granted: z.boolean() });
router.put('/companion/consent', requireAuth, settingsLimiter, access, async (req, res) => {
  const b = consentBody.safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const r = await setCompanionConsent(req.user!.id, b.data.category, b.data.granted);
    res.json({ consent: r.consent, purged: r.purged ? true : false });
  } catch (e) { fail(res, e, 'save that setting'); }
});

// ── Saved places ─────────────────────────────────────────────────────────────

const placeBody = z.object({
  label: z.enum(PLACE_LABELS), name: z.string().trim().max(60).optional().nullable(),
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  radiusM: z.number().int().min(100).max(1000).optional(), geofenceEnabled: z.boolean().optional(),
});

router.post('/companion/places', requireAuth, settingsLimiter, access, async (req, res) => {
  const b = placeBody.safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const userId = req.user!.id;
    if ((await prisma.userPlace.count({ where: { userId } })) >= MAX_PLACES) return res.status(400).json({ error: `You can save up to ${MAX_PLACES} places.` });
    // Watching a place needs the location switch; saving it does not.
    const geofenceEnabled = !!b.data.geofenceEnabled && (await readCompanionConsent(userId)).location_geofence;
    const p = await prisma.userPlace.create({ data: { userId, label: b.data.label, name: b.data.name?.replace(/[\u0000-\u001f<>{}]/g, ' ').trim() || null, lat: b.data.lat, lng: b.data.lng, radiusM: b.data.radiusM ?? 150, geofenceEnabled } });
    res.status(201).json({ place: placeOut(p) });
  } catch (e) { fail(res, e, 'save that place'); }
});

router.patch('/companion/places/:id', requireAuth, settingsLimiter, access, async (req, res) => {
  const b = placeBody.partial().safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const userId = req.user!.id;
    const p = await prisma.userPlace.findFirst({ where: { id: req.params.id, userId } });
    if (!p) return res.status(404).json({ error: 'Not found' });
    const data: any = {};
    if (b.data.label) data.label = b.data.label;
    if (b.data.name !== undefined) data.name = b.data.name?.replace(/[\u0000-\u001f<>{}]/g, ' ').trim() || null;
    if (b.data.lat !== undefined && b.data.lng !== undefined) { data.lat = b.data.lat; data.lng = b.data.lng; data.lastTransition = null; data.lastTransitionAt = null; }
    if (b.data.radiusM !== undefined) data.radiusM = b.data.radiusM;
    if (b.data.geofenceEnabled !== undefined) data.geofenceEnabled = b.data.geofenceEnabled && (await readCompanionConsent(userId)).location_geofence;
    res.json({ place: placeOut(await prisma.userPlace.update({ where: { id: p.id }, data })) });
  } catch (e) { fail(res, e, 'update that place'); }
});

router.delete('/companion/places/:id', requireAuth, settingsLimiter, access, async (req, res) => {
  try {
    const r = await prisma.userPlace.deleteMany({ where: { id: req.params.id, userId: req.user!.id } });
    if (!r.count) return res.status(404).json({ error: 'Not found' });
    res.json({ ok: true });
  } catch (e) { fail(res, e, 'remove that place'); }
});

// ── Signals from the phone ───────────────────────────────────────────────────

const placeSignal = z.object({ placeId: z.string().min(1).max(64), transition: z.enum(['entered', 'exited']), occurredAt: z.string().datetime({ offset: true }), eventId: z.string().max(80).optional().nullable() });
router.post('/signals/place', requireAuth, signalLimiter, access, async (req, res) => {
  const b = placeSignal.safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const r = await acceptPlaceSignal(req.user!.id, b.data);
    // The phone has nothing to do with a refusal: answer the same way either way, and say why only as a code.
    res.status(202).json(r.accepted ? { accepted: true } : { accepted: false, reason: r.reason });
  } catch (e) { fail(res, e, 'record that'); }
});

const calendarBody = z.object({ windows: z.array(z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }), status: z.enum(['busy', 'free']), label: z.enum(CALENDAR_LABELS).optional().nullable() })).max(MAX_WINDOWS * 2) });
router.post('/signals/calendar-sync', requireAuth, signalLimiter, access, async (req, res) => {
  const b = calendarBody.safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const r = await acceptCalendarSync(req.user!.id, b.data.windows);
    res.status(202).json(r);
  } catch (e) { fail(res, e, 'sync your calendar'); }
});

// ── Supplies ─────────────────────────────────────────────────────────────────

router.post('/companion/supplies/:id/answer', requireAuth, settingsLimiter, access, async (req, res) => {
  const b = z.object({ answer: z.enum(SUPPLY_ANSWERS as [string, ...string[]]) }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const r = await applySupplyAnswer(req.user!.id, req.params.id, b.data.answer as any);
    if (!r) return res.status(404).json({ error: 'Not found' });
    res.json({ estimatedRunoutAt: r.estimatedRunoutAt?.toISOString() ?? null });
  } catch (e) { fail(res, e, 'save that'); }
});

router.delete('/companion/supplies/:id', requireAuth, settingsLimiter, access, async (req, res) => {
  try {
    const r = await prisma.userConsumable.deleteMany({ where: { id: req.params.id, userId: req.user!.id } });
    if (!r.count) return res.status(404).json({ error: 'Not found' });
    await cancelJobs({ dedupeKey: `clocked:consumable:${req.params.id}` });
    res.json({ ok: true });
  } catch (e) { fail(res, e, 'remove that'); }
});

// ── Admin: shadow runs ───────────────────────────────────────────────────────

router.get('/admin/companion/summary', requireAuth, requireAdmin, adminLimiter, async (req, res) => {
  try {
    const days = Math.min(60, Math.max(1, Number(req.query.days) || 14));
    const { shadowSummary } = await import('../companion/shadow.js');
    const { engineHold } = await import('../companion/engine.js');
    res.json({ days, hold: await engineHold(), summary: await shadowSummary(new Date(Date.now() - days * 86_400_000)) });
  } catch (e) { fail(res, e, 'load the summary'); }
});

router.get('/admin/companion/runs', requireAuth, requireAdmin, adminLimiter, async (req, res) => {
  try {
    const gate = typeof req.query.gate === 'string' ? req.query.gate.slice(0, 40) : undefined;
    const take = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const rows = await prisma.proactiveShadowRun.findMany({
      where: gate ? { gateDecision: gate } : { decision: { not: 'prefiltered' } }, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, userId: true, mode: true, createdAt: true, triggerJson: true, decision: true, gateDecision: true, gateReason: true, renderedText: true, pushText: true, modelOutputJson: true, costMicroUsd: true, latencyMs: true, reviewVerdict: true, reviewNote: true },
    });
    res.json({ runs: rows });
  } catch (e) { fail(res, e, 'load the runs'); }
});

const reviewBody = z.object({ verdict: z.enum(['good', 'bad', 'too_early', 'wrong_fact', 'leak']), note: z.string().max(500).optional() });
router.post('/admin/companion/runs/:id/review', requireAuth, requireAdmin, adminLimiter, async (req, res) => {
  const b = reviewBody.safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const run = await prisma.proactiveShadowRun.findUnique({ where: { id: req.params.id }, select: { id: true, mode: true, gateDecision: true } });
    if (!run) return res.status(404).json({ error: 'Not found' });
    await prisma.proactiveShadowRun.update({ where: { id: run.id }, data: { reviewVerdict: b.data.verdict, reviewNote: b.data.note ?? null } });
    // A wrong fact or a privacy leak in a message that was really sent stops live delivery for everyone until it is understood.
    let hold = false;
    if ((b.data.verdict === 'wrong_fact' || b.data.verdict === 'leak') && run.mode === 'live' && run.gateDecision === 'sent') {
      const { setEngineHold } = await import('../companion/engine.js');
      await setEngineHold(`review: ${b.data.verdict} on run ${run.id}`);
      hold = true;
    }
    res.json({ ok: true, hold });
  } catch (e) { fail(res, e, 'save the review'); }
});

router.post('/admin/companion/hold', requireAuth, requireAdmin, adminLimiter, async (req, res) => {
  const b = z.object({ on: z.boolean(), reason: z.string().max(200).optional() }).safeParse(req.body);
  if (!b.success) return res.status(400).json({ error: 'Invalid request' });
  try {
    const { setEngineHold, clearEngineHold, engineHold } = await import('../companion/engine.js');
    if (b.data.on) await setEngineHold(b.data.reason || 'set by an admin'); else await clearEngineHold();
    res.json({ hold: await engineHold() });
  } catch (e) { fail(res, e, 'change the hold'); }
});

export default router;
