#!/usr/bin/env bash
# One-time setup: CI/CD for the Entire repo et/axiom-training/axiom on Depot CI.
# Run on the EC2 box as ubuntu, interactively. Each step is idempotent and
# says what it did. Steps 1-2 happen in a browser first (see below).
#
# BEFORE RUNNING (browser, ~5 min):
#   1. Sign up at https://depot.dev and create an org.
#   2. Depot → Settings → Depot CI → General → Connections → "Connect Entire",
#      install the Depot plugin on the Entire project "axiom-training".
#      Verify the project shows "Connected through Entire".
#   3. Have an Expo access token ready (expo.dev → Account → Access tokens).
#
# AFTER IT FINISHES: push any branch to `entire`; CI runs on Depot and the
# result shows on the commit in Entire. Then make "CI" a required check in
# Entire → repo Settings → Gates (only settable in the web UI today).

set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
REPO=/et/axiom-training/axiom
SA=axiom-training/prod-deployer
CONF="$HOME/.config/axiom-deploy"
DEPLOY="/home/ubuntu/fitness_ai_repo/scripts/deploy.sh"
say() { printf '\n── %s\n' "$*"; }

say "1/7 Depot CLI"
command -v depot >/dev/null || curl -L https://depot.dev/install-cli.sh | sh
depot --version
depot login            # browser or token prompt
depot org list
read -rp "Depot org id to use: " ORG && depot org switch "$ORG"
depot ci migrate preflight --forge=entire   # confirms the Entire connection covers this repo

say "2/7 Entire service account for prod deploys (read-only)"
entire service-account get "$SA" >/dev/null 2>&1 || entire service-account create axiom-training prod-deployer
entire service-account grant "$SA" --repo axiom --role reader
mkdir -p "$CONF" && chmod 700 "$CONF"
if [ ! -s "$CONF/entire-token" ]; then
  umask 077; entire service-account secret create "$SA" --expires-in-days 365 > "$CONF/entire-token"
fi
ENTIRE_TOKEN="$(cat "$CONF/entire-token")" git -C /home/ubuntu/fitness_ai_repo fetch --dry-run entire main && echo "✓ deployer token can fetch main"
echo "   Token expires in 365 days: re-run step 2 after deleting $CONF/entire-token to rotate."

say "3/7 Deploy key: may run deploy.sh and nothing else"
if [ ! -f "$CONF/depot_deploy_ed25519" ]; then
  ssh-keygen -q -t ed25519 -N '' -C depot-ci-deploy@fitness-ai -f "$CONF/depot_deploy_ed25519"
fi
PUB="$(cat "$CONF/depot_deploy_ed25519.pub")"
LINE="command=\"$DEPLOY\",restrict $PUB"
grep -qF "$PUB" ~/.ssh/authorized_keys || { cp ~/.ssh/authorized_keys ~/.ssh/authorized_keys.bak-$(date +%s); echo "$LINE" >> ~/.ssh/authorized_keys; }
echo "✓ forced-command key installed"

say "4/7 Depot secrets"
TOKEN=$(curl -s -X PUT http://169.254.169.254/latest/api/token -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')
HOST=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/public-ipv4)
printf '%s' "$HOST"   | depot ci secrets add DEPLOY_SSH_HOST
printf '%s' ubuntu    | depot ci secrets add DEPLOY_SSH_USER
ssh-keyscan -t ed25519 "$HOST" 2>/dev/null | depot ci secrets add DEPLOY_SSH_KNOWN_HOSTS
depot ci secrets add DEPLOY_SSH_PRIVATE_KEY < "$CONF/depot_deploy_ed25519"
read -rsp "Expo access token (input hidden): " EXPO && echo && printf '%s' "$EXPO" | depot ci secrets add EXPO_TOKEN
unset EXPO

say "5/7 Protect main: it moves only through an Entire trail merge"
entire repo protection add "$REPO" main --server-side-merge-only
# dev deploys to the dev API on the prod host and backport/* publish OTAs: merge-only too (audit run-1, D/E).
entire repo protection add "$REPO" dev --server-side-merge-only
entire repo protection add "$REPO" "backport/*" --server-side-merge-only

say "6/7 Entire security-review agent on every trail (free credit)"
entire project agent add security-review --project et/axiom-training || echo "   (already added, or add it in Entire → Agents)"

say "7/7 Done. Next:"
cat <<'NEXT'
  - Entire → axiom → Settings → Gates: require the CI checks
    (Backend, Mobile, Frontend, Deploy script guards, Security) and the
    security-review agent's signal before merge.
  - Push a branch to `entire`, then: depot ci run list
  - Once a Depot run is green, delete .github/workflows/ (GitHub no longer
    receives pushes) and remove the GitHub deploy key from authorized_keys
    (comment: github-actions-deploy@fitness-ai).
  - Replit (web) still pulls from GitHub: repoint it with
    git remote set-url origin <Entire clone URL> in the Replit shell,
    using an Entire service-account secret as ENTIRE_TOKEN.
NEXT
