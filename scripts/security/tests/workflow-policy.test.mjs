// Release paths stay gated (audit run-1, D): no workflow publishes a production
// OTA or deploys from a branch push other than main/dev, and backport OTAs
// need an explicit dispatch.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const wf = (n) => readFileSync(new URL(`../../../.depot/workflows/${n}.yml`, import.meta.url), 'utf8');
const pushBranches = (y) => { const m = y.match(/\n  push:\n    branches:\n((?:      .*\n)+?)    \w/); return m ? m[1].split('\n').map((l) => l.trim()).filter((l) => l.startsWith('- ')).map((l) => l.slice(2).replace(/['"]/g, '')) : []; };

test('mobile OTAs publish on push only from main and dev', () => {
  assert.deepEqual(pushBranches(wf('mobile')).sort(), ['dev', 'main']);
});
test('the backport OTA job runs only on a deliberate dispatch of a backport branch', () => {
  const job = wf('mobile').split('\n  ota-backport:')[1].split('\n  # ──')[0];
  assert.match(job, /github\.event_name == 'workflow_dispatch'/);
  assert.match(job, /publish_backport == 'true'/);
  assert.match(job, /startsWith\(github\.ref, 'refs\/heads\/backport\/'\)/);
});
test('deploys only follow a successful CI run on main or dev', () => {
  const d = wf('deploy');
  assert.match(d, /workflow_run:\n    workflows: \[CI\]\n    types: \[completed\]\n    branches: \[main, dev\]/);
  assert.match(d, /conclusion == 'success'/);
});
test('CI itself holds no secrets', () => {
  assert.doesNotMatch(wf('ci'), /secrets\./);
});

// Review of trail #4: the committed plugin marketplace is pinned to the commit we vetted
// and vendored (tools/compound-security/SOURCE.md), so an upstream change never runs here unreviewed.
test('the Compound Security marketplace is pinned to the vetted commit', () => {
  const settings = JSON.parse(readFileSync(new URL('../../../.claude/settings.json', import.meta.url), 'utf8'));
  const src = settings.extraKnownMarketplaces?.['compound-security-plugin']?.source;
  const vetted = readFileSync(new URL('../../../tools/compound-security/SOURCE.md', import.meta.url), 'utf8').match(/Commit: `([0-9a-f]{40})`/)[1];
  assert.equal(src?.source, 'github');
  assert.match(src?.ref ?? '', /^[0-9a-f]{40}$/, 'ref must be a full commit SHA');
  assert.equal(src.ref, vetted);
});
