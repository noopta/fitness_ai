// Agentic Anakin endpoint (agentic-main branch, Phase 1).
//
// Feature-flagged behind AGENT_ENABLED. When the flag is off (default, and
// the case in production), every route here 404s as if it doesn't exist —
// so merging this to main is inert until the flag is deliberately turned on.
// This is the parallel-run pattern the repo already uses for
// USE_ENGINE_FOR_RATIO_ANALYSIS.

import { Router } from 'express';
import { startRun, finishRun, inRun, noteStep, turnStatus, isRunning } from '../agent/turnRun.js';
import { z } from 'zod';
import { requireAuth } from '../middleware/requireAuth.js';
import { checkAgentRateLimit } from '../middleware/checkAgentRateLimit.js';
import { track } from '../services/productEvents.js';
import { runAgentTurn, streamAgentTurn, type AgentStreamEvent } from '../agent/loop.js';
import { applyProposedWeek, getCurrentWeekSchedule } from './coach.js';
import { readMemory } from '../agent/memory.js';
import { readAthleteProfileSnapshot, updateAthleteProfileAfterTurn } from '../agent/athleteProfile.js';
import { knownFacts } from '../agent/profile/coachProfile.js';
import { loadTurn, loadRecentMessages, appendTurn, clearConversation } from '../agent/conversation.js';
import { cardRef, splitStored } from '../agent/cardNotes.js';
import { aiLimiter } from '../middleware/rateLimiter.js';
import { moderateText } from '../services/moderationService.js';
import { NEEDS_SUPPORT_ADDENDUM } from '../prompts/safety.js';
import { runAgentTask, AGENT_TASKS, type AgentTaskId } from '../agent/tasks.js';
import { applyProgramUpdate, applyExerciseSwap } from '../agent/applyTools.js';
import '../agent/toolkits/index.js';
import { AguiEncoder, sseFrame, messageFromRunInput } from '../agent/genui/agui.js';
import { recentCards, uiActionCard, reopenUiCard } from '../agent/cards/store.js';
import { creditGate } from '../middleware/creditGate.js';
import { chargeCoachTurn, softCapModelFor, type CreditCheck } from '../services/credits/ledger.js';
import { creditsAvailableFor } from '../services/credits/config.js';

const router = Router();

const AGENT_ENABLED = process.env.AGENT_ENABLED === 'true';

// Optional allowlist for staged rollout: when AGENT_USER_ALLOWLIST is set
// (comma-separated user IDs), ONLY those users get the agent even with the
// flag on — everyone else 404s and stays on the existing coach. This is how
// you dogfood in production for just your own account before going wider.
// Empty allowlist = available to all (once AGENT_ENABLED is on).
const AGENT_ALLOWLIST = (process.env.AGENT_USER_ALLOWLIST || '')
  .split(',').map((s) => s.trim()).filter(Boolean);

// Master flag guard — pre-auth, no user needed. 404s the whole surface when
// the agent is off (default + production until cutover).
router.use('/coach/agent', (req, res, next) => {
  if (!AGENT_ENABLED) return res.status(404).json({ error: 'Not found' });
  next();
});

// Per-user allowlist guard — runs AFTER requireAuth (needs req.user). Applied
// on each route below. 404s (not 403) so the surface stays invisible to
// non-allowlisted users rather than advertising a gated feature.
function requireAgentAccess(req: any, res: any, next: any) {
  if (AGENT_ALLOWLIST.length && !AGENT_ALLOWLIST.includes(req.user?.id)) {
    return res.status(404).json({ error: 'Not found' });
  }
  next();
}

