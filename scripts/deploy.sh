#!/usr/bin/env bash
# Deploy script — runs on EC2, started over SSH by the Depot CI deploy
# workflow (.depot/workflows/deploy.yml) through a forced-command key, or by
# hand: `scripts/deploy.sh [deploy|deploy-dev] [sha]`. Idempotent; exits non-zero on any failure so CI shows it.
#
# Source of truth is the Entire repo (remote `entire`), not GitHub.
#
# Order of operations is deliberate:
#   1. Fetch main FIRST and check the requested commit IS main's head, so a
#      stale or forged request can't roll prod to another commit.
#   2. npm ci so a removed/added package can't leave a stale node_modules.
#   3. prisma generate so any schema changes regenerate the client.
#   4. Build BEFORE restart — if build fails we keep the old process alive.
#   5. systemctl restart last; only happens when everything else succeeded.
# Prod schema changes (prisma db push) stay manual: dry-run + row counts first.
# The dev sandbox follows its branch's schema automatically.

set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"   # git-remote-entire helper
# A project service account's token (read-only) keeps deploys independent of
# anyone's personal Entire login. Falls back to the CLI login if absent.
TOKEN_FILE="${ENTIRE_TOKEN_FILE:-$HOME/.config/axiom-deploy/entire-token}"
if [ -z "${ENTIRE_TOKEN:-}" ] && [ -r "$TOKEN_FILE" ]; then export ENTIRE_TOKEN="$(cat "$TOKEN_FILE")"; fi

# Over SSH the forced command sees the client's request here:
#   "deploy <sha>"      prod: main → /home/ubuntu/fitness_ai_repo, fitness-ai.service
#   "deploy-dev <sha>"  dev:  dev  → /home/ubuntu/axiom-dev,       fitness-ai-dev.service
#   "deploy-web <sha>"  web:  main → frontend-v2 built in /home/ubuntu/axiom-web,
#                       served by nginx from /var/www/axiomtraining/current (axiomtraining.io)
# By hand only: "web-rollback" points the site back at the previous release.
VERB="deploy"; WANT="${1:-}"
if [ -z "$WANT" ] && [ -n "${SSH_ORIGINAL_COMMAND:-}" ]; then
  # Split on spaces without glob expansion (a "*" in the request must stay a literal).
  set -f; set -- $SSH_ORIGINAL_COMMAND; set +f
  case "${1:-}" in deploy|deploy-dev|deploy-web) VERB="$1" ;; *) echo "refused: only 'deploy <sha>', 'deploy-dev <sha>' or 'deploy-web <sha>' is allowed"; exit 2 ;; esac
  WANT="${2:-}"
elif [ "${1:-}" = "deploy" ] || [ "${1:-}" = "deploy-dev" ] || [ "${1:-}" = "deploy-web" ] || [ "${1:-}" = "web-rollback" ]; then
  VERB="$1"; WANT="${2:-}"
fi
if [ -n "$WANT" ] && ! [[ "$WANT" =~ ^[0-9a-f]{7,40}$ ]]; then echo "refused: not a commit sha"; exit 2; fi

# ── Dev lane as its own user ─────────────────────────────────────────────────
# Dev-branch code is less reviewed than main, so when DEV_RUN_AS names a
# separate unprivileged user (scripts/dev-user-setup.sh creates one), the
# fetch, npm ci, prisma and build run as that user, who can't read prod's
# .env or database. This process only restarts the service afterwards.
# Set it in /etc/axiom/deploy.conf (root-owned, not group/world-writable;
# read as KEY=value lines, never sourced) or in the environment.
DEPLOY_CONF="${DEPLOY_CONF:-/etc/axiom/deploy.conf}"
conf_get() { grep -E "^$1=[A-Za-z0-9_./-]*$" "$DEPLOY_CONF" 2>/dev/null | tail -1 | cut -d= -f2-; }
if [ -f "$DEPLOY_CONF" ] && [ "$(stat -c '%u' "$DEPLOY_CONF")" = 0 ] && [ $(( 0$(stat -c '%a' "$DEPLOY_CONF") & 022 )) = 0 ]; then
  DEV_RUN_AS="${DEV_RUN_AS:-$(conf_get DEV_RUN_AS)}"; DEV_REPO_DIR="${DEV_REPO_DIR:-$(conf_get DEV_REPO_DIR)}"
