#!/usr/bin/env bash
# One-time (and re-runnable) setup for serving axiomtraining.io from this box
# with nginx, behind Cloudflare. Needs sudo. Safe to run again: it rewrites
# its own files, keeps a backup of anything it replaces, and reloads nginx
# only after `nginx -t` passes (so a bad config never takes the API down).
#
#   bash scripts/web-host-setup.sh            # install / refresh
#   bash scripts/web-host-setup.sh --ips-only # refresh Cloudflare's address list
#
# What it writes:
#   /etc/nginx/conf.d/cloudflare-origin.conf   real client IP from CF-Connecting-IP,
#                                              and $axiom_from_cloudflare (1 for Cloudflare or localhost)
#   /etc/nginx/snippets/axiomtraining-headers.conf
#   /etc/nginx/sites-available/axiomtraining.io (+ sites-enabled link)
#   /etc/ssl/axiomtraining/origin.{pem,key}    a 30-day self-signed placeholder if none is there;
#                                              replace it with a Cloudflare Origin CA certificate
#   /var/www/axiomtraining/releases            owned by the deploy user (scripts/deploy.sh deploy-web)
#   /home/ubuntu/axiom-web                     build checkout (a worktree of the prod repo)
set -euo pipefail

HERE="$(cd "$(dirname "$0")/.." && pwd)"
DEPLOY_USER="${DEPLOY_USER:-ubuntu}"
WEB_ROOT="${WEB_ROOT:-/var/www/axiomtraining}"
WEB_DIR="${WEB_DIR:-/home/ubuntu/axiom-web}"
PROD_REPO="${PROD_REPO:-/home/ubuntu/fitness_ai_repo}"
CERT_DIR=/etc/ssl/axiomtraining
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP=/etc/nginx/backups/web-host-$STAMP
sudo mkdir -p "$BACKUP"

backup() { [ -e "$1" ] && sudo cp -a "$1" "$BACKUP/" || true; }

# ── Cloudflare's addresses (https://www.cloudflare.com/ips/) ────────────────
write_cloudflare_ips() {
  local v4 v6 tmp
  v4="$(curl -fsS --max-time 20 https://www.cloudflare.com/ips-v4)"
  v6="$(curl -fsS --max-time 20 https://www.cloudflare.com/ips-v6)"
  # Refuse anything that isn't a plain list of CIDRs, or is suspiciously short:
  # an empty list would lock the site out, a poisoned one would open it.
  local ok4 ok6
  ok4="$(printf '%s\n' "$v4" | grep -cE '^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$' || true)"
  ok6="$(printf '%s\n' "$v6" | grep -cE '^[0-9a-f:]+/[0-9]{1,3}$' || true)"
  if [ "$ok4" -lt 10 ] || [ "$ok6" -lt 5 ] || [ "$ok4" != "$(printf '%s\n' "$v4" | grep -c .)" ] || [ "$ok6" != "$(printf '%s\n' "$v6" | grep -c .)" ]; then
    echo "refused: Cloudflare's address list looks wrong (v4=$ok4 v6=$ok6); keeping the current one"; return 1
  fi
  tmp="$(mktemp)"; tmp2="$(mktemp)"
  {
    echo "# Written by scripts/web-host-setup.sh on $STAMP from cloudflare.com/ips. Do not edit."
    echo "# http level: only DEFINES \$axiom_from_cloudflare from the TCP peer. It rewrites no"
    echo "# client address; that is snippets/cloudflare-realip.conf, included by axiomtraining.io only."
    echo "geo \$realip_remote_addr \$axiom_from_cloudflare {"
    echo "    default 0;"
    echo "    127.0.0.1/32 1;"
    echo "    ::1/128 1;"
    printf '%s\n%s\n' "$v4" "$v6" | sed 's/^/    /; s/$/ 1;/'
    echo "}"
  } > "$tmp"
  {
    echo "# Written by scripts/web-host-setup.sh on $STAMP from cloudflare.com/ips. Do not edit."
    echo "# Trust CF-Connecting-IP only from Cloudflare. Include in axiomtraining.io server blocks only."
    printf '%s\n%s\n' "$v4" "$v6" | sed 's/^/set_real_ip_from /; s/$/;/'
    echo "real_ip_header CF-Connecting-IP;"
  } > "$tmp2"
  backup /etc/nginx/conf.d/cloudflare-origin.conf
  backup /etc/nginx/snippets/cloudflare-realip.conf
  sudo install -m 644 "$tmp" /etc/nginx/conf.d/cloudflare-origin.conf
  sudo install -m 644 "$tmp2" /etc/nginx/snippets/cloudflare-realip.conf
  rm -f "$tmp" "$tmp2"
  echo "   Cloudflare ranges: $ok4 IPv4, $ok6 IPv6"
}