// Coach chat is a Pro feature (direct-entry paywall, Oct 2026); the agent
// turn routes enforce it server-side too (audit HIGH-3). AGENT_PRO_ONLY=false
// reopens them to free accounts (still under the daily cap).
function requireAgentPro(req: any, res: any, next: any) {
  if (process.env.AGENT_PRO_ONLY === 'false') return next();
  const tier = req.user?.tier;
  if (tier === 'pro' || tier === 'enterprise') return next();
  // Credits (CREDITS_ENABLED / CREDITS_USERS): free accounts chat, metered by creditGate.
  if (req.user && creditsAvailableFor(req.user.id, req.user.email)) return next();
  return res.status(403).json({ error: 'Chat with Anakin is a Pro feature', upgrade: true, code: 'pro_required' });
}

/**
 * Moderate the user's message before a turn (audit INFO: agent turns were
 * never moderated). Coach messages fail open on an outage; a block answers
 * 400; self-harm signals add the needsSupport rule to the system prompt.
 */
async function moderateTurn(message: string, userId: string): Promise<{ blocked: string | null; addendum?: string }> {
  const verdict = await moderateText(message, 'coach_message', userId);
  if (!verdict.allowed) return { blocked: verdict.message ?? 'That message can\'t be sent.' };
  return { blocked: null, ...(verdict.needsSupport ? { addendum: NEEDS_SUPPORT_ADDENDUM } : {}) };
}

const turnSchema = z.object({
  // Room for a pasted training log (log_past_workouts reads it from the
  // message); matches the notes parser's MAX_NOTES_CHARS.
  message: z.string().min(1).max(40000),
  // History is server-managed by default (Phase 2). Pass resetConversation
  // to start a fresh thread (e.g. a "new chat" button).
  resetConversation: z.boolean().optional(),
  // Photos uploaded first (POST /coach/agent/photos); the model reads their descriptions, never the bytes.
  photoIds: z.array(z.string().min(1).max(64)).max(4).optional(),
});

/** The photo note for the model, and the ids to store on the message. */
async function photosForTurn(userId: string, ids: string[] | undefined): Promise<{ note: string; ids: string[] }> {
  if (!ids?.length) return { note: '', ids: [] };
  const { photosByIds, photoNote } = await import('../proactive/photos.js');
  const rows = await photosByIds(userId, ids);
  return { note: photoNote(rows), ids: rows.map((r) => r.id) };
}
function afterTurn(userId: string) {
  import('../proactive/threads.js').then((m) => m.extractThreadsLater(userId)).catch(() => {});
  import('../companion/clocked.js').then((m) => m.extractSuppliesLater(userId)).catch(() => {});
  updateAthleteProfileAfterTurn(userId);
}