fi
DEV_RUN_AS="${DEV_RUN_AS:-}"
if [ "$VERB" = "deploy-dev" ] && [ -n "$DEV_RUN_AS" ] && [ -z "${AXIOM_DEV_CHILD:-}" ]; then
  [[ "$DEV_RUN_AS" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] || { echo "refused: DEV_RUN_AS is not a user name"; exit 3; }
  if [ "$DEV_RUN_AS" = root ] || [ "$DEV_RUN_AS" = "$(id -un)" ]; then echo "refused: DEV_RUN_AS must be a separate unprivileged user, not $DEV_RUN_AS"; exit 3; fi
  DEV_DIR="${DEV_REPO_DIR:-/srv/axiom-dev}"
  # The dev user never holds Entire credentials: this (deploy) user fetches the
  # dev branch into a local mirror the dev user can read, and the build fetches
  # from that path. scripts/dev-user-setup.sh creates the mirror.
  MIRROR="${DEV_MIRROR:-/srv/axiom-dev-mirror.git}"
  [ -d "$MIRROR" ] && [ -w "$MIRROR" ] || { echo "refused: no writable dev mirror at $MIRROR (run scripts/dev-user-setup.sh)"; exit 3; }
  SRC_URL="${DEV_MIRROR_SOURCE:-$(git -C "$(dirname "${BASH_SOURCE[0]}")/.." remote get-url "${DEPLOY_REMOTE:-entire}")}"
  echo "── dev mirror: fetch dev into $MIRROR"
  git -C "$MIRROR" fetch --quiet "$SRC_URL" "+refs/heads/dev:refs/heads/dev"
  echo "── dev build as $DEV_RUN_AS in $DEV_DIR"
  # This same script, fed on stdin: the dev user can't read this checkout.
  out="$(${DEPLOY_SUDO:-sudo} -n -u "$DEV_RUN_AS" -H env AXIOM_DEV_CHILD=1 DEV_REPO_DIR="$DEV_DIR" DEPLOY_REMOTE="$MIRROR" \
        PATH="/usr/local/bin:/usr/bin:/bin" bash -s -- deploy-dev "$WANT" < "${BASH_SOURCE[0]}" 2>&1)" && rc=0 || rc=$?
  printf '%s\n' "$out"
  [ "$rc" = 0 ] || exit "$rc"
  case "$out" in *"built, restart pending"*) ;; *) exit 0 ;; esac   # skipped (stale request): nothing to restart
  echo "── 5/5 systemctl restart fitness-ai-dev.service"
  sudo -n systemctl restart fitness-ai-dev.service
  for i in $(seq 1 15); do
    if curl -s -o /dev/null -w '%{http_code}' http://localhost:3052/health | grep -q 200; then echo "✓ deploy complete (dev, as $DEV_RUN_AS) — $(date -u +%FT%TZ)"; exit 0; fi
    sleep 3
  done
  echo "ERROR: fitness-ai-dev.service did not come back healthy"; exit 1
fi
# ── The web app (axiomtraining.io) ──────────────────────────────────────────
# Static files only (Replit's deploy was static too): build frontend-v2 in its
# own checkout, copy dist/public into a release folder, then switch the
# `current` symlink in one rename, so nginx never serves half a deploy. The
# previous releases stay for web-rollback. No nginx reload is needed.
WEB_ROOT="${WEB_ROOT:-/var/www/axiomtraining}"
WEB_HOST="${WEB_HOST:-axiomtraining.io}"
web_switch() { # release dir → current, atomically
  ln -sfn "$1" "$WEB_ROOT/current.tmp" && mv -Tf "$WEB_ROOT/current.tmp" "$WEB_ROOT/current"
}
web_smoke() { # the shell and one of its hashed assets, through nginx on this box
  [ "${WEB_SMOKE:-1}" = 0 ] && { echo "   smoke check skipped (WEB_SMOKE=0)"; return 0; }
  local html asset
  html="$(curl -sk --max-time 10 --resolve "$WEB_HOST:443:127.0.0.1" "https://$WEB_HOST/" || true)"
  asset="$(printf '%s' "$html" | grep -oE '/assets/[^"]+\.js' | head -1 || true)"
  [ -n "$asset" ] && [ "$asset" = "$1" ] \
    && [ "$(curl -sk -o /dev/null -w '%{http_code}' --max-time 10 --resolve "$WEB_HOST:443:127.0.0.1" "https://$WEB_HOST$asset")" = 200 ]
}
# Hashed assets of every kept good release, hard-linked into one pool that nginx
# falls back to (location /assets/), so a tab opened before a deploy can still
# load a chunk the new build renamed. A pooled file whose only link left is the
# pool's own (its releases were pruned) is dropped, then the pool is refilled
# from the releases still kept. Hard links only: no extra disk. exercise-3d/ is
# not from a release (scripts/exercise-3d-data.sh puts it there) and stays.
web_shared_assets() {
  local pool="$WEB_ROOT/shared/assets" rel
  mkdir -p "$pool"
  find "$pool" -type f -links 1 ! -path "$pool/exercise-3d/*" -delete 2>/dev/null || true
  for rel in "$WEB_ROOT"/releases/*/; do
    [ -e "$rel/.axiom-ok" ] && [ -d "$rel/assets" ] || continue
    { cp -lR --update=none "$rel/assets/." "$pool/" 2>/dev/null || cp -lnR "$rel/assets/." "$pool/" 2>/dev/null; } || echo "   warning: could not link $(basename "$rel") assets into the pool"
  done
}
if [ "$VERB" = "web-rollback" ]; then
  # Only releases that passed their smoke check carry .axiom-ok; newest first by when they passed.
  cur="$(readlink -f "$WEB_ROOT/current" 2>/dev/null || true)"
  prev="$(ls -1t "$WEB_ROOT"/releases/*/.axiom-ok 2>/dev/null | xargs -r -n1 dirname | grep -vxF "$cur" | head -1 || true)"
  [ -n "$prev" ] || { echo "no earlier good release to roll back to"; exit 1; }
  web_switch "$prev"; echo "✓ web rolled back to $(basename "$prev") (was $(basename "${cur:-none}"))"; exit 0
