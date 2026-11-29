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
git fetch --quiet "$REMOTE" "$BRANCH"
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
