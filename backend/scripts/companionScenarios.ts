// Run the companion engine's synthetic scenarios against the real model.
//
//   npm run proactive:scenarios                      dev set
//   npm run proactive:scenarios -- --set heldout     the held-out set (do not tune against it)
//   npm run proactive:scenarios -- --only dev-poor-sleep-heavy-day --no-judge
//   npm run proactive:scenarios -- --out report.md --json report.json
//
// Needs ANTHROPIC_API_KEY. Reads no database and sends nothing: tools answer
// from each scenario's fixtures. Exits 1 when a hard check fails. Meant for
// GitHub Actions; it makes a few dozen model calls.

import { writeFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { SCENARIO_SETS } from '../src/companion/scenarios/sets.js';
import { judgeScenario, runScenario, scenariosMarkdown, summariseScenarios, type ScenarioResult } from '../src/companion/scenarios/harness.js';
import { engineConfig } from '../src/companion/flags.js';
import { PROMPT_VERSION } from '../src/companion/runner.js';
import { TRUSTED_READS } from '../src/companion/tools.js';
import type { AgentTool } from '../src/agent/types.js';

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const has = (name: string) => process.argv.includes(`--${name}`);

/** Stand-ins for the registry reads, so the run needs no database. Fixtures answer them. */
function fixtureRegistry(): AgentTool[] {
  return TRUSTED_READS.map((name) => ({ name, kind: 'read' as const, description: `Read the user's own data: ${name.replace(/^read_/, '').replace(/_/g, ' ')}.`, input_schema: { type: 'object' as const, properties: {} }, execute: async () => ({}) }));
}

async function main() {
  const setName = (arg('set') ?? 'dev') as keyof typeof SCENARIO_SETS;
  const set = SCENARIO_SETS[setName];
  if (!set) throw new Error(`unknown set "${setName}" (dev | heldout)`);
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const only = arg('only');
  const scenarios = only ? set.filter((s) => s.id === only) : set;
  if (!scenarios.length) throw new Error('no scenarios matched');
  const cfg = engineConfig();
  const model = arg('model') ?? cfg.model;
  const judgeModel = arg('judge-model') ?? model;
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 2 });
  const registry = fixtureRegistry();

  console.log(`Companion scenarios · set=${setName} · ${scenarios.length} scenarios · model=${model} · prompt=${PROMPT_VERSION}`);
  const results: ScenarioResult[] = [];
  for (const s of scenarios) {
    const r = await runScenario(s, { client, registry, config: { model } });
    if (!has('no-judge') && s.expect.outcome === 'speak') r.judge = await judgeScenario(s, r, client, judgeModel);
    results.push(r);
    console.log(`${r.pass ? 'pass' : 'FAIL'}  ${s.id}  expected=${r.expect} outcome=${r.outcome}${r.reason ? ` (${r.reason.slice(0, 80)})` : ''}${r.text ? `\n      → ${r.text}` : ''}${r.pushText ? `\n      push: ${r.pushText}` : ''}`);
  }
  const report = summariseScenarios(setName, results);
  const md = scenariosMarkdown(report, results);
  if (arg('out')) writeFileSync(arg('out')!, md);
  if (arg('json')) writeFileSync(arg('json')!, JSON.stringify({ model, promptVersion: PROMPT_VERSION, report, results }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) writeFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`, { flag: 'a' });
  console.log(`\n${report.total} scenarios · hard failures ${report.hardFailures} · sent ${report.sent} · silent ${report.silent} · rejected ${report.rejected} · stopped before the model ${report.prefiltered} · errors ${report.errors} · cost $${report.costUsd}`);
  if (report.speakExpected) console.log(`Where speaking was right: ${report.speakSent} of ${report.speakExpected} sent${report.meanJudge != null ? `, mean rubric ${report.meanJudge} of 5` : ''} (soft)`);
  process.exit(report.hardFailures ? 1 : 0);
}

main().catch((err) => { console.error(err?.message ?? err); process.exit(2); });
