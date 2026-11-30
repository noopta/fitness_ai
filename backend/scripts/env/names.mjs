// Every environment variable name backend/src reads (process.env.X and
// process.env['X']), tests excluded, plus env("X") in the Prisma schema
// (DATABASE_URL is only read there). Pure: takes the src dir.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { existsSync } from 'node:fs';

const RE = /process\.env\.([A-Z][A-Z0-9_]+)|process\.env\[['"]([A-Z][A-Z0-9_]+)['"]\]/g;
// featureFlags.ts reads its pairs through flagFor('X_ENABLED', 'X_USERS').
const FLAG_RE = /flagFor\(\s*['"]([A-Z][A-Z0-9_]+)['"]\s*,\s*['"]([A-Z][A-Z0-9_]+)['"]\s*\)/g;
const IGNORE = new Set(['VITEST', 'GITHUB_SHA', 'GIT_SHA']); // set by the runner, not by us

export function envNames(srcDir) {
  const out = new Set();
  const walk = (d) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (f === '__tests__' || f === 'node_modules') continue;
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|js|mjs)$/.test(f)) { const t = readFileSync(p, 'utf8'); for (const m of t.matchAll(RE)) out.add(m[1] ?? m[2]); for (const m of t.matchAll(FLAG_RE)) { out.add(m[1]); out.add(m[2]); } }
    }
  };
  walk(srcDir);
  const schema = join(dirname(srcDir), 'prisma', 'schema.prisma');
  if (existsSync(schema)) for (const m of readFileSync(schema, 'utf8').matchAll(/env\("([A-Z][A-Z0-9_]+)"\)/g)) out.add(m[1]);
  for (const n of IGNORE) out.delete(n);
  return [...out].sort();
}
