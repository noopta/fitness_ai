#!/usr/bin/env bash
# The data of the 3D exercise demos (about 300 MB of clips, body models and
# equipment), put where nginx serves it:
#   $WEB_ROOT/shared/assets/exercise-3d/<commit>/  →  /assets/exercise-3d/<commit>/
# The commit comes from packages/agent-ui-core/src/exerciseDemoCatalog.ts, so the
# data always fits the code. deploy-web runs this on every deploy; it does nothing
# when the data is there. By hand: bash scripts/exercise-3d-data.sh
#
# Older commits' folders stay, for pages opened before a deploy. The commit comes
# from the web build, not the phone app, so one can be removed by hand a day later.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="${EXERCISE_3D_REPO:-https://github.com/cihataykas/talktofit-3d-exercises}"
POOL="${WEB_ROOT:-/var/www/axiomtraining}/shared/assets/exercise-3d"
COMMIT="$(sed -nE "s/^export const DEMO_COMMIT = '([0-9a-f]{40})';$/\1/p" "$ROOT/packages/agent-ui-core/src/exerciseDemoCatalog.ts")"
[[ "$COMMIT" =~ ^[0-9a-f]{40}$ ]] || { echo "ERROR: no DEMO_COMMIT in exerciseDemoCatalog.ts"; exit 1; }
DEST="$POOL/$COMMIT"
[ -s "$DEST/catalog.json" ] && { echo "3D exercise data ${COMMIT:0:12} is in place"; exit 0; }

mkdir -p "$POOL"
FREE_MB="$(df -Pm "$POOL" | awk 'NR==2 {print $4}')"
[ "$FREE_MB" -ge "${EXERCISE_3D_MIN_FREE_MB:-2000}" ] || { echo "ERROR: only ${FREE_MB} MB free, not fetching the 3D exercise data"; exit 1; }
# On the same disk as the pool, so the last step is one rename.
WORK="$(mktemp -d "$POOL/.fetch.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
echo "fetching 3D exercise data ${COMMIT:0:12}"
git init -q --bare "$WORK/git"
# Asking for the commit by its hash: git checks that the content is exactly it.
git -C "$WORK/git" fetch -q --depth 1 "$SRC" "$COMMIT"
mkdir "$WORK/tree" "$WORK/out"
git -C "$WORK/git" archive "$COMMIT" LICENSE data/catalog.json data/clips data/equipment data/rigs data/skins | tar -x -C "$WORK/tree"
rm -rf "$WORK/git"
mv "$WORK/tree/data"/* "$WORK/out/"; mv "$WORK/tree/LICENSE" "$WORK/out/LICENSE.txt"
# This is someone else's repository served from our own site: only plain data
# files. A page or script would run as ours, and a link could point anywhere.
BAD="$(find "$WORK/out" ! -type d ! \( -type f \( -name '*.bin' -o -name '*.json' -o -name '*.jpg' -o -name '*.txt' \) \) | head -3)"
[ -z "$BAD" ] || { echo "ERROR: unexpected files in the 3D exercise data: $BAD"; exit 1; }
[ -s "$WORK/out/catalog.json" ] || { echo "ERROR: the 3D exercise data has no catalog.json"; exit 1; }
chmod -R u=rwX,go=rX "$WORK/out"
rm -rf "$DEST" && mv "$WORK/out" "$DEST"
echo "3D exercise data ${COMMIT:0:12} is in place ($(du -sm "$DEST" | cut -f1) MB)"
