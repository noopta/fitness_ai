# Vendored: Compound Security (validators only)

- Upstream: https://github.com/offense-research/compound-security-plugin
- Commit: `565b9192fa4b6eeaf1052f936c1da8bf6c1b4d11` (v0.4.0), fetched 2026-11-28
- License: Apache-2.0 (LICENSE); bundled MIT notices in THIRD_PARTY_NOTICES.md and licenses/

Only the offline, deterministic parts are vendored so CI can run them without
network or an agent: record validators (findings, coverage ledger, closure,
patch, dependencies), the dependency normalizer and report renderer, their
own test suites, and the example records those tests read. The skills
themselves (the agent workflow) are installed as a Claude Code plugin, see
docs/SECURITY_WORKFLOW.md.

Do not edit files here. To update: fetch a new commit, re-copy the same paths,
regenerate CHECKSUMS.sha256, and bump the commit above. CI verifies the
checksums (scripts/security/check-vendored.sh) so a local edit can't slip in.
