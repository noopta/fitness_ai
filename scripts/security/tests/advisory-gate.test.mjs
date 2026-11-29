import test from 'node:test';
import assert from 'node:assert/strict';
import { advisoriesOf, gate } from '../advisory-gate.mjs';

const audit = {
  vulnerabilities: {
    'proxy-addr': { severity: 'critical', via: [{ source: 1, name: 'proxy-addr', severity: 'critical', title: 'IP spoofing', url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc' }] },
    express: { severity: 'critical', via: ['proxy-addr'] }, // transitive: counted once, on proxy-addr
    lodash: { severity: 'moderate', via: [{ source: 2, name: 'lodash', severity: 'moderate', title: 'proto', url: 'https://github.com/advisories/GHSA-dddd-eeee-ffff' }] },
    ws: { severity: 'high', via: [{ source: 3, name: 'ws', severity: 'high', title: 'DoS', url: 'https://github.com/advisories/GHSA-gggg-hhhh-iiii' }, { source: 3, name: 'ws', severity: 'high', title: 'DoS', url: 'https://github.com/advisories/GHSA-gggg-hhhh-iiii' }] },
  },
};

test('advisories are keyed by GHSA and package, transitive strings and duplicates collapse', () => {
  const a = advisoriesOf(audit);
  assert.deepEqual(a.map((x) => `${x.id}:${x.package}:${x.severity}`).sort(), ['GHSA-aaaa-bbbb-cccc:proxy-addr:critical', 'GHSA-dddd-eeee-ffff:lodash:moderate', 'GHSA-gggg-hhhh-iiii:ws:high']);
});

const found = advisoriesOf(audit).map((a) => ({ app: 'backend', ...a }));
const base = (over = {}) => ({ app: 'backend', id: 'GHSA-aaaa-bbbb-cccc', package: 'proxy-addr', owner: 'sam', reason: 'r', review_by: '2027-01-15', ...over });

test('a high/critical advisory not in the baseline fails as new; moderate never gates', () => {
  const r = gate(found, [base()], '2026-12-01');
  assert.deepEqual(r.fresh.map((a) => a.package), ['ws']);
  assert.equal(r.expired.length, 0);
});

test('a baselined advisory past review_by fails as expired; same app only', () => {
  assert.equal(gate(found, [base({ review_by: '2026-11-30' }), base({ id: 'GHSA-gggg-hhhh-iiii', package: 'ws' })], '2026-12-01').expired.length, 1);
  assert.equal(gate(found, [base({ app: 'mobileAlt' })], '2026-12-01').fresh.length, 2); // other app's deferral doesn't cover backend
});

test('a fixed advisory is reported as gone so the baseline shrinks', () => {
  const r = gate([], [base()], '2026-12-01');
  assert.equal(r.gone.length, 1);
  assert.equal(r.fresh.length + r.expired.length, 0);
});
