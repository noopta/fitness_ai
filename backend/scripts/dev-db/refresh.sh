#!/usr/bin/env bash
# Refresh the dev API's database: an online copy of prod, scrubbed
# (scrub-rules.sql), verified (verify.sql), plus one known dev login.
# Prod is only read, through SQLite's backup API (safe with WAL, no lock held
# for long). Nothing is swapped in unless verification is clean.
#
#   scripts/dev-db/refresh.sh [prod.db] [out.db]
# defaults: /home/ubuntu/fitness_ai_repo/backend/prisma/dev.db → /home/ubuntu/axiom-dev/backend/prisma/dev-sandbox.db
# (Prisma resolves file:./dev-sandbox.db relative to prisma/, like prod's file:./dev.db)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PROD="${1:-/home/ubuntu/fitness_ai_repo/backend/prisma/dev.db}"
# Same destination as deploy-dev: DEV_REPO_DIR and DEV_RUN_AS from the root-owned
# /etc/axiom/deploy.conf (scripts/dev-user-setup.sh writes it), else the default checkout.
DEPLOY_CONF="${DEPLOY_CONF:-/etc/axiom/deploy.conf}"
conf_get() { grep -E "^$1=[A-Za-z0-9_./-]*$" "$DEPLOY_CONF" 2>/dev/null | tail -1 | cut -d= -f2-; }
if [ -f "$DEPLOY_CONF" ] && [ "$(stat -c '%u' "$DEPLOY_CONF")" = 0 ] && [ $(( 0$(stat -c '%a' "$DEPLOY_CONF") & 022 )) = 0 ]; then
  DEV_REPO_DIR="${DEV_REPO_DIR:-$(conf_get DEV_REPO_DIR)}"; DEV_RUN_AS="${DEV_RUN_AS:-$(conf_get DEV_RUN_AS)}"
fi
OUT="${2:-${DEV_REPO_DIR:-/home/ubuntu/axiom-dev}/backend/prisma/dev-sandbox.db}"
LOGIN_FILE="${DEV_LOGIN_FILE:-$HOME/.config/axiom-dev/dev-login}"
SERVICE="${DEV_SERVICE:-fitness-ai-dev.service}"
SYSTEMCTL="${DEV_SYSTEMCTL:-sudo -n systemctl}"   # tests stub this
BACKEND="$(cd "$HERE/../.." && pwd)"
[ -f "$PROD" ] || { echo "no prod db at $PROD"; exit 1; }
[ "$(readlink -f "$PROD")" != "$(readlink -f "$OUT")" ] || { echo "refused: output is the prod db"; exit 2; }

TMP="$(mktemp "${OUT}.tmp.XXXXXX")"
mkdir -p "$(dirname "$LOGIN_FILE")" && chmod 700 "$(dirname "$LOGIN_FILE")"
# The new login stays in a temp file until the copy is verified and swapped in:
# a refused refresh keeps the old copy AND the password that works with it.
LOGIN_TMP="$(mktemp "${LOGIN_FILE}.new.XXXXXX")"
trap 'rm -f "$TMP" "$TMP-wal" "$TMP-shm" "$LOGIN_TMP"' EXIT
echo "── copy (online backup)"
sqlite3 "$PROD" ".timeout 10000" ".backup '$TMP'"

echo "── scrub"
applied=0; skipped=0
while IFS= read -r stmt; do
  if err="$(sqlite3 -bail "$TMP" "$stmt" 2>&1)"; then applied=$((applied+1))
  elif [[ "$err" == *"no such table"* || "$err" == *"no such column"* ]]; then skipped=$((skipped+1)); echo "   skip (schema): ${err#Error: }"
  else echo "scrub failed: $err"; exit 1; fi
done < <(grep -vE '^\s*(--|$)' "$HERE/scrub-rules.sql")
echo "   $applied rules applied, $skipped skipped"

echo "── dev login"
# Keep the password already chosen for the dev login (DEV_LOGIN_PASSWORD, else the login file), else a random one.
PASS="${DEV_LOGIN_PASSWORD:-$(sed -n 's/^password=//p' "$LOGIN_FILE" 2>/dev/null || true)}"
[ -n "$PASS" ] || PASS="$(head -c 18 /dev/urandom | base64 | tr -d '/+=' | head -c 20)"
HASH="$(cd "$BACKEND" && PASS="$PASS" node -e "process.stdout.write(require('bcryptjs').hashSync(process.env.PASS, 12))")"
sqlite3 "$TMP" "DELETE FROM User WHERE email = 'dev@axiom.local';
  INSERT INTO User (id, email, name, username, hashedPassword, emailVerified, tier, timezone)
  VALUES ('dev-00000000-0000-4000-8000-000000000001', 'dev@axiom.local', 'Dev Login', 'devlogin', '$HASH', 1, 'pro', 'America/Toronto');"
