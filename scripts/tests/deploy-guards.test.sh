#!/usr/bin/env bash
# Guards in scripts/deploy.sh, against a throwaway repo with a local "entire"
# remote. Every case stops before npm/build/restart, so nothing real runs.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
git init -q --bare "$T/remote.git"
git init -q "$T/work" && cd "$T/work"
git -c user.email=t@t -c user.name=t commit -q --allow-empty -m one
git remote add entire "$T/remote.git" && git push -q entire HEAD:main HEAD:dev
SHA="$(git rev-parse HEAD)"
mkdir -p "$T/fakebin"; printf '#!/bin/sh\necho "npm stub"; exit 1\n' > "$T/fakebin/npm"; chmod +x "$T/fakebin/npm"
fail=0
check() { # name, expected exit, expected output fragment, env..., -- args...
  local name="$1" want="$2" frag="$3"; shift 3
  local out code; out="$(env REPO_DIR="$T/work" ENTIRE_TOKEN_FILE=/nonexistent "$@" 2>&1)"; code=$?
  if [ "$code" = "$want" ] && [[ "$out" == *"$frag"* ]]; then echo "ok   $name"; else echo "FAIL $name (exit $code): $out"; fail=1; fi
}
check "ssh: anything but deploy is refused"    2 "only 'deploy <sha>'" SSH_ORIGINAL_COMMAND="rm -rf /" bash "$HERE/deploy.sh"
check "ssh: a non-sha is refused"              2 "not a commit sha"    SSH_ORIGINAL_COMMAND='deploy $(id)' bash "$HERE/deploy.sh"
check "ssh: a glob is not expanded"          2 "not a commit sha"    SSH_ORIGINAL_COMMAND="deploy *" bash "$HERE/deploy.sh"
check "arg: a non-sha is refused"              2 "not a commit sha"    bash "$HERE/deploy.sh" 'main;id'
check "stale sha: skipped, prod untouched"     0 "skip: requested"     SSH_ORIGINAL_COMMAND="deploy 0000000" bash "$HERE/deploy.sh"
# The head sha passes the guard and reaches the prod-env preflight.
mkdir -p "$T/work/backend"
check "head sha: no prod env file, refused"   3 "does not resolve to production" SSH_ORIGINAL_COMMAND="deploy ${SHA:0:12}" bash "$HERE/deploy.sh"
printf 'NODE_ENV=production\nBACKGROUND_JOBS=off\n' > "$T/prod.env"
check "prod env with jobs off: refused"        3 "does not resolve to production" ENV_FILE="$T/prod.env" SSH_ORIGINAL_COMMAND="deploy ${SHA:0:12}" bash "$HERE/deploy.sh"
printf 'NODE_ENV=production\nAPP_ENV=development\n' > "$T/prod.env"
check "prod env marked development: refused"   3 "does not resolve to production" ENV_FILE="$T/prod.env" SSH_ORIGINAL_COMMAND="deploy ${SHA:0:12}" bash "$HERE/deploy.sh"
# A good env passes the preflight and reaches npm ci (which fails: the fixture has no package.json).
printf 'NODE_ENV=production\n' > "$T/prod.env"
check "prod env ok: passes to npm ci"          1 "2/5 npm ci" ENV_FILE="$T/prod.env" SSH_ORIGINAL_COMMAND="deploy ${SHA:0:12}" PATH="$T/fakebin:$PATH" bash "$HERE/deploy.sh"
# Dev target: same repo fixture as the dev checkout, its own env rules.
D="DEV_REPO_DIR=$T/work"
check "dev: a production env is refused"       3 "not a development env" $D ENV_FILE="$T/prod.env" SSH_ORIGINAL_COMMAND="deploy-dev ${SHA:0:12}" bash "$HERE/deploy.sh"
printf 'APP_ENV=development\nBACKGROUND_JOBS=on\nOUTBOUND_MESSAGING=off\n' > "$T/dev.env"
check "dev: jobs on is refused"                3 "not a development env" $D ENV_FILE="$T/dev.env" SSH_ORIGINAL_COMMAND="deploy-dev ${SHA:0:12}" bash "$HERE/deploy.sh"
printf 'APP_ENV=development\nBACKGROUND_JOBS=off\nOUTBOUND_MESSAGING=off\n' > "$T/dev.env"
check "dev: good env passes to npm ci"         1 "2/5 npm ci" $D ENV_FILE="$T/dev.env" SSH_ORIGINAL_COMMAND="deploy-dev ${SHA:0:12}" PATH="$T/fakebin:$PATH" bash "$HERE/deploy.sh"
check "dev: stale sha skipped"                 0 "skip: requested" $D SSH_ORIGINAL_COMMAND="deploy-dev 0000000" bash "$HERE/deploy.sh"

