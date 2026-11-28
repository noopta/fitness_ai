#!/usr/bin/env bash
# Deploy script — runs on EC2, started over SSH by the Depot CI deploy
# workflow (.depot/workflows/deploy.yml) through a forced-command key, or by
# hand. Idempotent; exits non-zero on any failure so CI shows it.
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
# Schema changes (prisma db push) stay manual: dry-run + row counts first.

set -euo pipefail

REPO_DIR="${REPO_DIR:-/home/ubuntu/fitness_ai_repo}"
BRANCH="${DEPLOY_BRANCH:-main}"
REMOTE="${DEPLOY_REMOTE:-entire}"
export PATH="$HOME/.local/bin:$PATH"   # git-remote-entire helper
# A project service account's token (read-only) keeps deploys independent of
# anyone's personal Entire login. Falls back to the CLI login if absent.
TOKEN_FILE="${ENTIRE_TOKEN_FILE:-$HOME/.config/axiom-deploy/entire-token}"
if [ -z "${ENTIRE_TOKEN:-}" ] && [ -r "$TOKEN_FILE" ]; then export ENTIRE_TOKEN="$(cat "$TOKEN_FILE")"; fi

# Over SSH the forced command sees the client's request here: "deploy <sha>".
WANT="${1:-}"
if [ -z "$WANT" ] && [ -n "${SSH_ORIGINAL_COMMAND:-}" ]; then
  set -- $SSH_ORIGINAL_COMMAND
  [ "${1:-}" = "deploy" ] || { echo "refused: only 'deploy <sha>' is allowed"; exit 2; }
  WANT="${2:-}"
fi
if [ -n "$WANT" ] && ! [[ "$WANT" =~ ^[0-9a-f]{7,40}$ ]]; then echo "refused: not a commit sha"; exit 2; fi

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

echo "── 2/5 npm ci (backend)"
npm ci --no-audit --no-fund

echo "── 3/5 prisma generate"
npx prisma generate

echo "── 4/5 build"
npm run build

echo "── 5/5 systemctl restart fitness-ai.service"
sudo -n systemctl restart fitness-ai.service

# The backend takes ~15-20 s to serve after a restart: poll, don't guess.
for i in $(seq 1 15); do
  if curl -s -o /dev/null -w '%{http_code}' http://localhost:3051/health | grep -q 200; then
    echo "✓ deploy complete — ${HEAD_SHA:0:7} — $(date -u +%FT%TZ)"; exit 0
  fi
  sleep 3
done
echo "ERROR: fitness-ai.service did not come back healthy"
sudo -n journalctl -u fitness-ai.service -n 30 --no-pager
exit 1