// POST /api/coach/agent — one agent turn. Conversation history is loaded +
// persisted server-side so multi-turn continuity works without the client
// tracking it.
router.post('/coach/agent', requireAuth, requireAgentAccess, requireAgentPro, aiLimiter, creditGate('coach_chat', { manual: true }), checkAgentRateLimit, async (req, res) => {
  try {
    const sentAt = new Date().toISOString();
    const { message, resetConversation, photoIds } = turnSchema.parse(req.body);
    const userId = req.user!.id;
    // Overlap moderation RTT with photo lookup and (when not resetting) turn loading.
    const [mod, photos, preloadedTurn] = await Promise.all([
      moderateTurn(message, userId),
      photosForTurn(userId, photoIds),
      resetConversation ? Promise.resolve(null) : loadTurn(userId, message),
    ]);
    if (mod.blocked) return res.status(400).json({ error: mod.blocked, code: 'moderation_blocked' });

    // One turn at a time: a second send would run the same work twice.
    const run = startRun(userId, message);
    if (!run) return res.status(409).json({ error: 'Anakin is still working on your last message.', code: 'turn_running' });
    try {
    if (resetConversation) await clearConversation(userId);
    // `turn.message` leads with the note about the cards under the last reply.
    const turn = preloadedTurn ?? await loadTurn(userId, message);
    if (photos.note) turn.message = `${photos.note}\n\n${turn.message}`;

    // Same card contract as the stream: v2 clients get server cards here too
    // (this route is their fallback when SSE can't open).
    const cardContract = req.get('X-Card-Contract') === '2' ? 2 : 1;
    const model = res.locals.credits ? softCapModelFor(req.user!, res.locals.credits as CreditCheck) ?? undefined : undefined;
    const result = await inRun(run, () => runAgentTurn(userId, turn.message, { history: turn.history, cardContract, systemAddendum: mod.addendum, model }));

    // Log what the agent did this turn — invaluable for diagnosing
    // "agent said done but nothing changed" bug reports. The toolsUsed
    // array is what the mobile client cross-references with its
    // MUTATING_AGENT_TOOLS set to decide whether to invalidate caches.
    console.log(`[agent] user=${userId.slice(0,8)} turn=${result.iterations} tools=${JSON.stringify(result.toolsUsed)} hasProposal=${!!result.proposal}`);

    // Persist the text transcript for next turn's continuity.
    await appendTurn(userId, message, result.reply, (result.cards ?? []).map(cardRef), photos.ids, sentAt);
    // Charge on success only; program-intake turns are free (chargeCoachTurn).
    if (res.locals.credits) await chargeCoachTurn(req.user!, res.locals.credits as CreditCheck, result.toolsUsed ?? []);
    afterTurn(userId);

    res.json(result);
    } finally { finishRun(run); }
  } catch (err: any) {
    if (err?.name === 'ZodError') {
      return res.status(400).json({ error: 'Invalid request', details: err.errors });
    }
    console.error('[agent] turn failed:', err?.message ?? err);
    res.status(500).json({ error: err?.message ?? 'Agent error' });
  }
});

// GET /api/coach/agent/status — tells the client whether the agent is
// available for THIS user (flag on + allowlisted), so UI like the "Apply to
// my plan" button only shows when it'll actually work. Auth-only (no
// allowlist guard — it answers "are you allowed?").
router.get('/coach/agent/status', requireAuth, (req, res) => {
  const available = AGENT_ALLOWLIST.length === 0 || AGENT_ALLOWLIST.includes(req.user!.id);
  res.json({ available });
});

// GET /api/coach/agent/history — the agent's own conversation transcript,
// shaped like /coach/messages so the chat UI can render it interchangeably.
// Clients try this first and fall back to /coach/messages on 404 (user not on
// the agent), keeping history consistent with whichever coach answered.
router.get('/coach/agent/history', requireAuth, requireAgentAccess, async (req, res) => {
  try {
    // The store now keeps months of chat; the screen shows the recent part (?limit=, default 100, max 500).
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const stored = await loadRecentMessages(req.user!.id, limit);
    // The client gets the card ids and fetches the cards (GET /coach/agent/cards?ids=).
    const messages = stored.map((m) => {
      const { text: content, cards } = m.role === 'assistant' ? splitStored(m) : { text: m.text, cards: [] };
      const cardIds = cards.map((c) => c.id);
      return { role: m.role, content, ...(cardIds.length ? { cardIds } : {}), ...(m.origin ? { origin: m.origin } : {}), ...(m.at ? { at: m.at } : {}), ...(m.receipts?.length ? { receipts: m.receipts } : {}), ...(m.photos?.length ? { photos: m.photos } : {}), ...(m.video ? { video: m.video } : {}) };
    });
    res.json({ messages, hasThread: messages.length > 0, source: 'agent' });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Failed to load history' });
  }
});

// GET /api/coach/agent/memory — inspect what the agent remembers (debug + an
// eventual "what Anakin knows about you" UI surface).
router.get('/coach/agent/memory', requireAuth, requireAgentAccess, async (req, res) => {
  try {
    // notes: what the agent saved from chat. profile: what the intake told us —
    // so the page isn't empty for a user who answered onboarding but hasn't
    // said anything the agent chose to remember yet.
    const [notes, profile, athleteProfile] = await Promise.all([
      readMemory(req.user!.id),
      knownFacts(req.user!.id).catch(() => []),
      readAthleteProfileSnapshot(req.user!.id).catch(() => null),
    ]);
    res.json({ notes, profile, ...(athleteProfile ? { athleteProfile } : {}) });
  } catch (err: any) {
    res.status(500).json({ error: err?.message ?? 'Failed to read memory' });
  }
});

