#!/usr/bin/env bash
# Guards in scripts/deploy.sh, against a throwaway repo with a local "entire"
# remote. Every case stops before npm/build/restart, so nothing real runs.
set -uo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
# Never read the host's /etc/axiom/deploy.conf: a box with dev-user setup done would change every dev case.
export DEPLOY_CONF="$T/no-deploy.conf"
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
# ── deploy-web: build frontend-v2, release folder, atomic symlink, rollback ──
W="$T/webfix"; git init -q --bare "$W/remote.git" 2>/dev/null || { mkdir -p "$W"; git init -q --bare "$W/remote.git"; }
git init -q "$W/src" && (cd "$W/src" && mkdir -p frontend-v2 packages/core && echo '{"lockfileVersion":3}' > frontend-v2/package-lock.json && echo x > packages/core/a.ts \
  && git add -A && git -c user.email=t@t -c user.name=t commit -q -m web && git remote add entire "$W/remote.git" && git push -q entire HEAD:main)
WSHA="$(git -C "$W/src" rev-parse HEAD)"
git clone -q -o entire "$W/remote.git" "$W/build"
mkdir -p "$W/bin"
cat > "$W/bin/npm" <<'SH'
#!/bin/sh
[ "$1" = ci ] && { mkdir -p node_modules; echo "npm ci stub"; exit 0; }; exit 1
SH
cat > "$W/bin/npx" <<'SH'
#!/bin/sh
[ "$1 $2" = "vite build" ] || exit 1
[ -n "$NO_INDEX" ] && { mkdir -p dist/public; exit 0; }
# Each build names its chunk differently, like a real hashed build.
H="$(date +%s%N | tail -c 9)"
mkdir -p dist/public/assets && echo "console.log($H)" > "dist/public/assets/index-$H.js"
printf '<html><script type="module" src="/assets/index-%s.js"></script></html>' "$H" > dist/public/index.html
printf 'secret' > dist/public/.should-not-matter
SH
chmod +x "$W/bin/npm" "$W/bin/npx"
WE="WEB_DIR=$W/build WEB_ROOT=$W/www WEB_SMOKE=0 WEB_LOCK=$W/lock PATH=$W/bin:$PATH"
current() { basename "$(readlink -f "$W/www/current" 2>/dev/null)"; }
check "web: ssh non-sha refused"              2 "not a commit sha"        SSH_ORIGINAL_COMMAND='deploy-web $(id)' bash "$HERE/deploy.sh"
check "web: web-rollback is not allowed over ssh" 2 "only 'deploy <sha>'" SSH_ORIGINAL_COMMAND="web-rollback" bash "$HERE/deploy.sh"
check "web: no build checkout refused"        3 "no build checkout"       WEB_DIR=$W/nope WEB_ROOT=$W/www SSH_ORIGINAL_COMMAND="deploy-web ${WSHA:0:12}" bash "$HERE/deploy.sh"
check "web: no release folder refused"        3 "releases missing"        $WE SSH_ORIGINAL_COMMAND="deploy-web ${WSHA:0:12}" bash "$HERE/deploy.sh"
mkdir -p "$W/www/releases"
check "web: stale sha skipped"                0 "skip: requested"         $WE SSH_ORIGINAL_COMMAND="deploy-web 0000000" bash "$HERE/deploy.sh"
check "web: head sha builds and releases"     0 "web deploy complete"     $WE SSH_ORIGINAL_COMMAND="deploy-web ${WSHA:0:12}" bash "$HERE/deploy.sh"
FIRST="$(current)"
[ "$FIRST" = "${WSHA:0:12}" ] && [ -s "$W/www/current/index.html" ] && [ -s "$W/www/current/.axiom-tree" ] && echo "ok   web: current points at the release" || { echo "FAIL web: current is '$FIRST'"; fail=1; }
check "web: unchanged tree is skipped"        0 "skip: web unchanged"     $WE SSH_ORIGINAL_COMMAND="deploy-web ${WSHA:0:12}" bash "$HERE/deploy.sh"
check "web: forced rebuild of the live commit" 0 "web deploy complete"    $WE WEB_FORCE=1 SSH_ORIGINAL_COMMAND="deploy-web ${WSHA:0:12}" bash "$HERE/deploy.sh"
SECOND="$(current)"
[ "$SECOND" != "$FIRST" ] && [ -d "$W/www/releases/$FIRST" ] && echo "ok   web: live release kept, new folder used" || { echo "FAIL web: forced rebuild reused $SECOND"; fail=1; }
check "web: a build without index.html fails" 1 "wrote no index.html"     $WE WEB_FORCE=1 NO_INDEX=1 SSH_ORIGINAL_COMMAND="deploy-web ${WSHA:0:12}" bash "$HERE/deploy.sh"
[ "$(current)" = "$SECOND" ] && echo "ok   web: failed build left the site as it was" || { echo "FAIL web: site changed after a failed build"; fail=1; }
BEFORE="$(ls -1 "$W/www/releases" | sort)"
check "web: failed smoke check rolls back"    1 "rolled back to"          WEB_DIR=$W/build WEB_ROOT=$W/www WEB_LOCK=$W/lock PATH=$W/bin:$PATH WEB_HOST=no-such-host.invalid WEB_FORCE=1 SSH_ORIGINAL_COMMAND="deploy-web ${WSHA:0:12}" bash "$HERE/deploy.sh"
[ "$(current)" = "$SECOND" ] && echo "ok   web: rollback restored the previous release" || { echo "FAIL web: current is $(current) after rollback"; fail=1; }
[ "$(ls -1 "$W/www/releases" | sort)" = "$BEFORE" ] && echo "ok   web: the failed release was removed" || { echo "FAIL web: failed release left behind"; fail=1; }
[ -e "$W/www/releases/$SECOND/.axiom-ok" ] && echo "ok   web: a release that passed is marked good" || { echo "FAIL web: no .axiom-ok on $SECOND"; fail=1; }
# A stray release that never passed (no .axiom-ok) is never a rollback target, even when newest.
mkdir -p "$W/www/releases/zz-unchecked" && echo x > "$W/www/releases/zz-unchecked/index.html"
check "web: web-rollback by hand"             0 "web rolled back to"      WEB_ROOT=$W/www bash "$HERE/deploy.sh" web-rollback
[ "$(current)" != "$SECOND" ] && [ "$(current)" != "zz-unchecked" ] && [ -e "$W/www/current/.axiom-ok" ] && echo "ok   web: rollback picked an earlier good release" || { echo "FAIL web: web-rollback went to $(current)"; fail=1; }
rm -rf "$W/www/releases/zz-unchecked"
# An asset-only change (attached_assets/, outside frontend-v2/) is a build input: not skipped.
(cd "$W/src" && mkdir -p attached_assets && echo img > attached_assets/hero.png && git add -A && git -c user.email=t@t -c user.name=t commit -q -m asset && git push -q entire HEAD:main)
WSHA2="$(git -C "$W/src" rev-parse HEAD)"
check "web: an asset-only change rebuilds"    0 "web deploy complete"     $WE SSH_ORIGINAL_COMMAND="deploy-web ${WSHA2:0:12}" bash "$HERE/deploy.sh"
check "web: then the same tree is skipped"    0 "skip: web unchanged"     $WE SSH_ORIGINAL_COMMAND="deploy-web ${WSHA2:0:12}" bash "$HERE/deploy.sh"
for i in 1 2 3 4 5 6; do env $WE WEB_FORCE=1 SSH_ORIGINAL_COMMAND="deploy-web ${WSHA2:0:12}" bash "$HERE/deploy.sh" 2>&1 | grep -q "web deploy complete" || { echo "FAIL web: forced deploy $i did not complete"; fail=1; }; sleep 1; done
n="$(ls -1d "$W/www/releases"/*/ | wc -l)"; [ "$n" = 5 ] && [ -s "$W/www/current/index.html" ] && echo "ok   web: old releases pruned to 5" || { echo "FAIL web: $n releases kept"; fail=1; }
# The shared pool holds exactly the assets of the kept good releases: old chunks stay
# loadable for open tabs, and nothing from a pruned release lingers.
want="$(for r in "$W/www/releases"/*/; do [ -e "$r/.axiom-ok" ] && ls "$r/assets"; done | sort -u)"
have="$(ls "$W/www/shared/assets" | sort -u)"
[ -n "$want" ] && [ "$want" = "$have" ] && echo "ok   web: shared asset pool = assets of kept releases ($(echo "$have" | wc -l))" || { echo "FAIL web: pool has [$have], want [$want]"; fail=1; }
prev_asset="$(ls -1t "$W/www/releases"/*/.axiom-ok | sed -n 2p | xargs dirname | xargs -I{} ls {}/assets | head -1)"
[ -n "$prev_asset" ] && [ ! -e "$W/www/current/assets/$prev_asset" ] && [ -e "$W/www/shared/assets/$prev_asset" ] && echo "ok   web: the previous release's chunk is still in the pool" || { echo "FAIL web: previous chunk $prev_asset not pooled"; fail=1; }
# ── The 3D exercise demos' data (scripts/exercise-3d-data.sh), from a small stand-in repo ──
L="$T/lib3d"; mkdir -p "$L/data"/{clips,equipment,rigs,skins}; git init -q "$L"
for f in LICENSE data/catalog.json data/clips/a.bin data/equipment/e.bin data/rigs/r.bin data/skins/m.jpg; do echo x > "$L/$f"; done
lib_commit() { git -C "$L" add -A && git -C "$L" -c user.email=t@t -c user.name=t commit -q -m "$1" && git -C "$L" rev-parse HEAD; }
pin() { # library commit → the app's main asks for it
  mkdir -p "$W/src/scripts" "$W/src/packages/agent-ui-core/src"; cp "$HERE/exercise-3d-data.sh" "$W/src/scripts/"
  echo "export const DEMO_COMMIT = '$1';" > "$W/src/packages/agent-ui-core/src/exerciseDemoCatalog.ts"
  (cd "$W/src" && git add -A && git -c user.email=t@t -c user.name=t commit -q -m "pin $1" && git push -q entire HEAD:main && git rev-parse HEAD)
}
DATA="$W/www/shared/assets/exercise-3d"; W3="$WE EXERCISE_3D_REPO=file://$L EXERCISE_3D_MIN_FREE_MB=1"
GOOD="$(lib_commit good)"; S="$(pin "$GOOD")"
check "3d: deploy-web fetches the data"       0 "web deploy complete"     $W3 SSH_ORIGINAL_COMMAND="deploy-web ${S:0:12}" bash "$HERE/deploy.sh"
[ -s "$DATA/$GOOD/clips/a.bin" ] && [ -s "$DATA/$GOOD/LICENSE.txt" ] && [ "$(ls -A "$DATA")" = "$GOOD" ] && echo "ok   3d: data is in the pool with its licence, nothing left over" || { echo "FAIL 3d: pool has $(ls -A "$DATA" 2>&1)"; fail=1; }
check "3d: a second deploy finds it in place" 0 "is in place"             $W3 WEB_FORCE=1 EXERCISE_3D_REPO=file:///nope SSH_ORIGINAL_COMMAND="deploy-web ${S:0:12}" bash "$HERE/deploy.sh"
[ -s "$DATA/$GOOD/clips/a.bin" ] && echo "ok   3d: data survives a deploy" || { echo "FAIL 3d: a deploy removed the data"; fail=1; }
echo '<script>' > "$L/data/clips/x.html"; HTML="$(lib_commit html)"; S="$(pin "$HTML")"
check "3d: a page in the data is refused, the deploy goes on" 0 "unexpected files" $W3 SSH_ORIGINAL_COMMAND="deploy-web ${S:0:12}" bash "$HERE/deploy.sh"
rm "$L/data/clips/x.html"; ln -s /etc/passwd "$L/data/clips/x.bin"; LINK="$(lib_commit link)"; S="$(pin "$LINK")"
check "3d: a link in the data is refused"     0 "unexpected files"        $W3 SSH_ORIGINAL_COMMAND="deploy-web ${S:0:12}" bash "$HERE/deploy.sh"
S="$(pin 0000000000000000000000000000000000000000)"
check "3d: a failed fetch doesn't stop a deploy" 0 "web deploy complete"  $W3 SSH_ORIGINAL_COMMAND="deploy-web ${S:0:12}" bash "$HERE/deploy.sh"
# A server that takes the connection and never answers.
python3 -c 'import socket,sys,time; s=socket.socket(); s.bind(("127.0.0.1",0)); s.listen(); open(sys.argv[1],"w").write(str(s.getsockname()[1])); time.sleep(60)' "$W/port" & STALL=$!
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -s "$W/port" ] && break; sleep 0.3; done
check "3d: a stalled fetch is given up on"    0 "web deploy complete"     $W3 WEB_FORCE=1 EXERCISE_3D_TIMEOUT=2 EXERCISE_3D_REPO="git://127.0.0.1:$(cat "$W/port")/x" SSH_ORIGINAL_COMMAND="deploy-web ${S:0:12}" timeout 40 bash "$HERE/deploy.sh"
kill $STALL 2>/dev/null; wait $STALL 2>/dev/null
check "3d: a full disk is refused"            0 "MB free, not fetching"   $W3 WEB_FORCE=1 EXERCISE_3D_MIN_FREE_MB=999999999 SSH_ORIGINAL_COMMAND="deploy-web ${S:0:12}" bash "$HERE/deploy.sh"
[ "$(ls -A "$DATA")" = "$GOOD" ] && [ "$(git -C "$W/build" rev-parse HEAD)" = "$(cat "$W/www/current/.axiom-sha")" ] && echo "ok   3d: only checked data is served, and the site still updated" || { echo "FAIL 3d: pool has $(ls -A "$DATA")"; fail=1; }
exit $fail