# ── deploy-dev as a separate user (DEV_RUN_AS) ──────────────────────────────
# A stand-in sudo: records its arguments, then runs the command after -H without switching user.
cat > "$T/fakebin/sudo" <<SH
#!/bin/sh
echo "\$*" >> "$T/sudo.log"
while [ "\$#" -gt 0 ] && [ "\$1" != "-H" ]; do shift; done; shift
exec "\$@"
SH
chmod +x "$T/fakebin/sudo"
git init -q --bare "$T/mirror.git"
DS="DEPLOY_SUDO=$T/fakebin/sudo DEPLOY_CONF=$T/none DEV_MIRROR=$T/mirror.git DEV_MIRROR_SOURCE=$T/remote.git"
check "dev as user: no dev mirror is refused"  3 "no writable dev mirror"   $D DEPLOY_SUDO=$T/fakebin/sudo DEPLOY_CONF=$T/none DEV_MIRROR=$T/no-mirror.git DEV_RUN_AS=axiomdev SSH_ORIGINAL_COMMAND="deploy-dev ${SHA:0:12}" bash "$HERE/deploy.sh"
check "dev as user: root is refused"           3 "separate unprivileged user" $D $DS DEV_RUN_AS=root SSH_ORIGINAL_COMMAND="deploy-dev ${SHA:0:12}" bash "$HERE/deploy.sh"
check "dev as user: the deploy user is refused" 3 "separate unprivileged user" $D $DS DEV_RUN_AS="$(id -un)" SSH_ORIGINAL_COMMAND="deploy-dev ${SHA:0:12}" bash "$HERE/deploy.sh"
check "dev as user: a bad name is refused"     3 "not a user name"          $D $DS DEV_RUN_AS='x;id' SSH_ORIGINAL_COMMAND="deploy-dev ${SHA:0:12}" bash "$HERE/deploy.sh"
check "dev as user: build runs via sudo -u"    1 "2/5 npm ci"               $D $DS DEV_RUN_AS=axiomdev DEV_REPO_DIR="$T/work" ENV_FILE="$T/dev.env" SSH_ORIGINAL_COMMAND="deploy-dev ${SHA:0:12}" bash "$HERE/deploy.sh"
grep -q -- "-n -u axiomdev -H env AXIOM_DEV_CHILD=1" "$T/sudo.log" && echo "ok   dev as user: sudo -n -u axiomdev, script on stdin" || { echo "FAIL dev as user: sudo not called as expected: $(cat "$T/sudo.log")"; fail=1; }
grep -q -- "DEPLOY_REMOTE=$T/mirror.git" "$T/sudo.log" && ! grep -q "ENTIRE_TOKEN" "$T/sudo.log" && echo "ok   dev as user: builds from the local mirror, no Entire credentials passed" || { echo "FAIL dev as user: child remote/credentials: $(cat "$T/sudo.log")"; fail=1; }
[ "$(git -C "$T/mirror.git" rev-parse refs/heads/dev 2>/dev/null)" = "$SHA" ] && echo "ok   dev as user: the deploy user filled the mirror's dev branch" || { echo "FAIL dev as user: mirror dev ref missing"; fail=1; }
out="$(env DEV_REPO_DIR="$T/work" $DS DEV_RUN_AS=axiomdev ENV_FILE="$T/dev.env" SSH_ORIGINAL_COMMAND="deploy-dev 0000000" ENTIRE_TOKEN_FILE=/nonexistent bash "$HERE/deploy.sh" 2>&1)"; code=$?
[ "$code" = 0 ] && [[ "$out" == *"skip: requested"* ]] && [[ "$out" != *"5/5"* ]] && echo "ok   dev as user: stale sha skipped, no restart" || { echo "FAIL dev as user: stale ($code): $out"; fail=1; }
printf 'DEV_RUN_AS=root\n' > "$T/deploy.conf"; chmod 666 "$T/deploy.conf"
check "dev as user: a writable or non-root config is ignored" 0 "skip: requested" $D DEPLOY_CONF="$T/deploy.conf" SSH_ORIGINAL_COMMAND="deploy-dev 0000000" bash "$HERE/deploy.sh"
exit $fail
