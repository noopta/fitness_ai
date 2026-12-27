#!/usr/bin/env bash
# Check axiomtraining.io as nginx on this box serves it, before and after the
# DNS cutover:
#   bash scripts/web-smoke.sh               # through nginx on this box (--resolve to 127.0.0.1)
#   ADDR=public bash scripts/web-smoke.sh   # through whatever DNS says (Cloudflare, after cutover)
# Exits non-zero on the first broken rule and says which.
set -uo pipefail
HOST="${WEB_HOST:-axiomtraining.io}"; ADDR="${ADDR:-127.0.0.1}"
if [ "$ADDR" = public ]; then R=(); else R=(--resolve "$HOST:443:$ADDR" --resolve "www.$HOST:443:$ADDR" -k); fi
fail=0
get() { curl -s "${R[@]}" --max-time 15 "$@"; }
hdr() { get -o /dev/null -D - "$@" | tr -d '\r'; }
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }

h="$(hdr "https://$HOST/")"
[[ "$h" == *" 200"* ]] && ok "/ is 200" || bad "/ is not 200"
[[ "$h" == *"content-security-policy: default-src 'self'"* ]] && ok "CSP header" || bad "no CSP header"
[[ "$h" == *"x-frame-options: DENY"* && "$h" == *"strict-transport-security:"* && "$h" == *"x-content-type-options: nosniff"* ]] && ok "frame, HSTS, nosniff headers" || bad "missing security headers"
[[ "$h" == *"cache-control: no-cache"* ]] && ok "shell is no-cache" || bad "shell is cached"

asset="$(get "https://$HOST/" | grep -oE '/assets/[^"]+\.js' | head -1)"
if [ -n "$asset" ]; then
  a="$(hdr -H 'Accept-Encoding: gzip' "https://$HOST$asset")"
  [[ "$a" == *" 200"* && "$a" == *"immutable"* ]] && ok "hashed asset is 200 and immutable" || bad "asset $asset: not 200/immutable"
  [[ "$a" == *"content-encoding: gzip"* || "$a" == *"content-encoding: br"* ]] && ok "asset is compressed" || bad "asset is not compressed"
  [[ "$a" == *"javascript"* ]] && ok "asset is served as JavaScript" || bad "asset content-type is wrong"
else bad "index.html names no /assets/*.js"; fi

for p in /blog /blog/progressive-overload-guide /fix/squat-stuck /tools/e1rm-calculator /pricing /login; do
  c="$(get -o /dev/null -w '%{http_code}' "https://$HOST$p")"; [ "$c" = 200 ] && ok "app route $p" || bad "app route $p is $c"
done
# Crawlers (no JavaScript) must get each page's own head, not the homepage's.
pt="$(get "https://$HOST/pricing" | grep -o '<title>[^<]*' | head -1)"; [[ "$pt" == *Pricing* ]] && ok "/pricing has its own title for crawlers" || bad "/pricing title is '$pt'"
get "https://$HOST/pricing" | grep -q '<link rel="canonical" href="https://axiomtraining.io/pricing"' && ok "/pricing canonical is /pricing" || bad "/pricing canonical"
for pair in /apple-watch:/blog/apple-watch-fitbit-integration /best-ai-strength-training:/blog/best-ai-strength-training-apps-2026; do
  from="${pair%%:*}"; to="${pair#*:}"; r="$(hdr "https://$HOST$from")"
  [[ "$r" == *" 301"* && "$r" == *"location: https://$HOST$to"* ]] && ok "$from → $to (301)" || bad "$from does not redirect to $to"
done
c="$(get -o /dev/null -w '%{http_code}' "https://$HOST/assets/does-not-exist.js")"; [ "$c" = 404 ] && ok "missing asset is 404, not the shell" || bad "missing asset is $c"
m="$(hdr "https://$HOST/assets/does-not-exist.js")"; [[ "$m" != *"immutable"* ]] && ok "missing asset isn't cached" || bad "a missing asset is cached for a year (run scripts/web-host-setup.sh)"
s="$(hdr "https://$HOST/sitemap.xml")"; [[ "$s" == *" 200"* && "$s" == *"content-type: application/xml"* ]] && ok "sitemap.xml is XML" || bad "sitemap.xml"
r="$(hdr "https://$HOST/robots.txt")"; [[ "$r" == *" 200"* && "$r" == *"text/plain"* ]] && ok "robots.txt is text" || bad "robots.txt"
# The 3D exercise demos: the page the app opens, and the data for the version this checkout names.
demo="$(sed -n "s/.*DEMO_COMMIT = '\([0-9a-f]\{40\}\)'.*/\1/p" "$(dirname "$0")/../packages/agent-ui-core/src/exerciseDemoCatalog.ts")"
d="$(get "https://$HOST/exercise-demo.html")"; [[ "$d" == *"<canvas"* ]] && ok "exercise-demo.html" || bad "exercise-demo.html is not the demo page"
j="$(hdr "https://$HOST/assets/exercise-3d/$demo/catalog.json")"; [[ -n "$demo" && "$j" == *" 200"* && "$j" == *"application/json"* ]] && ok "3D exercise data" || bad "no 3D exercise data for '$demo' (bash scripts/exercise-3d-data.sh)"
w="$(hdr "https://www.$HOST/blog")"; [[ "$w" == *" 301"* && "$w" == *"location: https://$HOST/blog"* ]] && ok "www redirects to the apex" || bad "www does not redirect"
if [ "$ADDR" != public ]; then
  # Straight to the box's public address (not via Cloudflare) must be refused.
  tok="$(curl -s -X PUT --max-time 5 -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' http://169.254.169.254/latest/api/token 2>/dev/null || true)"
  pub="${PUBLIC_IP:-$(curl -s --max-time 5 -H "X-aws-ec2-metadata-token: $tok" http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || true)}"
  if [ -n "$pub" ]; then c="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 10 --resolve "$HOST:443:$pub" "https://$HOST/")"
    [ "$c" = 403 ] && ok "direct hits on $pub are refused (Cloudflare only)" || bad "direct hit on $pub returned $c"; fi
fi
exit $fail
