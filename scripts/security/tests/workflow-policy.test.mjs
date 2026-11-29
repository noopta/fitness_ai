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