// POST /api/coach/agent/stream — Server-Sent Events. Mirrors the existing
// /coach/chat/stream UX (token stream) so the web client doesn't sit on a
// 5-20s blank wait. Emits: status (thinking/tool), delta (text tokens), done.
router.post('/coach/agent/stream', requireAuth, requireAgentAccess, requireAgentPro, aiLimiter, creditGate('coach_chat', { manual: true }), checkAgentRateLimit, async (req, res) => {
  let parsed;
  try {
    parsed = turnSchema.parse(req.body);
  } catch (err: any) {
    return res.status(400).json({ error: 'Invalid request', details: err?.errors });
  }
  // X-UI-Protocol: ag-ui → AG-UI 1.0 events with cards as A2UI surfaces (agent/genui/agui.ts).
  // Old builds send nothing and keep the frames below.
  await streamTurn(req, res, parsed, req.get('X-UI-Protocol') === 'ag-ui' ? 'ag-ui' : 'legacy');
});

// POST /api/coach/agent/ag-ui — a plain AG-UI endpoint: takes RunAgentInput
// (what @ag-ui/client's HttpAgent and CopilotKit send), streams AG-UI events.
// A tap on a surface arrives as forwardedProps.a2uiAction.userAction and goes
// through the same server-side check as /cards/:id/ui-action.
const runInputSchema = z.object({
  threadId: z.string().max(200).optional(),
  runId: z.string().max(200).optional(),
  messages: z.array(z.object({ role: z.string().max(20).optional(), content: z.unknown() }).passthrough()).max(200).default([]),
  forwardedProps: z.object({
    a2uiAction: z.object({ userAction: z.object({ name: z.string().max(64), surfaceId: z.string().max(64), sourceComponentId: z.string().max(64), context: z.record(z.string().max(64), z.unknown()).optional() }).passthrough() }).optional(),
    resetConversation: z.boolean().optional(),
  }).passthrough().optional(),
}).passthrough();

router.post('/coach/agent/ag-ui', requireAuth, requireAgentAccess, requireAgentPro, aiLimiter, creditGate('coach_chat', { manual: true }), checkAgentRateLimit, async (req, res) => {
  let input;
  try { input = runInputSchema.parse(req.body); } catch (err: any) { return res.status(400).json({ error: 'Invalid RunAgentInput', details: err?.errors }); }
  let message = messageFromRunInput(input as any);
  const tap = input.forwardedProps?.a2uiAction?.userAction;
  let reopen: (() => Promise<void>) | undefined;
  if (tap) {
    // A tap is used up once it's answered, so never consume one while another turn is running.
    if (isRunning(req.user!.id)) return res.status(409).json({ error: 'Anakin is still working on your last message.', code: 'turn_running' });
    try {
      const card = (await recentCards(req.user!.id, 60)).find((c) => c.surface?.surfaceId === tap.surfaceId);
      if (!card) return res.status(404).json({ error: 'That card is no longer available.' });
      // Primitives and lists of primitives (Chips, ChoiceCard, ChoicePicker); uiActionCard bounds and serialises them.
      const prim = (v: unknown) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
      const context = Object.fromEntries(Object.entries(tap.context ?? {}).filter(([, v]) => prim(v) || (Array.isArray(v) && v.length <= 50 && v.every(prim)))) as Record<string, unknown>;
      message = (await uiActionCard(req.user!.id, card.id, { name: tap.name, sourceComponentId: tap.sourceComponentId, context })).sendAsMessage;
      const label = message;
      reopen = async () => { await reopenUiCard(req.user!.id, card.id, label).catch(() => false); };
    } catch (e: any) { return res.status(e?.status ?? 400).json({ error: e?.message ?? 'Could not send that' }); }
  }
  if (!message.trim()) return res.status(400).json({ error: 'No user message in RunAgentInput' });
  await streamTurn(req, res, { message: message.slice(0, 40000), resetConversation: input.forwardedProps?.resetConversation }, 'ag-ui', { threadId: input.threadId, runId: input.runId }, reopen);
});

