#!/usr/bin/env node
// Keeps tracked security lessons (docs/solutions/security/, written by
// /compound-security:cs-compound) honest: the template's fields are there, an
// active lesson links an enforcing test that still exists, its component path
// still exists, and nothing private slipped in. A lesson whose test was
// deleted is stale and fails CI until revalidated or retired.
//   node scripts/security/check-lessons.mjs [repo-root]
import { readFileSync, readdirSync, statSync, existsSync, lstatSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

const FIELDS = ['title', 'component', 'boundary', 'applies_when', 'verified_revision', 'revalidate_when', 'status'];
const STATUSES = new Set(['active', 'superseded', 'retired']);
const PRIVATE = [
  [/sk_(live|test)_[A-Za-z0-9]{8,}/, 'a Stripe key'], [/gh[pousr]_[A-Za-z0-9]{20,}/, 'a GitHub token'], [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'a private key'],
  [/AKIA[0-9A-Z]{16}/, 'an AWS key'], [/\b[A-Za-z0-9._%+-]+@(?!example\.(com|org)|dev\.invalid)[A-Za-z0-9-]+\.[A-Za-z.]{2,}\b/, 'an email address'],
  [/\b(?:\d{1,3}\.){3}\d{1,3}\b/, 'an IP address'],
];
const isTest = (p) => /(^|\/)(__tests__|tests?)\/|\.(test|spec)\.[cm]?[jt]sx?$/.test(p);

export function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split('\n')) { const kv = line.match(/^([a-z_]+):\s*(.*)$/); if (kv) out[kv[1]] = kv[2].replace(/^"(.*)"$/, '$1').trim(); }
  return out;
}

export function checkLesson(root, file, text) {
  const problems = [];
  const fm = frontmatter(text);
  if (!fm) return ['no frontmatter (use the cs-compound security-lesson template)'];
  for (const f of FIELDS) if (!fm[f]) problems.push(`missing ${f}`);
  if (fm.status && !STATUSES.has(fm.status)) problems.push(`status "${fm.status}" is not active, superseded or retired`);
  if (fm.component && !existsSync(join(root, fm.component))) problems.push(`component ${fm.component} no longer exists — revalidate or retire`);
  if (fm.status === 'active') {
    const section = text.split(/^# Verified prevention\s*$/m)[1]?.split(/^# /m)[0] ?? '';
    const links = [...section.matchAll(/\]\(([^)#\s]+)/g), ...section.matchAll(/`([\w./-]+\.[cm]?[jt]sx?)`/g)].map((m) => m[1]).filter((p) => !/^https?:/.test(p));
    const tests = links.map((p) => p.replace(/^\.?\//, '')).filter(isTest);
    if (!tests.length) problems.push('active lesson links no enforcing test under "# Verified prevention"');
    for (const t of tests) if (!existsSync(join(root, t))) problems.push(`enforcing test ${t} is gone — the lesson is stale`);
  }
  for (const [re, what] of PRIVATE) if (re.test(text)) problems.push(`contains ${what}; tracked lessons must be sanitized`);
  return problems;
}

function lessons(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (lstatSync(p).isSymbolicLink()) { out.push({ path: p, symlink: true }); continue; }
    if (statSync(p).isDirectory()) out.push(...lessons(p));
    else if (f.endsWith('.md') && f !== 'README.md') out.push({ path: p });
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = resolve(process.argv[2] ?? '.');
  const dir = join(root, 'docs', 'solutions', 'security');
  let bad = 0; const all = lessons(dir);
  for (const l of all) {
    const rel = relative(root, l.path).split(sep).join('/');
    const problems = l.symlink ? ['is a symlink; lessons must be regular files in the repo'] : checkLesson(root, rel, readFileSync(l.path, 'utf8'));
    if (problems.length) { bad++; console.error(`✗ ${rel}\n${problems.map((p) => `    ${p}`).join('\n')}`); }
  }
  console.log(`security lessons: ${all.length} checked, ${bad} with problems`);
  process.exit(bad ? 1 : 0);
}
