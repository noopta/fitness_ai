#!/usr/bin/env bash
# Guards in scripts/deploy.sh, against a throwaway repo with a local "entire"
# remote. Every case stops before npm/build/restart, so nothing real runs.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git init -q --bare "$T/remote.git"
git init -q "$T/work" && cd "$T/work"
git -c user.email=t@t -c user.name=t commit -q --allow-empty -m one
git remote add entire "$T/remote.git" && git push -q entire HEAD:main
SHA="$(git rev-parse HEAD)"
fail=0
check() { # name, expected exit, expected output fragment, env..., -- args...
  local name="$1" want="$2" frag="$3"; shift 3
  local out code; out="$(env REPO_DIR="$T/work" ENTIRE_TOKEN_FILE=/nonexistent "$@" 2>&1)"; code=$?
  if [ "$code" = "$want" ] && [[ "$out" == *"$frag"* ]]; then echo "ok   $name"; else echo "FAIL $name (exit $code): $out"; fail=1; fi
}
check "ssh: anything but deploy is refused"    2 "only 'deploy <sha>'" SSH_ORIGINAL_COMMAND="rm -rf /" bash "$HERE/deploy.sh"
check "ssh: a non-sha is refused"              2 "not a commit sha"    SSH_ORIGINAL_COMMAND='deploy $(id)' bash "$HERE/deploy.sh"
check "arg: a non-sha is refused"              2 "not a commit sha"    bash "$HERE/deploy.sh" 'main;id'
check "stale sha: skipped, prod untouched"     0 "skip: requested"     SSH_ORIGINAL_COMMAND="deploy 0000000" bash "$HERE/deploy.sh"
# The head sha passes the guard and reaches step 2 (then cd backend fails: the fixture has no backend/).
check "head sha: passes the guard"             1 "HEAD is now at" SSH_ORIGINAL_COMMAND="deploy ${SHA:0:12}" bash "$HERE/deploy.sh"
exit $fail
