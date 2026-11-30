#!/usr/bin/env node
// Ratchet gate on npm advisories. Fails CI when:
//   - a high or critical advisory appears that security/advisory-baseline.json
//     doesn't list for that app (new risk entered the tree), or
//   - a baselined advisory is past its review_by date (deferred is not resolved).
// Baselined advisories that are gone are reported so the baseline can shrink.
// A scanner match is a candidate, not a confirmed exploit: triage goes through
// /compound-security:cs-dependencies → cs-patch (docs/SECURITY_WORKFLOW.md).
//
//   node scripts/security/advisory-gate.mjs <report-dir> [--baseline security/advisory-baseline.json] [--today YYYY-MM-DD] [--write-baseline owner reviewBy]
import { readFileSync, existsSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const GATED = new Set(['high', 'critical']);

/** Advisories in one npm audit (v2) payload: [{ id, package, severity, title, url }]. */
export function advisoriesOf(audit) {
  const out = new Map();
  for (const [name, v] of Object.entries(audit?.vulnerabilities ?? {})) {
    for (const via of v.via ?? []) {
      if (typeof via !== 'object' || !via) continue; // a string = transitive through another entry
      const ghsa = String(via.url ?? '').match(/GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}/i)?.[0];
      const id = ghsa ?? `npm-${via.source}`;
      const key = `${id}:${via.name ?? name}`;
      if (!out.has(key)) out.set(key, { id, package: via.name ?? name, severity: via.severity ?? v.severity, title: String(via.title ?? '').slice(0, 140), url: via.url ?? null });
    }
  }
  return [...out.values()];
}

export function gate(found, baseline, today) {
  const known = new Map(baseline.map((b) => [`${b.app}|${b.id}|${b.package}`, b]));
  const fresh = [], expired = [], gone = [];
  const seen = new Set();
  for (const a of found) {
    if (!GATED.has(a.severity)) continue;
    const k = `${a.app}|${a.id}|${a.package}`;
    seen.add(k);
    const b = known.get(k);
    if (!b) fresh.push(a);
    else if (!b.review_by || b.review_by < today) expired.push({ ...a, ...b });
  }
  for (const [k, b] of known) if (!seen.has(k)) gone.push(b);
  return { fresh, expired, gone };
}

function main() {
  const args = process.argv.slice(2);
  const dir = args[0];
  const opt = (f, d) => { const i = args.indexOf(f); return i > 0 ? args[i + 1] : d; };
  const baselinePath = opt('--baseline', 'security/advisory-baseline.json');
  const today = opt('--today', new Date().toISOString().slice(0, 10));
  const found = [];
  for (const app of readdirSync(dir)) {
    const f = join(dir, app, 'AUDIT.json');
    if (!existsSync(f)) continue;
    const audit = JSON.parse(readFileSync(f, 'utf8'));
    if (audit.error) { console.error(`✗ ${app}: npm audit failed (${audit.error.code ?? 'error'}) — no advisory evidence, gate cannot pass`); process.exit(1); }
    for (const a of advisoriesOf(audit)) found.push({ app, ...a });
  }
  const wi = args.indexOf('--write-baseline');
  if (wi > 0) {
    const [owner, reviewBy] = [args[wi + 1], args[wi + 2]];
    const entries = found.filter((a) => GATED.has(a.severity)).map((a) => ({ app: a.app, id: a.id, package: a.package, severity: a.severity, title: a.title, owner, reason: 'Present when the gate was introduced; triage via cs-dependencies / cs-patch', review_by: reviewBy }))
      .sort((x, y) => (x.app + x.id + x.package).localeCompare(y.app + y.id + y.package));
    writeFileSync(baselinePath, JSON.stringify({ note: 'Known high/critical advisories, each deferred with an owner and a review date. Remove an entry when it is fixed; CI fails on new ones and on expired ones.', advisories: entries }, null, 2) + '\n');
    console.log(`wrote ${entries.length} baseline entries to ${baselinePath}`);
    return;
  }
  const baseline = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')).advisories : [];
  const { fresh, expired, gone } = gate(found, baseline, today);
  const line = (a) => `  ${a.app}  ${a.severity.padEnd(8)} ${a.package}  ${a.id}  ${a.title}`;
  if (gone.length) console.log(`✓ ${gone.length} baselined advisories no longer present — remove them from ${baselinePath}:\n${gone.map(line).join('\n')}`);
  if (expired.length) console.error(`✗ ${expired.length} deferred advisories past review_by (${today}):\n${expired.map((a) => `${line(a)}  owner=${a.owner} review_by=${a.review_by}`).join('\n')}`);
  if (fresh.length) console.error(`✗ ${fresh.length} NEW high/critical advisories:\n${fresh.map(line).join('\n')}\nFix (cs-patch) or defer each in ${baselinePath} with owner, reason and review_by.`);
  const counted = found.filter((a) => GATED.has(a.severity)).length;
  console.log(`advisory gate: ${counted} high/critical present, ${fresh.length} new, ${expired.length} expired`);
  process.exit(fresh.length || expired.length ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
