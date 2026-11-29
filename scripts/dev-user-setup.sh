#!/usr/bin/env bash
# One-time, human-run: give the dev API its own unprivileged user, so code on
# the `dev` branch (built and run by `scripts/deploy.sh deploy-dev`) can't
# read prod's .env, prod's database, or anything else in /home/ubuntu.
#
#   sudo bash scripts/dev-user-setup.sh            # default user axiom-dev, checkout /srv/axiom-dev
#   sudo DEV_USER=axiom-dev DEV_DIR=/srv/axiom-dev bash scripts/dev-user-setup.sh
#
# What it does (re-runnable):
#   1. creates a system user with no login shell and no sudo;
#   2. copies the dev checkout, its .env.development and sandbox db from
#      /home/ubuntu/axiom-dev to $DEV_DIR, owned by that user, mode 700;
#   3. installs git-remote-entire system-wide so that user can fetch;
#   4. a systemd drop-in runs fitness-ai-dev.service as that user from $DEV_DIR;
#   5. writes /etc/axiom/deploy.conf (DEV_RUN_AS, DEV_REPO_DIR), which deploy.sh
#      reads only when it is root-owned and not group/world-writable.
# Together with `dev` accepting only server-side merges (entire-cicd-setup.sh),
# this closes "dev-branch code runs as the prod user" (trail #2 review).
# Undo: delete the drop-in and deploy.conf, daemon-reload, restart the service.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
DEV_USER="${DEV_USER:-axiom-dev}"
DEV_DIR="${DEV_DIR:-/srv/axiom-dev}"
OLD_DIR="${OLD_DIR:-/home/ubuntu/axiom-dev}"
SERVICE=fitness-ai-dev.service
[[ "$DEV_USER" =~ ^[a-z_][a-z0-9_-]{0,31}$ ]] && [ "$DEV_USER" != root ] && [ "$DEV_USER" != ubuntu ] || { echo "bad DEV_USER"; exit 1; }

echo "── 1/5 user $DEV_USER"
id "$DEV_USER" >/dev/null 2>&1 || useradd --system --create-home --home-dir "/var/lib/$DEV_USER" --shell /usr/sbin/nologin "$DEV_USER"

echo "── 2/5 checkout at $DEV_DIR"
if [ ! -d "$DEV_DIR/.git" ]; then
  mkdir -p "$DEV_DIR"
  rsync -a --exclude node_modules "$OLD_DIR/" "$DEV_DIR/"
fi
chown -R "$DEV_USER:$DEV_USER" "$DEV_DIR"; chmod 700 "$DEV_DIR"
# The deploy token, readable by the dev user only (the same read-only service account).
if [ -r /home/ubuntu/.config/axiom-deploy/entire-token ]; then
  install -d -o "$DEV_USER" -g "$DEV_USER" -m 700 "/var/lib/$DEV_USER/.config/axiom-deploy"
  install -o "$DEV_USER" -g "$DEV_USER" -m 600 /home/ubuntu/.config/axiom-deploy/entire-token "/var/lib/$DEV_USER/.config/axiom-deploy/entire-token"
fi

echo "── 3/5 git-remote-entire for every user"
[ -x /usr/local/bin/git-remote-entire ] || install -m 755 /home/ubuntu/.local/bin/git-remote-entire /usr/local/bin/git-remote-entire

echo "── 4/5 $SERVICE runs as $DEV_USER"
mkdir -p "/etc/systemd/system/$SERVICE.d"
cat > "/etc/systemd/system/$SERVICE.d/user.conf" <<EOF
[Service]
User=$DEV_USER
Group=$DEV_USER
WorkingDirectory=$DEV_DIR/backend
# No access to anyone's home directory: prod lives in /home/ubuntu.
ProtectHome=yes
NoNewPrivileges=yes
EOF
systemctl daemon-reload

echo "── 5/5 /etc/axiom/deploy.conf"
install -d -m 755 /etc/axiom
printf 'DEV_RUN_AS=%s\nDEV_REPO_DIR=%s\n' "$DEV_USER" "$DEV_DIR" > /etc/axiom/deploy.conf
chown root:root /etc/axiom/deploy.conf; chmod 644 /etc/axiom/deploy.conf

echo "First build as $DEV_USER (npm ci, prisma, build), then restart:"
echo "   bash $OLD_DIR/scripts/deploy.sh deploy-dev"
echo "Then check: systemctl show -p User $SERVICE  →  User=$DEV_USER"
