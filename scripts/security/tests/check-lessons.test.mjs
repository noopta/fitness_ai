import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkLesson } from '../check-lessons.mjs';

const root = mkdtempSync(join(tmpdir(), 'lessons-'));
mkdirSync(join(root, 'backend/src/__tests__'), { recursive: true });
writeFileSync(join(root, 'backend/src/routes.ts'), '');
writeFileSync(join(root, 'backend/src/__tests__/guard.test.ts'), '');
const lesson = (fm = {}, prevention = 'Enforced by [the test](backend/src/__tests__/guard.test.ts).') => `---
title: "Dev tokens never verify on prod"
component: "${fm.component ?? 'backend/src/routes.ts'}"
boundary: "dev process to prod API"
tags: []
applies_when: "two environments share a host"
verified_revision: "abc123"
revalidate_when: "JWT secret handling changes"
status: ${fm.status ?? 'active'}
---

# Invariant

x

# Verified prevention

${prevention}

# Applicability and limits

y
`;

test('a complete active lesson with a live test passes', () => {
  assert.deepEqual(checkLesson(root, 'l.md', lesson()), []);
});
test('an active lesson must link an enforcing test, and the test must exist', () => {
  assert.match(checkLesson(root, 'l.md', lesson({}, 'See the docs.')).join(), /links no enforcing test/);
  assert.match(checkLesson(root, 'l.md', lesson({}, 'See `backend/src/__tests__/deleted.test.ts`.')).join(), /is gone — the lesson is stale/);
});
test('a retired lesson needs no test; a missing component is stale', () => {
  assert.deepEqual(checkLesson(root, 'l.md', lesson({ status: 'retired' }, 'n/a')), []);
  assert.match(checkLesson(root, 'l.md', lesson({ component: 'backend/src/gone.ts' })).join(), /no longer exists/);
});
test('private material is rejected', () => {
  assert.match(checkLesson(root, 'l.md', lesson() + '\nreported by jane@acme.io from 10.0.0.12').join(), /email address.*IP address/);
  assert.match(checkLesson(root, 'l.md', lesson() + '\nsk_live_abcdefghijkl').join(), /Stripe key/);
  assert.deepEqual(checkLesson(root, 'l.md', lesson() + '\nuser-1@dev.invalid'), []);
});
test('no frontmatter or a bad status is caught', () => {
  assert.match(checkLesson(root, 'l.md', '# just text').join(), /no frontmatter/);
  assert.match(checkLesson(root, 'l.md', lesson({ status: 'maybe' })).join(), /not active, superseded or retired/);
});
