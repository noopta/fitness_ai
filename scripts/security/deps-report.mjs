#!/usr/bin/env node
// Dependency inventory + advisories per app, through the vendored Compound
// Security dependency pipeline (tools/compound-security): capture with npm 11
// (lockfile only, no scripts), bind to a composite source identity, normalize,
// validate, render private HTML + Markdown reports.
//
//   node scripts/security/deps-report.mjs <out-dir> [--online] [--apps=backend,frontend-v2,mobileAlt]
//
// --online adds `npm audit --json --package-lock-only`, which sends each
// lockfile's package tree to the public npm registry (registry.npmjs.org).
// No credentials, source or user data leave; nothing else is fetched.
// Writes per app: CAPTURE.json, DEPENDENCIES.json, DEPENDENCIES.html/.md and
// AUDIT.json (raw npm audit, for scripts/security/advisory-gate.mjs).
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync, realpathSync, mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CS = join(ROOT, 'tools/compound-security/skills/compound-security/scripts');
const { sourceRevision } = require(join(CS, 'dependency-source.cjs'));

const NPM = process.env.NPM11 ? process.env.NPM11.split(' ') : ['npx', '-y', 'npm@11'];

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();

/** Composite identity for one app: commit + its manifest/lockfile digests + dirty state of those files. */
export function identityFor(app, readFile = (p) => readFileSync(join(ROOT, p)), status = () => git('status', '--porcelain', '--', `${app}/package.json`, `${app}/package-lock.json`)) {
  const manifest = `${app}/package.json`, lock = `${app}/package-lock.json`;
  const dirty = status().split('\n').filter(Boolean).sort();
  const dirtyManifest = dirty.map((line) => { const p = line.slice(3); return `${p}:${sha(readFile(p))}`; }).join('\n');
  let commit = null; try { commit = git('rev-parse', 'HEAD'); } catch { commit = null; }
  return sourceRevision({
    commit,
    dirty_digest: sha(dirtyManifest),
    manifests: { [manifest]: sha(readFile(manifest)) },
    // No lockfile is an empty map (= unavailable), never a resolved tree.
    lockfiles: (() => { try { return { [lock]: sha(readFile(lock)) }; } catch { return {}; } })(),
    installed: null,
  });
}

// Each command runs in a scratch copy holding only package.json + package-lock.json:
// lockfile-only evidence (installed: null), whatever node_modules or links the checkout has.
function npm(app, argv) {
  const scratch = mkdtempSync(join(tmpdir(), 'deps-capture-'));
  for (const f of ['package.json', 'package-lock.json']) if (existsSync(join(ROOT, app, f))) copyFileSync(join(ROOT, app, f), join(scratch, f));
  try { return npmIn(scratch, argv); } finally { rmSync(scratch, { recursive: true, force: true }); }
}
function npmIn(cwd, argv) {
  const r = spawnSync(NPM[0], [...NPM.slice(1), ...argv], { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, npm_config_update_notifier: 'false', npm_config_fund: 'false' } });
  let payload; try { payload = JSON.parse(r.stdout || '{}'); } catch { payload = { error: { message: 'unparseable output' } }; }
  return { exit_code: r.status ?? 1, payload };
}

function node(script, ...a) {
  const r = spawnSync(process.execPath, [join(CS, script), ...a], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${script} failed: ${(r.stderr || r.stdout).trim().slice(0, 600)}`);
  return r.stdout.trim();
}

function main() {
  const args = process.argv.slice(2);
  const outArg = args.find((a) => !a.startsWith('--'));
  if (!outArg) { console.error('usage: deps-report.mjs <out-dir> [--online] [--apps=a,b]'); process.exit(2); }
  const online = args.includes('--online');
  const APPS = (args.find((a) => a.startsWith('--apps='))?.slice(7) ?? 'backend,frontend-v2,mobileAlt').split(',').filter(Boolean);
  mkdirSync(outArg, { recursive: true, mode: 0o700 }); chmodSync(outArg, 0o700);
  const out = realpathSync(outArg);
  const version = execFileSync(NPM[0], [...NPM.slice(1), '--version'], { encoding: 'utf8' }).trim();
  let failed = 0;
  for (const app of APPS) {
    const dir = join(out, app);
    mkdirSync(dir, { mode: 0o700 }); chmodSync(dir, 0o700);
    const before = identityFor(app);
    const now = new Date().toISOString();
    const base = { manager: 'npm', version, source_revision: before, captured_at: now, scope: 'root' };
    // A failing listing (lockfile defects) is kept as-is: the normalizer marks
    // resolution coverage unavailable instead of reporting an empty healthy tree.
    const list = npm(app, ['ls', '--all', '--json', '--package-lock-only', '--ignore-scripts']);
    const captures = [{ id: `${app}-tree`, kind: 'list', provenance: 'lockfile', ...base, ...list }];
    if (list.exit_code !== 0) console.warn(`! ${app}: npm ls reported ${(list.payload.problems ?? []).length} lockfile problem(s); resolution coverage will be unavailable`);
    let audit = null;
    if (online) { audit = npm(app, ['audit', '--json', '--package-lock-only']); captures.push({ id: `${app}-audit`, kind: 'audit', ...base, ...audit }); }
    const after = identityFor(app);
    if (after !== before) { console.error(`✗ ${app}: manifests changed during capture; evidence would be historical`); failed++; continue; }
    const envelope = { source_revision: before, generated_at: now, manifests: [{ workspace: '.', data: JSON.parse(readFileSync(join(ROOT, app, 'package.json'), 'utf8')) }], captures };
    writeFileSync(join(dir, 'CAPTURE.json'), JSON.stringify(envelope), { mode: 0o600, flag: 'wx' });
    if (audit) writeFileSync(join(dir, 'AUDIT.json'), JSON.stringify(audit.payload), { mode: 0o600, flag: 'wx' });
    node('normalize-dependencies.cjs', join(dir, 'CAPTURE.json'), join(dir, 'DEPENDENCIES.json'));
    node('validate-dependencies.cjs', join(dir, 'DEPENDENCIES.json'));
    node('render-dependencies.cjs', join(dir, 'DEPENDENCIES.json'), join(dir, 'DEPENDENCIES'));
    const d = JSON.parse(readFileSync(join(dir, 'DEPENDENCIES.json'), 'utf8'));
    console.log(`✓ ${app}: ${d.instances.length} instances, ${d.advisories.length} advisories, resolutions ${d.coverage.resolutions.status}, advisories ${d.coverage.advisories.status} → ${dir}`);
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
