#!/usr/bin/env node
// CI check: the app reaches the API only through src/lib/apiBase.ts, and every
// lane sets EXPO_PUBLIC_API_URL to the right environment. Exits 1 on drift.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const DEV = 'https://api.airthreads.ai/dev/api';
const PROD = 'https://api.airthreads.ai/api';
const problems = [];

// 1. No hardcoded API host outside apiBase.ts.
const walk = (d) => fs.readdirSync(d).forEach((f) => {
  const p = path.join(d, f);
  if (f === 'node_modules' || f.startsWith('.')) return;
  if (fs.statSync(p).isDirectory()) return walk(p);
  if (!/\.(ts|tsx|js)$/.test(f) || p.endsWith(path.join('lib', 'apiBase.ts'))) return;
  if (/api\.airthreads\.ai(:4009)?\/api/.test(fs.readFileSync(p, 'utf8'))) problems.push(`hardcoded API host in ${path.relative(root, p)} — import API_BASE from src/lib/api`);
});
['src', 'app'].forEach((d) => walk(path.join(root, d)));

// 2. apiBase reads the inlined variable and falls back to prod.
const base = fs.readFileSync(path.join(root, 'src/lib/apiBase.ts'), 'utf8');
if (!base.includes('process.env.EXPO_PUBLIC_API_URL')) problems.push('apiBase.ts must read process.env.EXPO_PUBLIC_API_URL directly (Expo inlines only that form)');
if (!base.includes(`PROD_API_URL = '${PROD}'`)) problems.push('apiBase.ts prod fallback changed');

// 3. Build profiles: development → dev, everything else → prod.
const eas = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8'));
for (const [name, prof] of Object.entries(eas.build)) {
  const want = name === 'development' ? DEV : PROD;
  const got = prof.env && prof.env.EXPO_PUBLIC_API_URL;
  if (got !== want) problems.push(`eas.json build.${name}.env.EXPO_PUBLIC_API_URL is ${got}, want ${want}`);
}

// 4. Env files.
const envFile = (f) => (fs.readFileSync(path.join(root, f), 'utf8').match(/^EXPO_PUBLIC_API_URL=(.*)$/m) || [])[1];
if (envFile('.env.development') !== DEV) problems.push('.env.development must point at the dev API');
if (envFile('.env.production') !== PROD) problems.push('.env.production must point at prod');

// 5. OTA lanes in Depot: dev channel → dev, production channels → prod.
const wf = fs.readFileSync(path.join(root, '..', '.depot/workflows/mobile.yml'), 'utf8');
const lane = (title) => { const i = wf.indexOf(`- name: ${title}\n`); const j = wf.indexOf('- name:', i + 1); return i < 0 ? '' : wf.slice(i, j < 0 ? undefined : j); };
[['Push OTA → dev', DEV], ['Push OTA → production', PROD], ['Push OTA → production (iOS)', PROD]].forEach(([t, want]) => {
  if (!lane(t).includes(`EXPO_PUBLIC_API_URL: ${want}\n`)) problems.push(`mobile.yml "${t}" must set EXPO_PUBLIC_API_URL: ${want}`);
});

if (problems.length) { console.error(problems.map((p) => `✗ ${p}`).join('\n')); process.exit(1); }
console.log('✓ API base: one module, every lane set');
