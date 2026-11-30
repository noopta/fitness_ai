import test from 'node:test';
import assert from 'node:assert/strict';
import { identityFor } from '../deps-report.mjs';

const files = { 'web/package.json': '{"name":"web"}', 'web/package-lock.json': '{"lockfileVersion":3}' };
const read = (p) => Buffer.from(files[p]);

test('identity is a composite sha256 bound to manifest and lockfile contents', () => {
  const a = identityFor('web', read, () => '');
  assert.match(a, /^sha256:[0-9a-f]{64}$/);
  files['web/package-lock.json'] = '{"lockfileVersion":3,"x":1}';
  assert.notEqual(identityFor('web', read, () => ''), a);
});

test('a dirty manifest changes the identity even when commit and digests repeat', () => {
  const clean = identityFor('web', read, () => '');
  const dirty = identityFor('web', read, () => ' M web/package.json');
  assert.notEqual(clean, dirty);
});

test('a missing lockfile is an empty map, not an error', () => {
  const only = (p) => { if (p.endsWith('package-lock.json')) throw new Error('ENOENT'); return Buffer.from('{}'); };
  assert.match(identityFor('web', only, () => ''), /^sha256:/);
});
