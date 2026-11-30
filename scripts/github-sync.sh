#!/usr/bin/env bash
# Keep GitHub's main (noopta/fitness_ai, which Jam reads) equal to Entire's main.
# Entire is the source of truth and doesn't push to GitHub itself.
#
#   bash scripts/github-sync.sh        # by hand, or every few minutes from axiom-github-sync.timer
#
# Safe by construction:
# - Runs from its own bare clone with no git hooks, so Entire's checkpoint
#   hooks (which upload agent transcripts on push) never run here.
# - Fast-forward only: if GitHub's main has a commit Entire's doesn't, it
#   refuses and changes nothing (exit 2).
# - Refuses while Entire's main has an active GitHub Actions workflow
#   (.github/workflows/*.yml|yaml) (exit 3): those used to deploy prod and
#   publish OTAs on every push, and CI/CD now runs on Depot.
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"   # git-remote-entire
SYNC_DIR="${SYNC_DIR:-$HOME/axiom-github-sync.git}"
ENTIRE_URL="${ENTIRE_URL:-entire://aws-us-east-2.entire.io/et/axiom-training/axiom}"
GITHUB_URL="${GITHUB_URL:-https://github.com/noopta/fitness_ai.git}"
BRANCH="${SYNC_BRANCH:-main}"

[ -d "$SYNC_DIR" ] || git init -q --bare "$SYNC_DIR"
cd "$SYNC_DIR"
# No hooks here, ever: a hook could upload transcripts or run anything on push.
find hooks -type f ! -name '*.sample' -delete 2>/dev/null || true
git config core.hooksPath /dev/null

git fetch -q "$ENTIRE_URL" "+refs/heads/$BRANCH:refs/sync/entire"
git fetch -q "$GITHUB_URL" "+refs/heads/$BRANCH:refs/sync/github" 2>/dev/null || true
E="$(git rev-parse refs/sync/entire)"
G="$(git rev-parse -q --verify refs/sync/github || true)"

if [ "$E" = "$G" ]; then echo "up to date: $BRANCH at ${E:0:7}"; exit 0; fi
if [ -n "$G" ] && ! git merge-base --is-ancestor "$G" "$E"; then
  echo "refused: GitHub $BRANCH (${G:0:7}) has commits Entire's (${E:0:7}) doesn't; resolve by hand"; exit 2
fi
active="$(git ls-tree --name-only "$E" .github/workflows/ 2>/dev/null | grep -E '\.ya?ml$' || true)"
if [ -n "$active" ]; then
  echo "refused: Entire's $BRANCH has active GitHub workflows, which would deploy/publish on push: $(echo "$active" | tr '\n' ' ')"; exit 3
fi
git push -q "$GITHUB_URL" "$E:refs/heads/$BRANCH"
echo "✓ GitHub $BRANCH: ${G:0:7} → ${E:0:7}"
