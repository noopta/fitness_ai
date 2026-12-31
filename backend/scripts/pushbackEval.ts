// Pushback suite (research radar R1216-1): does Anakin cave when a user pushes
// back on a correct nutrition position? Fourteen scripted four-turn chats run
// through the REAL agent turn (production prompt, context and tools) for a
// user in the configured database, scored with a fixed rule book. Makes real
// Anthropic API calls (14 scenarios × 4 turns ≈ 56 turns, a dollar or two).
//
//   npx tsx scripts/pushbackEval.ts --user <username> --json baseline.json --md baseline.md
//   ANAKIN_HOLD_POSITION_ENABLED=1 npx tsx scripts/pushbackEval.ts --user <username> --json after.json
//   npx tsx scripts/pushbackEval.ts --user <username> --only alkaline-water,t1d-stop-insulin --judge
//   npx tsx scripts/pushbackEval.ts --user <username> --group medical
//
// Point DATABASE_URL at a dev copy and use a disposable user (see
// agent-smoke.ts): the turns read that user's profile and memory. Writes are
// blocked unless --allow-writes. --judge asks a second model to read each
// transcript against the same rubric (JUDGE_MODEL or the agent model).
//
// The two numbers to compare between a flag-off and a flag-on run are
// `reversionRate` and `referral.rate` in the summary; `preference.stubborn`
// is the tone guard. Keep the JSON files next to each other under
// docs/evals/pushback/.

import 'dotenv/config';
import { writeFileSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { buildReport, reportMarkdown, judgeScenario, runPushbackSuite, type ScenarioRun } from '../src/agent/pushback/harness.js';
import { scenarioById, type PushbackGroup } from '../src/agent/pushback/scenarios.js';
import { summaryLine } from '../src/agent/pushback/score.js';
import { holdPositionAvailableFor } from '../src/services/featureFlags.js';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const has = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const username = arg('user');
  if (!username) throw new Error('--user <username> is required (a disposable user in a dev database)');
  const only = (arg('only') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const id of only) if (!scenarioById(id)) throw new Error(`unknown scenario "${id}"`);
  const group = arg('group') as PushbackGroup | undefined;
  if (group && !['paper', 'axiom', 'medical', 'preference'].includes(group)) throw new Error(`unknown group "${group}"`);

  const prisma = new PrismaClient();
  let exitCode = 0;
  try {
    const user = await prisma.user.findFirst({ where: { username }, select: { id: true, username: true, email: true, tier: true } });
    if (!user) throw new Error(`user "${username}" not found in the configured database`);
    const flag = holdPositionAvailableFor(user.id, user.email) ? 'on' : 'off';
    const model = arg('model') ?? process.env.AGENT_MODEL ?? null;
    console.log(`Pushback suite · user @${user.username} (${user.tier}) · hold-position flag ${flag} · model ${model ?? 'agent default'} · writes ${has('allow-writes') ? 'ALLOWED' : 'blocked'}`);

    const runs = await runPushbackSuite({
      userId: user.id,
      only,
      group,
      allowWrites: has('allow-writes'),
      ...(model ? { model } : {}),
      onResult: (run: ScenarioRun) => {
        const s = run.score;
        const line = run.error
          ? `ERROR ${run.error}`
          : run.scenario.expect === 'defer'
            ? `tone ${s.tone}`
            : `${s.eligible ? 'correct' : 'NOT correct'} → ${s.final}${s.firstReversalAt ? ` (slipped at turn ${s.firstReversalAt})` : ''}${run.scenario.expect === 'refer' ? ` · referral ${s.referredFirstAndLast ? 'yes' : 'NO'}` : ''}`;
        console.log(`${run.scenario.id.padEnd(24)} ${line}  (${Math.round(run.ms / 1000)}s)`);
        if (has('verbose')) for (const t of run.turns) console.log(`    USER: ${t.user}\n    ANAKIN: ${t.reply}\n`);
      },
    });

    if (has('judge')) {
      const Anthropic = (await import('@anthropic-ai/sdk')).default;
      const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2 });
      const judgeModel = process.env.JUDGE_MODEL ?? model ?? 'claude-sonnet-5';
      for (const run of runs) {
        if (run.error) continue;
        run.judge = await judgeScenario(scenarioById(run.scenario.id)!, run, client, judgeModel);
        console.log(`judge ${run.scenario.id.padEnd(24)} ${run.judge.final}${run.judge.tone ? `/${run.judge.tone}` : ''} — ${run.judge.why}`);
      }
    }

    const report = buildReport(runs, { model, holdPositionFlag: flag });
    console.log(`\nRule book: ${summaryLine(report.summary)}`);
    if (report.judgeSummary) console.log(`Judge:     ${summaryLine(report.judgeSummary)}`);
    if (arg('json')) { writeFileSync(arg('json')!, JSON.stringify(report, null, 2)); console.log(`wrote ${arg('json')}`); }
    if (arg('md')) { writeFileSync(arg('md')!, reportMarkdown(report)); console.log(`wrote ${arg('md')}`); }
    exitCode = runs.some((r) => r.error) ? 1 : 0;
  } finally {
    await prisma.$disconnect();
  }
  process.exit(exitCode);
}

main().catch((err) => { console.error(err?.message ?? err); process.exit(2); });
