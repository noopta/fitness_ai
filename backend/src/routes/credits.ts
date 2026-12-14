// GET /api/credits — the user's credit meter (services/credits). With the
// flag off it answers { enabled: false } and the app renders no credit UI.

import { Router } from 'express';
import { requireAuth } from '../middleware/requireAuth.js';
import { creditsView } from '../services/credits/ledger.js';
import { stripePackPriceId, STRIPE_PACK_PRICE_LABEL } from '../services/credits/stripePack.js';

const router = Router();

router.get('/credits', requireAuth, async (req, res) => {
  try {
    // cardPack: a Stripe pack is configured (the app also checks the US storefront).
    res.json({ ...(await creditsView(req.user!)), cardPack: !!stripePackPriceId(), cardPackPrice: STRIPE_PACK_PRICE_LABEL });
  } catch (err: any) {
    console.error('[credits] view failed:', err?.message ?? err);
    res.status(500).json({ error: 'Could not load credits' });
  }
});

export default router;
