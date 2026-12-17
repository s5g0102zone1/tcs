#!/usr/bin/env bash
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
chmod +x "$DIR/tactical-chat-system-server" "$DIR/"*.sh 2>/dev/null || true
APP_DIR="$HOME/.local/share/applications"
mkdir -p "$APP_DIR"
DESKTOP_FILE="$APP_DIR/tcs-server.desktop"
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=Tactical Chat System - Posluzitelj
Comment=Centralni LAN posluzitelj (Lokalno / Samba AD / OpenLDAP)
Exec=$DIR/pokreni-server.sh
Icon=$DIR/resources/icon.png
Terminal=false
Categories=Network;
EOF
chmod +x "$DESKTOP_FILE"
if [ -d "$HOME/Desktop" ]; then
  cp "$DESKTOP_FILE" "$HOME/Desktop/TCS-Server.desktop"
  chmod +x "$HOME/Desktop/TCS-Server.desktop"
fi
echo "Precac za TCS Posluzitelj je kreiran u izborniku aplikacija i na radnoj povrsini."
