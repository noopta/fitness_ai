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
VERB="deploy"; WANT="${1:-}"
if [ -z "$WANT" ] && [ -n "${SSH_ORIGINAL_COMMAND:-}" ]; then
  # Split on spaces without glob expansion (a "*" in the request must stay a literal).
  set -f; set -- $SSH_ORIGINAL_COMMAND; set +f
  case "${1:-}" in deploy|deploy-dev) VERB="$1" ;; *) echo "refused: only 'deploy <sha>' or 'deploy-dev <sha>' is allowed"; exit 2 ;; esac
  WANT="${2:-}"
elif [ "${1:-}" = "deploy" ] || [ "${1:-}" = "deploy-dev" ]; then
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
