#!/bin/bash
# Adds a desktop/menu launcher for the local Smart Schedule Assistant web app.
set -e
APP_URL="http://127.0.0.1/"
ICON="/opt/smart-scheduler/web/dist/icons/icon-192.png"
DESKTOP_DIR="$HOME/Desktop"
MENU_DIR="$HOME/.local/share/applications"
mkdir -p "$DESKTOP_DIR" "$MENU_DIR"

write_entry() {
  cat > "$1" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=智能日程助手
Name[en]=Smart Schedule Assistant
Comment=个人 / 家庭 / 工作日程与 AI 排程
Exec=xdg-open $APP_URL
Icon=$ICON
Terminal=false
Categories=Office;Calendar;Utility;
StartupNotify=true
EOF
  chmod +x "$1"
}

write_entry "$DESKTOP_DIR/smart-scheduler.desktop"
write_entry "$MENU_DIR/smart-scheduler.desktop"
gio set "$DESKTOP_DIR/smart-scheduler.desktop" metadata::trusted true 2>/dev/null || true
echo "launcher installed: $DESKTOP_DIR/smart-scheduler.desktop"
