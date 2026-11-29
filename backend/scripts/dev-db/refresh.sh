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
OUT="${2:-/home/ubuntu/axiom-dev/backend/prisma/dev-sandbox.db}"
LOGIN_FILE="${DEV_LOGIN_FILE:-$HOME/.config/axiom-dev/dev-login}"
BACKEND="$(cd "$HERE/../.." && pwd)"
[ -f "$PROD" ] || { echo "no prod db at $PROD"; exit 1; }
[ "$(readlink -f "$PROD")" != "$(readlink -f "$OUT")" ] || { echo "refused: output is the prod db"; exit 2; }

TMP="$(mktemp "${OUT}.tmp.XXXXXX")"; trap 'rm -f "$TMP" "$TMP-wal" "$TMP-shm"' EXIT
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
mkdir -p "$(dirname "$LOGIN_FILE")" && chmod 700 "$(dirname "$LOGIN_FILE")"
( umask 077; printf 'email=dev@axiom.local\npassword=%s\n' "$PASS" > "$LOGIN_FILE" )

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
  set +o pipefail
  sqlite3 "$1" .dump \
    | grep -vE '^INSERT INTO "?(KnowledgeChunk|PodcastChunk)"? ' \
    | grep -oiE '[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.(com|net|org|io|ca|co|uk|ai|app|me)\b' \
    | grep -viE '@(dev\.invalid|axiom\.local|axiomtraining\.io|example\.(com|org|net))$' \
    | sort -u | wc -l
}
leaks="$(email_leaks "$TMP")"
if [ "$leaks" != 0 ]; then echo "refused: $leaks distinct real-looking email addresses remain (find them: sqlite3 <copy> .dump | grep -oE '[^ ]+@[^ ]+')"; exit 1; fi
sqlite3 "$TMP" "PRAGMA integrity_check;" | grep -qx ok || { echo "integrity check failed"; exit 1; }
sqlite3 "$TMP" "VACUUM;"

mv -f "$TMP" "$OUT"; trap - EXIT
# Mock history for the dev login (workouts, meals, weigh-ins, check-ins).
( cd "$BACKEND" && APP_ENV=development DATABASE_URL="file:$OUT" node scripts/dev-db/seed-dev-login.mjs ) || echo "   (seed skipped: run scripts/dev-db/seed-dev-login.mjs in the dev backend)"
echo "✓ $OUT ready ($(du -h "$OUT" | cut -f1)), users: $(sqlite3 "$OUT" 'select count(*) from User'). Dev login in $LOGIN_FILE"
if systemctl list-unit-files fitness-ai-dev.service >/dev/null 2>&1 && systemctl is-active --quiet fitness-ai-dev.service; then
  sudo -n systemctl restart fitness-ai-dev.service && echo "✓ restarted fitness-ai-dev.service on the new copy"
fi
