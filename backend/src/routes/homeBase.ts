// The user's city and gym (services/homeBase.ts).
//   GET    /me/home-base → { homeBase: {...} | null }
//   PUT    /me/home-base { city?, gymName?, gymArea?, gymHours? } → replaces it
//   DELETE /me/home-base → clears it

import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { requireAuth } from '../middleware/requireAuth.js';
import { homeBaseOf, homeBaseSchema, saveHomeBase } from '../services/homeBase.js';

const router = Router();
const prisma = new PrismaClient();

router.get('/me/home-base', requireAuth, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { coachProfile: true } });
    res.json({ homeBase: homeBaseOf(user?.coachProfile) });
  } catch (err: any) {
    console.error('[home-base] read failed:', err?.message ?? err);
    res.status(500).json({ error: 'Couldn\'t load your location and gym.' });
  }
});

router.put('/me/home-base', requireAuth, async (req, res) => {
  const parsed = homeBaseSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Keep each answer short: up to 80 characters, or 120 for hours.' });
  try {
    res.json({ homeBase: await saveHomeBase(req.user!.id, parsed.data) });
  } catch (err: any) {
    console.error('[home-base] save failed:', err?.message ?? err);
    res.status(500).json({ error: 'Couldn\'t save that. Try again.' });
  }
});

router.delete('/me/home-base', requireAuth, async (req, res) => {
  try {
    await saveHomeBase(req.user!.id, null);
    res.json({ homeBase: null });
  } catch (err: any) {
    console.error('[home-base] delete failed:', err?.message ?? err);
    res.status(500).json({ error: 'Couldn\'t remove that. Try again.' });
  }
});

export default router;