( umask 077; printf 'email=dev@axiom.local\npassword=%s\n' "$PASS" > "$LOGIN_TMP" )

echo "── verify"
problems=""
while IFS= read -r q; do
  if r="$(sqlite3 -bail "$TMP" "$q" 2>&1)"; then problems+="$r"
  elif [[ "$r" != *"no such table"* && "$r" != *"no such column"* ]]; then problems+="$r"$'\n'; fi
done < <(grep -vE '^\s*(--|$)' "$HERE/verify.sql")
if [ -n "$problems" ]; then echo "refused, scrub incomplete:"; echo "$problems"; exit 1; fi
# Last net, over every table and column: no address at a real mail domain
# survives (free-text fields included). Counts only, nothing printed.
# Reference text (textbook and podcast chunks) quotes publishers' addresses: not people.
email_leaks() { # distinct real-looking addresses left in a db; grep finding none is fine
  # Any address at any domain counts (.edu, .gov, .info, new TLDs…), except
  # the dev, placeholder and reserved ones, and file names like logo@2x.png.
  set +o pipefail
  sqlite3 "$1" .dump \
    | grep -vE '^INSERT INTO "?(KnowledgeChunk|PodcastChunk)"? ' \
    | grep -oiE '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}\b' \
    | grep -viE '@(dev\.invalid|axiom\.local|axiomtraining\.io|example\.(com|org|net))$|\.(invalid|test|example|localhost)$' \
    | grep -viE '\.(png|jpe?g|gif|webp|svg|ico|js|mjs|css|json|map|mp4|mov|webm|pdf|txt|html?)$' \
    | sort -u | wc -l
}
leaks="$(email_leaks "$TMP")"
if [ "$leaks" != 0 ]; then echo "refused: $leaks distinct real-looking email addresses remain (find them: sqlite3 <copy> .dump | grep -oE '[^ ]+@[^ ]+')"; exit 1; fi
sqlite3 "$TMP" "PRAGMA integrity_check;" | grep -qx ok || { echo "integrity check failed"; exit 1; }
sqlite3 "$TMP" "VACUUM;"

# Swap with the dev API stopped: it runs SQLite in WAL mode, and replacing the
# file under open connections (or next to the old -wal/-shm) can replay the
# old journal into the new copy. If anything fails after the stop, the trap
# starts the service again on whatever file is in place.
was_running=0
if $SYSTEMCTL is-active --quiet "$SERVICE" 2>/dev/null; then
  was_running=1
  echo "── stop $SERVICE for the swap"
  $SYSTEMCTL stop "$SERVICE"
  trap 'rm -f "$TMP" "$TMP-wal" "$TMP-shm" "$LOGIN_TMP"; $SYSTEMCTL start "$SERVICE" || true' EXIT
fi
rm -f "$OUT-wal" "$OUT-shm"
# Keep the database owned by whoever runs the dev API (the dev user once
# scripts/dev-user-setup.sh has run), so the service can still write it.
want_owner="$(stat -c '%U:%G' "$OUT" 2>/dev/null || true)"
[ -z "$want_owner" ] && [ -n "${DEV_RUN_AS:-}" ] && want_owner="$DEV_RUN_AS:$DEV_RUN_AS"
mv -f "$TMP" "$OUT"
# Mock history for the dev login (workouts, meals, weigh-ins, check-ins), while
# the dev API is still stopped and before the hand-over to the dev user. The
# seed only writes a file named dev-sandbox.db, so it runs on the swapped copy.
( cd "$BACKEND" && APP_ENV=development DATABASE_URL="file:$OUT" node scripts/dev-db/seed-dev-login.mjs ) || echo "   (seed skipped: run scripts/dev-db/seed-dev-login.mjs in the dev backend)"
sqlite3 "$OUT" "PRAGMA wal_checkpoint(TRUNCATE);" >/dev/null 2>&1 || true
rm -f "$OUT-wal" "$OUT-shm"
if [ -n "$want_owner" ] && [ "$want_owner" != "$(id -un):$(id -gn)" ]; then ${DEV_CHOWN:-sudo -n chown} "$want_owner" "$OUT"; fi
mv -f "$LOGIN_TMP" "$LOGIN_FILE"   # same directory as the old file: an atomic rename
trap - EXIT
# Mock history for the dev login (workouts, meals, weigh-ins, check-ins), written while the API is stopped.
( cd "$BACKEND" && APP_ENV=development DATABASE_URL="file:$OUT" node scripts/dev-db/seed-dev-login.mjs ) || echo "   (seed skipped: run scripts/dev-db/seed-dev-login.mjs in the dev backend)"
echo "✓ $OUT ready ($(du -h "$OUT" | cut -f1)), users: $(sqlite3 "$OUT" 'select count(*) from User'). Dev login in $LOGIN_FILE"
if [ "$was_running" = 1 ]; then
  $SYSTEMCTL start "$SERVICE" && echo "✓ started $SERVICE on the new copy"
fi
