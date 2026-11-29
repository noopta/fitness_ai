#!/usr/bin/env bash
# scripts/github-sync.sh against throwaway repos standing in for Entire and GitHub.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git init -q --bare "$T/entire.git"; git init -q --bare "$T/github.git"
git init -q "$T/w" && cd "$T/w"
c() { git -c user.email=t@t -c user.name=t commit -q --allow-empty -m "$1"; }
c base; git push -q "$T/entire.git" HEAD:main; git push -q "$T/github.git" HEAD:main
fail=0
run() { env SYNC_DIR="$T/sync.git" ENTIRE_URL="$T/entire.git" GITHUB_URL="$T/github.git" bash "$HERE/github-sync.sh" 2>&1; }
check() { local name="$1" want="$2" frag="$3" out code; out="$(run)"; code=$?
  if [ "$code" = "$want" ] && [[ "$out" == *"$frag"* ]]; then echo "ok   $name"; else echo "FAIL $name (exit $code): $out"; fail=1; fi; }
gh_main() { git --git-dir="$T/github.git" rev-parse main; }

check "same commit: nothing to do"            0 "up to date"
c ahead; git push -q "$T/entire.git" HEAD:main
check "Entire ahead: GitHub fast-forwards"    0 "✓ GitHub main"
[ "$(gh_main)" = "$(git rev-parse HEAD)" ] && echo "ok   GitHub main now equals Entire main" || { echo "FAIL GitHub main not updated"; fail=1; }
[ -z "$(find "$T/sync.git/hooks" -type f ! -name '*.sample')" ] && [ "$(git --git-dir="$T/sync.git" config core.hooksPath)" = /dev/null ] && echo "ok   the sync clone runs no hooks" || { echo "FAIL hooks present in the sync clone"; fail=1; }

# An active workflow on Entire's main blocks the push (it would deploy/publish on GitHub).
mkdir -p .github/workflows && echo 'on: push' > .github/workflows/deploy.yml && git add -A && c workflow && git push -q "$T/entire.git" HEAD:main
before="$(gh_main)"
check "active GitHub workflow on main: refused" 3 "active GitHub workflows"
[ "$(gh_main)" = "$before" ] && echo "ok   refused push changed nothing" || { echo "FAIL GitHub moved after refusal"; fail=1; }
git mv .github/workflows/deploy.yml .github/workflows/deploy.yml.disabled && c disable && git push -q "$T/entire.git" HEAD:main
check "disabled workflow (.disabled): syncs"  0 "✓ GitHub main"

# GitHub has a commit Entire doesn't: never overwritten.
git clone -q -b main "$T/github.git" "$T/other" && (cd "$T/other" && git -c user.email=t@t -c user.name=t commit -q --allow-empty -m github-only && git push -q origin HEAD:main)
c more; git push -q "$T/entire.git" HEAD:main
before="$(gh_main)"
check "GitHub diverged: refused"               2 "has commits Entire's"
[ "$(gh_main)" = "$before" ] && echo "ok   diverged GitHub left as it was" || { echo "FAIL diverged GitHub was overwritten"; fail=1; }
exit $fail