async function streamTurn(req: any, res: any, parsed: z.infer<typeof turnSchema>, protocol: 'legacy' | 'ag-ui', ids: { threadId?: string; runId?: string } = {}, onRefused?: () => Promise<void>) {
  const sentAt = new Date().toISOString();
  const userId = req.user!.id;
  // Overlap OpenAI moderation RTT with photo fetch & bounded turn-history load.
  const [mod, photos, preloadedTurn] = await Promise.all([
    moderateTurn(parsed.message, userId),
    photosForTurn(userId, parsed.photoIds),
    parsed.resetConversation ? Promise.resolve(null) : loadTurn(userId, parsed.message),
  ]);
  // A turn that never starts gives a consumed tap back (onRefused reopens its card).
  if (mod.blocked) { await onRefused?.(); return res.status(400).json({ error: mod.blocked, code: 'moderation_blocked' }); }
  const agui = protocol === 'ag-ui' ? new AguiEncoder(ids.threadId || `axiom-${userId}`, ids.runId || undefined) : null;
  // One turn at a time; the app waits on the running one instead (GET /coach/agent/turn-status).
  const run = startRun(userId, parsed.message, (step) => send({ type: 'receipt', id: step.id, verb: step.verb as any, text: step.text, final: !/ing$/.test(step.verb) } as any));
  if (!run) { await onRefused?.(); return res.status(409).json({ error: 'Anakin is still working on your last message.', code: 'turn_running' }); }

  // SSE headers. Flush immediately so the client connection opens.
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // disable nginx proxy buffering
  res.flushHeaders?.();
  const write = (chunk: string) => { if (!res.writableEnded) res.write(chunk); };
  if (agui) agui.start().forEach((e) => write(sseFrame(e)));

  function send(e: AgentStreamEvent) {
    // The turn's steps are kept for an app that comes back to it later.
    if ((e as any).type === 'receipt') noteStep(run!, { id: (e as any).id, verb: (e as any).verb, text: (e as any).text });
    if (agui) agui.map(e).forEach((ev) => write(sseFrame(ev)));
    else write(`data: ${JSON.stringify(e)}\n\n`);
  }
  // A comment every 12 s keeps a quiet stream (a 30–45 s program write) from looking dead to proxies and phones.
  const beat = setInterval(() => write(': working\n\n'), 12_000);

  try {
    if (parsed.resetConversation) await clearConversation(userId);
    const turn = preloadedTurn ?? await loadTurn(userId, parsed.message);
    if (photos.note) turn.message = `${photos.note}\n\n${turn.message}`;
    // Contract 2 = agent-first cards (server ids, several per reply). Old
    // builds don't send the header and keep the single legacy card. AG-UI
    // clients render cards as surfaces, so they always get contract 2.
    const cardContract = agui || req.get('X-Card-Contract') === '2' ? 2 : 1;
    const t0 = Date.now();
    const credits = res.locals.credits as CreditCheck | undefined;
    const model = credits ? softCapModelFor(req.user!, credits) ?? undefined : undefined;
    const result = await inRun(run, () => streamAgentTurn(userId, turn.message, send, { history: turn.history, cardContract, systemAddendum: mod.addendum, model }));
    await appendTurn(userId, parsed.message, result.reply, (result.cards ?? []).map(cardRef), photos.ids, sentAt);
    // Charge on success only: the reply was produced and saved. Program-intake turns are free.
    if (credits) await chargeCoachTurn(req.user!, credits, (result as any).toolsUsed ?? []);
    afterTurn(userId);
    const u = result.usage;
    console.log(`[agent] stream user=${userId.slice(0, 8)} ms=${Date.now() - t0}${result.ttftMs != null ? ` ttft=${result.ttftMs}ms` : ''} protocol=${protocol} tools=${JSON.stringify((result as any).toolsUsed ?? [])}${u ? ` in=${u.inputTokens} out=${u.outputTokens} cache_read=${u.cacheReadTokens} cache_create=${u.cacheCreationTokens}` : ''}`);
    track(userId, 'agent_turn', {
      ms: Date.now() - t0,
      ...(result.ttftMs != null ? { ttft_ms: result.ttftMs } : {}),
      ...(u ? { input_tokens: u.inputTokens, output_tokens: u.outputTokens, cache_read_tokens: u.cacheReadTokens, cache_creation_tokens: u.cacheCreationTokens } : {}),
      tools: (result as any).toolsUsed ?? [],
      tool_count: ((result as any).toolsUsed ?? []).length,
      card_count: (result.cards ?? []).length,
      stream: true,
      protocol,
    });
  } catch (err: any) {
    console.error('[agent] stream failed:', err?.message ?? err);
    track(userId, 'agent_turn_failed', { stream: true, protocol });
    send({ type: 'error', error: err?.message ?? 'Agent error' });
  } finally {
    clearInterval(beat);
    finishRun(run);
    if (agui) { agui.finish().forEach((e) => write(sseFrame(e))); if (!res.writableEnded) res.end(); }
    else if (!res.writableEnded) { res.write('event: end\ndata: {}\n\n'); res.end(); }
  }
}

