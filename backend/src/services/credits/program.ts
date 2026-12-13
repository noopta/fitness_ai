// Program builds under credits: the FIRST build (no saved program yet) is
// always free; a rebuild costs CREDIT_PRICES.program_rebuild. Shared by
// POST /coach/program, POST /coach/onboarding/build and the agent's
// generate-program tool.

import { PrismaClient } from '@prisma/client';
import { checkCredits, type CreditCheck, type CreditUser } from './ledger.js';
import { creditsAvailableFor } from './config.js';

const prisma = new PrismaClient();

export async function programRebuildCheck(userId: string): Promise<{ check: CreditCheck; user: CreditUser | null }> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, tier: true, savedProgram: true } });
  if (!u || !creditsAvailableFor(u.id, u.email)) return { check: { kind: 'off' }, user: null };
  const user = { id: u.id, email: u.email, tier: u.tier };
  if (!u.savedProgram) return { check: { kind: 'off' }, user }; // first build: free
  return { check: await checkCredits(user, 'program_rebuild'), user };
}

/** The check lets a free account past the Pro-only rebuild gate. */
export const creditsPayForRebuild = (c: CreditCheck) => c.kind === 'charge' || c.kind === 'pro';
