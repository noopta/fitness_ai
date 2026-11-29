# Security workflow: Compound Security on every feature

[Compound Security](https://github.com/offense-research/compound-security-plugin)
(Offense Research, Apache-2.0, v0.4.0) is installed as a Claude Code plugin for
this repo (`.claude/settings.json` declares the marketplace, pinned with `ref` to the vetted commit in `tools/compound-security/SOURCE.md`, and enables it). Moving to a newer plugin version means vetting it, updating SOURCE.md and the vendored validators, then the `ref`; `scripts/security/tests/workflow-policy.test.mjs` fails if the two disagree.
It runs the loop **recall → audit → plan → fix → verify → compound**: an audit
never edits code, a fix needs a regression that fails before and passes
after, verification is done by a fresh reviewer, and only verified lessons
are kept.

## Per feature (every Entire trail)

Run these in Claude Code from the feature's worktree before marking the trail
ready. Each is its own invocation.

```text
/compound-security:cs-audit diff-scoped audit of <branch> against main: <what the feature touches>
/compound-security:cs-plan use the findings from that audit
/compound-security:cs-fix apply the confirmed findings' remediation plan
/compound-security:cs-verify verify those fixes
/compound-security:cs-compound retain the verified prevention lessons
```

Or in one go: `/compound-security:cs-lfg take <feature> through audit, verified fixes and prevention`.
Not sure where to start: `/compound-security:cs-help`.

Where things go:

| Record | Where | Tracked? |
|---|---|---|
| findings.json, coverage ledger, evidence, closure.json | `~/.compound-security/audits/axiom/run-<N>` | No: raw, private |
| Regression tests | the app's normal test suite | Yes |
| Lessons | `docs/solutions/security/*.md` | Yes, sanitized |

Which features need it most: anything touching auth, JWTs, payments,
webhooks, the agent's tools or generated UI, file or media upload, the deploy
path, and anything reading another user's data.

Entire's `security-review` agent also reviews every trail independently
(added by `scripts/entire-cicd-setup.sh`). Its findings show on the trail.

## In CI (Depot, `.depot/workflows/ci.yml` → job `security`)

Deterministic checks only; the agent loop above is where judgment happens.

1. **Vendored validators unchanged.** `tools/compound-security/` is the
   plugin's offline validators at a pinned commit; `CHECKSUMS.sha256` must match.
2. **Their tests and ours.** The upstream validator suites plus
   `scripts/security/tests/`.
3. **Lessons are current.** `scripts/security/check-lessons.mjs`: every lesson
   has the template fields, an active lesson links an enforcing test that
   still exists, its component still exists, and it holds no keys, emails or
   IPs. Deleting the test behind a lesson fails CI until the lesson is
   revalidated or retired.
4. **Dependency inventory.** `scripts/security/deps-report.mjs` captures each
   app's lockfile with npm 11 (no install, no scripts), binds it to a
   composite source identity, and runs the plugin's normalizer, validator and
   renderer. Reports are kept as a private CI artifact for 14 days.
5. **Advisory ratchet.** `scripts/security/advisory-gate.mjs` fails on a high or
   critical advisory that isn't in `security/advisory-baseline.json`, or on a
   baselined one past its `review_by`. A scanner match is a candidate, not a
   proven exploit; triage it with `/compound-security:cs-dependencies`, then
   fix it with `/compound-security:cs-patch`, or defer it in the baseline with
   an owner, a reason and a review date.

Run it all locally:

```bash
bash scripts/security/check-vendored.sh
node --test scripts/security/tests/
node scripts/security/check-lessons.mjs .
node scripts/security/deps-report.mjs /tmp/sec-report --online && node scripts/security/advisory-gate.mjs /tmp/sec-report
```

## The baseline today

When the gate went in (2026-11-28) every app already carried high and
critical advisories: 169 entries, all owner `unassigned`, review by
2027-01-15. On that date CI fails for any that are still there, so assign
owners and work them down with `cs-patch` first. Start with `proxy-addr`
(IP spoofing through trusted-proxy subnets) in the backend, since rate
limits key on client IP.

Known lockfile defects the dependency report exposes as "resolution coverage
unavailable": `frontend-v2` omits dependencies of an optional WebAssembly
package, and `mobileAlt` resolves `@types/react` outside a dependent's range.
Regenerating those lockfiles is a `cs-patch` job.

## Updating the plugin

The plugin itself updates through Claude Code (`/plugin`). The vendored CI
copy is pinned: re-copy the same paths from a new commit, regenerate
`CHECKSUMS.sha256`, and bump the commit in `tools/compound-security/SOURCE.md`.

## Run history

- **run-1 (2026-11-29)**: quick, scoped audit of trails 1–4 (CI/CD move, dev
  environment, security workflow, generative UI). Partial: reconnaissance by
  the parent, one hunter, one verifier, no final coverage critic, no sandbox.
  0 confirmed, 4 needs_validation, 1 rejected. Hardening applied with tests:
  surface images only from Axiom hosts; a tap sends only the literal label the
  user saw, values travel server-side; dev never copies prod's admins; backport
  OTAs need an explicit dispatch; one-time codes kept out of dev logs. Still
  open: run the dev API and deploy-dev as a separate OS user. Raw records:
  `~/.compound-security/audits/axiom/run-1/` on the box.