// GET /api/coach/agent/turn-status — is Anakin still working on the last
// message? The app shows the steps so far and fetches the reply when done,
// so leaving the screen (or a dropped connection) never loses an answer.
router.get('/coach/agent/turn-status', requireAuth, requireAgentAccess, (req, res) => {
  res.json(turnStatus(req.user!.id));
});

const taskSchema = z.object({ input: z.string().max(4000).optional() });

// POST /api/coach/agent/task/:taskId — run a purpose-built agent task
// (program_adjustment, life_happened, plateau, meal_suggestions, daily_tips,
// weekly_review, injury_intake, research_apply). Each is the same agent loop
// with a task-specific framing. `input` required for tasks that need it.
// Credits: a task is a coach turn (2), charged when it answers 2xx.
router.post('/coach/agent/task/:taskId', requireAuth, requireAgentAccess, aiLimiter, creditGate('coach_chat'), checkAgentRateLimit, async (req, res) => {
  try {
    const taskId = req.params.taskId as AgentTaskId;
    if (!(taskId in AGENT_TASKS)) {
      return res.status(400).json({ error: `Unknown task. One of: ${Object.keys(AGENT_TASKS).join(', ')}` });
    }
    const { input } = taskSchema.parse(req.body ?? {});
    if (input) {
      const mod = await moderateTurn(input, req.user!.id);
      if (mod.blocked) return res.status(400).json({ error: mod.blocked, code: 'moderation_blocked' });
    }
    const result = await runAgentTask(req.user!.id, taskId, input);
    res.json(result);
  } catch (err: any) {
    if (err?.name === 'ZodError') {
      return res.status(400).json({ error: 'Invalid request', details: err.errors });
    }
    console.error('[agent] task failed:', err?.message ?? err);
    res.status(500).json({ error: err?.message ?? 'Agent task error' });
  }
});