# Files this run installs, so a failed `nginx -t` can put back exactly what was there.
MANAGED=(/etc/nginx/conf.d/cloudflare-origin.conf /etc/nginx/snippets/cloudflare-realip.conf /etc/nginx/snippets/axiomtraining-headers.conf /etc/nginx/sites-available/axiomtraining.io /etc/nginx/sites-enabled/zz-axiomtraining.io)
HAD_LINK=0; [ -e /etc/nginx/sites-enabled/zz-axiomtraining.io ] && HAD_LINK=1

reload_nginx() {
  local out
  if out="$(sudo nginx -t 2>&1)"; then
    sudo systemctl reload nginx; echo "   nginx -t ok, reloaded"; return 0
  fi
  echo "$out" | tail -5
  echo "nginx -t failed: putting back what was there ($BACKUP); nginx was not reloaded"
  for f in "${MANAGED[@]}"; do
    if [ -e "$BACKUP/$(basename "$f")" ] && [ "$f" != /etc/nginx/sites-enabled/zz-axiomtraining.io ]; then sudo cp -a "$BACKUP/$(basename "$f")" "$f"
    elif [ "$f" = /etc/nginx/sites-enabled/zz-axiomtraining.io ]; then [ "$HAD_LINK" = 1 ] || sudo rm -f "$f"
    else sudo rm -f "$f"; fi
  done
  sudo nginx -t >/dev/null 2>&1 && echo "   restored config passes nginx -t" || echo "   WARNING: config still fails nginx -t — fix before the next nginx restart"
  exit 1
}

if [ "${1:-}" = "--ips-only" ]; then
  MANAGED=(/etc/nginx/conf.d/cloudflare-origin.conf /etc/nginx/snippets/cloudflare-realip.conf)
  echo "── Cloudflare address list"; write_cloudflare_ips; reload_nginx; exit 0
fi

echo "── 1/5 Cloudflare address list"
write_cloudflare_ips

echo "── 2/5 origin certificate"
sudo mkdir -p "$CERT_DIR" && sudo chmod 755 "$CERT_DIR"
if [ ! -s "$CERT_DIR/origin.pem" ] || [ ! -s "$CERT_DIR/origin.key" ]; then
  sudo openssl req -x509 -nodes -newkey rsa:2048 -days 30 -subj "/CN=axiomtraining.io" \
    -addext "subjectAltName=DNS:axiomtraining.io,DNS:www.axiomtraining.io" \
    -keyout "$CERT_DIR/origin.key" -out "$CERT_DIR/origin.pem" 2>/dev/null
  echo "   wrote a 30-day self-signed placeholder: set Cloudflare SSL/TLS to Full until the Origin CA certificate replaces it"
else
  echo "   kept $(sudo openssl x509 -in "$CERT_DIR/origin.pem" -noout -issuer -enddate | tr '\n' ' ')"
fi
sudo chmod 600 "$CERT_DIR/origin.key"; sudo chmod 644 "$CERT_DIR/origin.pem"

echo "── 3/5 release folders and build checkout"
sudo mkdir -p "$WEB_ROOT/releases" "$WEB_ROOT/shared/assets"
sudo chown -R "$DEPLOY_USER:$DEPLOY_USER" "$WEB_ROOT"
sudo chmod 755 "$WEB_ROOT" "$WEB_ROOT/releases" "$WEB_ROOT/shared" "$WEB_ROOT/shared/assets"
if [ ! -e "$WEB_DIR/.git" ]; then
  sudo -u "$DEPLOY_USER" git -C "$PROD_REPO" worktree add --detach "$WEB_DIR" HEAD
  echo "   build checkout at $WEB_DIR"
fi

echo "── 4/5 nginx site"
backup /etc/nginx/snippets/axiomtraining-headers.conf
backup /etc/nginx/sites-available/axiomtraining.io
sudo install -m 644 "$HERE/deploy/nginx/axiomtraining-headers.conf" /etc/nginx/snippets/axiomtraining-headers.conf
sudo install -m 644 "$HERE/deploy/nginx/axiomtraining.io.conf" /etc/nginx/sites-available/axiomtraining.io
# "zz-": sites-enabled loads alphabetically and the first server on a port is
# its default, so this name keeps the API's file (fitness-ai) the default for
# requests that name no known host.
sudo rm -f /etc/nginx/sites-enabled/axiomtraining.io
sudo ln -sfn /etc/nginx/sites-available/axiomtraining.io /etc/nginx/sites-enabled/zz-axiomtraining.io

echo "── 5/5 check and reload"
reload_nginx
echo "✓ web host ready. Next: bash scripts/deploy.sh deploy-web (by hand) or a main push (Depot)."
