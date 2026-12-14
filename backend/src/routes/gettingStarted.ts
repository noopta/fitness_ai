// GET /getting-started — the Home checklist for a user's first weeks.
// Read-only and cheap: five counts on indexed userId columns.

import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { requireAuth } from '../middleware/requireAuth.js';
import { gettingStarted, choseFreestyle } from '../services/gettingStarted.js';

const router = Router();
const prisma = new PrismaClient();

router.get('/getting-started', requireAuth, async (req, res) => {
  try {
    const userId = req.user!.id;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { createdAt: true, savedProgram: true, coachProfile: true, expoPushToken: true },
    });
    if (!user) return res.status(404).json({ error: 'Not found' });
    const [meals, workouts, coachMessages] = await Promise.all([
      prisma.mealEntry.count({ where: { userId } }),
      prisma.workoutLog.count({ where: { userId } }),
      prisma.agentMessage.count({ where: { userId, role: 'user' } }),
    ]);
    res.json(gettingStarted({
      createdAt: user.createdAt,
      hasProgram: !!user.savedProgram,
      choseFreestyle: choseFreestyle(user.coachProfile),
      meals, workouts, coachMessages,
      hasPushToken: !!user.expoPushToken,
    }));
  } catch (e) {
    console.error('[getting-started]', e);
    res.status(500).json({ error: 'Could not load' });
  }
});

export default router;