const confirmProposalSchema = z.object({
  // program_update path (existing): pass the proposed full program object.
  updatedProgram: z.unknown().optional(),
  // workout_swap path (new): pass the proposed week (array of day objects
  // with date + session) + optional reason. Mutually exclusive with
  // updatedProgram — the kind is inferred from which field is present.
  proposedWeek: z.array(z.any()).optional(),
  reason: z.string().max(300).optional(),
  // plan_patch path (Flow A): the proposed swap. from.name is the exact resolved
  // stored name; applied via the scoped applyExerciseSwap.
  planPatch: z.object({
    from: z.object({ name: z.string() }).passthrough(),
    to: z.object({ name: z.string() }).passthrough(),
    day: z.string().nullable().optional(),
    scope: z.enum(['day', 'program']).optional(),
  }).optional(),
});

// POST /api/coach/agent/confirm-proposal — second half of the
// propose-then-apply "Apply to my plan" flow. The client previously got a
// proposal back from /coach/agent/task/apply_suggestion (via the
// propose_program_update tool), showed it as a diff, and the user tapped
// Confirm. This endpoint persists that exact proposal — no LLM call, just
// the same goal-preserving validation + write path the agent would have
// used directly. Cheap, deterministic, and bounded by the user's tap.
router.post('/coach/agent/confirm-proposal', requireAuth, requireAgentAccess, async (req, res) => {
  try {
    const parsed = confirmProposalSchema.parse(req.body);

    // plan_patch path (Flow A) — apply the scoped exercise swap and return the
    // inverse so the client can Undo (swap back). Reuses applyExerciseSwap, which
    // resolves the exact stored name and scopes to the day (or whole program).
    if (parsed.planPatch) {
      const pp = parsed.planPatch;
      const scope = pp.scope === 'program' ? 'program' : 'day';
      const result: any = await applyExerciseSwap(
        req.user!.id, pp.from.name, pp.to.name, parsed.reason ?? undefined,
        { scope, day: pp.day ?? undefined },
      );
      if (!result?.applied) {
        return res.status(409).json({ error: result?.reason ?? 'Could not apply the swap', candidates: result?.candidates ?? [] });
      }
      const inverse = { planPatch: { from: { name: pp.to.name }, to: { name: pp.from.name }, day: pp.day ?? null, scope } };
      return res.json({ success: true, kind: 'plan_patch', ...result, inverse });
    }

    // workout_swap path — proposedWeek is present. Capture the current week
    // BEFORE applying so the client can Undo (restore the prior schedule).
    if (parsed.proposedWeek && Array.isArray(parsed.proposedWeek)) {
      const prior = await getCurrentWeekSchedule(req.user!.id);
      const priorWeek = (prior?.weekDays ?? []).map((d: any) => ({ date: d.date, session: d.session ?? null }));
      const result = await applyProposedWeek(req.user!.id, parsed.proposedWeek as any, parsed.reason ?? null);
      return res.json({ success: true, kind: 'workout_swap', ...result, inverse: { proposedWeek: priorWeek } });
    }

    // program_update path — updatedProgram is present (existing behavior).
    if (parsed.updatedProgram && typeof parsed.updatedProgram === 'object') {
      // The user's tap: a rebuild marker may activate its server-side record.
      const result = await applyProgramUpdate(req.user!.id, parsed.updatedProgram, { allowRebuild: true });
      return res.json({ ...result, kind: 'program_update' });
    }

    return res.status(400).json({ error: 'Pass either updatedProgram (program_update) or proposedWeek (workout_swap).' });
  } catch (err: any) {
    if (err?.name === 'ZodError') {
      return res.status(400).json({ error: 'Invalid request', details: err.errors });
    }
    console.error('[agent] confirm-proposal failed:', err?.message ?? err);
    res.status(400).json({ error: err?.message ?? 'Could not apply proposal' });
  }
});

// POST /api/coach/agent/proactive/:trigger was removed (Oct 2026 audit
// HIGH-2): a debug-only route no client called, with no spend limiter, that
// ran a full agent turn per request. Proactive evaluation runs only from the
// sweep, behind AGENT_PROACTIVE_ENABLED.

export default router;