fi
if [ "$VERB" = "deploy-web" ]; then
  WEB_DIR="${WEB_DIR:-/home/ubuntu/axiom-web}"; REMOTE="${DEPLOY_REMOTE:-entire}"
  [ -e "$WEB_DIR/.git" ] || { echo "refused: no build checkout at $WEB_DIR (run scripts/web-host-setup.sh)"; exit 3; }
  [ -d "$WEB_ROOT/releases" ] && [ -w "$WEB_ROOT/releases" ] || { echo "refused: $WEB_ROOT/releases missing or not writable (run scripts/web-host-setup.sh)"; exit 3; }
  exec 9>"${WEB_LOCK:-/tmp/axiom-deploy-web.lock}"; flock -w 900 9 || { echo "another web deploy is still running"; exit 1; }
  cd "$WEB_DIR"
  echo "── web 1/4 git fetch $REMOTE/main"
  git fetch --quiet "$REMOTE" main
  HEAD_SHA="$(git rev-parse FETCH_HEAD)"
  if [ -n "$WANT" ] && [[ "$HEAD_SHA" != "$WANT"* ]]; then
    echo "skip: requested $WANT but $REMOTE/main is now $HEAD_SHA (a newer push will deploy itself)"; exit 0
  fi
  git checkout --quiet --force --detach "$HEAD_SHA"
  # The 3D exercise demos' data, before the pages that ask for it. Without it the
  # app and the site show the video instead, so a failed fetch doesn't stop a deploy.
  if [ -f scripts/exercise-3d-data.sh ]; then
    # A stalled download must not hold the deploy lock either.
    WEB_ROOT="$WEB_ROOT" GIT_TERMINAL_PROMPT=0 timeout "${EXERCISE_3D_TIMEOUT:-600}" bash scripts/exercise-3d-data.sh || echo "   warning: 3D exercise data not updated (demos fall back to video)"
  fi
  # Everything the build reads: the app, and what its aliases and the page
  # renderer pull from outside it (frontend-v2/vite.config.ts: @axiom/* →
  # packages/, @assets → attached_assets/; script/render-pages.tsx → src/content/geo/, and the old content/).
  # Skip the build only when none of them changed.
  WEB_INPUTS="frontend-v2 packages attached_assets src content"
  TREE="$(for d in $WEB_INPUTS; do printf '%s=%s;' "$d" "$(git rev-parse "HEAD:$d" 2>/dev/null || echo none)"; done)"
  if [ "${WEB_FORCE:-0}" != 1 ] && [ "$(cat "$WEB_ROOT/current/.axiom-tree" 2>/dev/null)" = "$TREE" ]; then
    echo "skip: web unchanged since $(cat "$WEB_ROOT/current/.axiom-sha" 2>/dev/null | cut -c1-7)"; exit 0
  fi
  cd frontend-v2
  echo "── web 2/4 npm ci (when the lockfile changed)"
  LOCKSUM="$(sha256sum package-lock.json | cut -d' ' -f1)"
  if [ ! -d node_modules ] || [ "$(cat node_modules/.axiom-lock 2>/dev/null)" != "$LOCKSUM" ]; then
    npm ci --no-audit --no-fund
    echo "$LOCKSUM" > node_modules/.axiom-lock
  else echo "   lockfile unchanged, kept node_modules"; fi
  echo "── web 3/4 vite build (low priority, capped heap)"
  rm -rf dist/public
  nice -n 10 env NODE_OPTIONS="--max-old-space-size=${WEB_BUILD_HEAP_MB:-2048}" npx vite build
  [ -s dist/public/index.html ] || { echo "ERROR: build wrote no index.html"; exit 1; }
  # Public app routes → <route>/index.html with their own head and text (crawlers and
  # AI engines don't run the app); the plain shell is kept as app-shell.html.
  if [ -f script/prerender-routes.tsx ]; then nice -n 10 npx tsx script/prerender-routes.tsx; fi
  # Static content pages (src/content/geo/*.md → <slug>/index.html, plain HTML for crawlers).
  if [ -f script/render-pages.tsx ]; then npx tsx script/render-pages.tsx; fi
  ASSET="$(grep -oE '/assets/[^"]+\.js' dist/public/index.html | head -1 || true)"
  [ -n "$ASSET" ] && [ -s "dist/public$ASSET" ] || { echo "ERROR: index.html points at a script the build didn't write"; exit 1; }
  echo "── web 4/4 release ${HEAD_SHA:0:12}"
  REL="$WEB_ROOT/releases/${HEAD_SHA:0:12}"
  # A rebuild of a commit that already has a release gets its own folder: never
  # overwrite what nginx serves, or an earlier good release that rollback relies on.
  [ -e "$REL" ] && REL="$REL-$(date -u +%Y%m%d%H%M%S)-$$"
  rm -rf "$REL.tmp" && cp -a dist/public "$REL.tmp"
  printf '%s\n' "$TREE" > "$REL.tmp/.axiom-tree"; printf '%s\n' "$HEAD_SHA" > "$REL.tmp/.axiom-sha"
  rm -rf "$REL" && mv "$REL.tmp" "$REL"
  PREV="$(readlink -f "$WEB_ROOT/current" 2>/dev/null || true)"
  web_switch "$REL"
  if ! web_smoke "$ASSET"; then
    echo "ERROR: $WEB_HOST did not serve the new release"
    if [ -n "$PREV" ] && [ -d "$PREV" ]; then web_switch "$PREV"; echo "   rolled back to $(basename "$PREV")"; fi
    # A release that failed its check never stays around to be picked by web-rollback.
    [ "$(readlink -f "$WEB_ROOT/current" 2>/dev/null)" = "$REL" ] || rm -rf "$REL"
    exit 1
  fi
  touch "$REL/.axiom-ok"
  # Keep the five newest releases (and whatever is current).
  CUR="$(readlink -f "$WEB_ROOT/current")"
  ls -1dt "$WEB_ROOT"/releases/*/ | sed 's#/$##' | tail -n +6 | while read -r old; do [ "$old" = "$CUR" ] || rm -rf "$old"; done
  web_shared_assets
  echo "✓ web deploy complete — ${HEAD_SHA:0:7} — $(date -u +%FT%TZ)"; exit 0
fi

if [ "$VERB" = "deploy-dev" ]; then
  REPO_DIR="${DEV_REPO_DIR:-/home/ubuntu/axiom-dev}"; BRANCH="dev"; SERVICE="fitness-ai-dev.service"
  PORT=3052; WANT_ENV=development; ENV_FILE="${ENV_FILE:-$REPO_DIR/backend/.env.development}"
else
  REPO_DIR="${REPO_DIR:-/home/ubuntu/fitness_ai_repo}"; BRANCH="${DEPLOY_BRANCH:-main}"; SERVICE="fitness-ai.service"
  PORT=3051; WANT_ENV=production; ENV_FILE="${ENV_FILE:-$REPO_DIR/backend/.env}"
fi
REMOTE="${DEPLOY_REMOTE:-entire}"

cd "$REPO_DIR"

echo "── 1/5 git fetch $REMOTE/$BRANCH"
if [ -n "${AXIOM_DEV_CHILD:-}" ] && [ -d "$REMOTE" ]; then
  # The dev mirror belongs to the deploy user: trust that one path for this fetch.
  git -c safe.directory="$REMOTE" fetch --quiet "$REMOTE" "$BRANCH"
else
  git fetch --quiet "$REMOTE" "$BRANCH"
fi
HEAD_SHA="$(git rev-parse FETCH_HEAD)"
if [ -n "$WANT" ] && [[ "$HEAD_SHA" != "$WANT"* ]]; then
  echo "skip: requested $WANT but $REMOTE/$BRANCH is now $HEAD_SHA (a newer push will deploy itself)"
  exit 0
fi
git reset --hard "$HEAD_SHA"

cd "$REPO_DIR/backend"

# The env file must resolve to the target's APP_ENV (src/config/runtime.ts).
# Prod with APP_ENV=development would stop its schedulers and email/push;
# dev with production settings would run payouts and message real users.
if [ "$WANT_ENV" = production ]; then
  if ! grep -qE '^(APP_ENV|NODE_ENV)=production\s*$' "$ENV_FILE" 2>/dev/null \
     || grep -qE '^APP_ENV=(development|test)' "$ENV_FILE" \
     || grep -qE '^(BACKGROUND_JOBS|OUTBOUND_MESSAGING)=(off|0|false)' "$ENV_FILE"; then
    echo "refused: $ENV_FILE does not resolve to production with jobs and messaging on"; exit 3
  fi
else
  if ! grep -qE '^APP_ENV=development\s*$' "$ENV_FILE" 2>/dev/null \
     || ! grep -qE '^BACKGROUND_JOBS=off\s*$' "$ENV_FILE" \
     || ! grep -qE '^OUTBOUND_MESSAGING=off\s*$' "$ENV_FILE"; then
    echo "refused: $ENV_FILE is not a development env with jobs and messaging off"; exit 3
  fi
fi

echo "── 2/5 npm ci (backend)"
npm ci --no-audit --no-fund

echo "── 3/5 prisma generate"
npx prisma generate
if [ "$WANT_ENV" = development ]; then
  # Dev only: the sandbox db follows the branch's schema. Prod schema changes
  # stay manual (migrate diff dry-run + row counts first).
  echo "   dev: prisma db push (sandbox)"
  set -a; . "$ENV_FILE"; set +a
  # Drop runtime-managed FTS5 virtual tables before prisma db push so Prisma
  # doesn't fail trying to drop FTS5 shadow tables (*_config/*_data); ensureFtsReady()
  # recreates and backfills them automatically on boot.
  if [ -n "${DATABASE_URL:-}" ]; then
    DB_PATH="${DATABASE_URL#file:}"
    [[ "$DB_PATH" != /* ]] && DB_PATH="$REPO_DIR/backend/prisma/$DB_PATH"
    if [ -f "$DB_PATH" ] && command -v sqlite3 >/dev/null 2>&1; then
      # Triggers first: a trigger left pointing at a dropped table makes every
      # insert into AgentMessage / AgentMemoryFact / FeedItem fail until the
      # app recreates the table, and Prisma still tries to drop the shadow tables.
      sqlite3 "$DB_PATH" "$(for t in agent_message agent_memory_fact feed_item; do for k in ai ad au; do printf 'DROP TRIGGER IF EXISTS %s_fts_%s; ' "$t" "$k"; done; done)DROP TABLE IF EXISTS AgentMessageFts; DROP TABLE IF EXISTS AgentMemoryFactFts; DROP TABLE IF EXISTS FeedItemFts;" \
        || echo "   warning: could not drop the FTS tables; prisma db push may fail"
    fi
  fi
  npx prisma db push --skip-generate --accept-data-loss
fi

echo "── 4/5 build"
npm run build

if [ -n "${AXIOM_DEV_CHILD:-}" ]; then echo "built, restart pending — ${HEAD_SHA:0:7}"; exit 0; fi

echo "── 5/5 systemctl restart $SERVICE"
sudo -n systemctl restart "$SERVICE"

# The backend takes ~15-20 s to serve after a restart: poll, don't guess.
for i in $(seq 1 15); do
  if curl -s -o /dev/null -w '%{http_code}' http://localhost:$PORT/health | grep -q 200; then
    echo "✓ deploy complete — ${HEAD_SHA:0:7} — $(date -u +%FT%TZ)"; exit 0
  fi
  sleep 3
done
echo "ERROR: $SERVICE did not come back healthy"
sudo -n journalctl -u "$SERVICE" -n 30 --no-pager
exit 1
