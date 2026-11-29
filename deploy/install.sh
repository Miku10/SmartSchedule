#!/usr/bin/env bash
# Idempotent installer for the Smart Schedule Assistant demo server.
# Run on the target host as a user with passwordless sudo for the steps below,
# or pipe the sudo password on stdin (see install_remote.py).
set -euo pipefail

APP_DIR=${APP_DIR:-/opt/smart-scheduler}
APP_USER=${APP_USER:-miku}
SRC_DIR=${SRC_DIR:-$(cd "$(dirname "$0")/.." && pwd)}

echo "==> installing to $APP_DIR (user $APP_USER)"

sudo mkdir -p "$APP_DIR"
sudo rm -rf "$APP_DIR/server" "$APP_DIR/web" "$APP_DIR/deploy"
sudo cp -r "$SRC_DIR/server" "$APP_DIR/server"
sudo mkdir -p "$APP_DIR/web"
sudo cp -r "$SRC_DIR/web/dist" "$APP_DIR/web/dist"
sudo cp -r "$SRC_DIR/deploy" "$APP_DIR/deploy"
sudo cp "$SRC_DIR/requirements.txt" "$APP_DIR/requirements.txt"
sudo mkdir -p "$APP_DIR/data"
chmod 700 "$APP_DIR/data" 2>/dev/null || true
if [ -f "$APP_DIR/data/app.db" ]; then chmod 600 "$APP_DIR/data/app.db" "$APP_DIR/data/app.db-wal" "$APP_DIR/data/app.db-shm" 2>/dev/null || true; fi
if [ -f "$APP_DIR/data/secret.key" ]; then chmod 600 "$APP_DIR/data/secret.key"; fi
sudo chown -R "$APP_USER:$APP_USER" "$APP_DIR"

if [ ! -x "$APP_DIR/venv/bin/python" ]; then
  echo "==> creating virtualenv"
  python3 -m venv --system-site-packages "$APP_DIR/venv"
fi
"$APP_DIR/venv/bin/pip" install --quiet --disable-pip-version-check -r "$APP_DIR/requirements.txt"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
chmod 700 "$APP_DIR/data"
chmod 600 "$APP_DIR/data/"* 2>/dev/null || true

echo "==> writing systemd unit"
APP_UID=$(id -u "$APP_USER")
sed "s/__APP_UID__/$APP_UID/g" "$APP_DIR/deploy/smart-scheduler.service" | sudo tee /etc/systemd/system/smart-scheduler.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable smart-scheduler.service >/dev/null
sudo systemctl restart smart-scheduler.service

for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1/api/health" >/dev/null 2>&1; then
    echo "==> service is healthy"
    curl -fsS "http://127.0.0.1/api/health"
    echo
    exit 0
  fi
  sleep 0.5
done

echo "!! service did not become healthy; recent logs:"
sudo journalctl -u smart-scheduler.service -n 40 --no-pager || true
exit 1
