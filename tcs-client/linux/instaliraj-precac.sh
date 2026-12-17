#!/usr/bin/env bash
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
chmod +x "$DIR/tactical-chat-system-client" "$DIR/"*.sh 2>/dev/null || true
APP_DIR="$HOME/.local/share/applications"
mkdir -p "$APP_DIR"
DESKTOP_FILE="$APP_DIR/tcs-klijent.desktop"
cat > "$DESKTOP_FILE" <<EOF
[Desktop Entry]
Type=Application
Name=Tactical Chat System - Klijent
Comment=Sigurna LAN takticka komunikacija (TCS)
Exec=$DIR/pokreni-klijent.sh
Icon=$DIR/resources/icon.png
Terminal=false
Categories=Network;InstantMessaging;
EOF
chmod +x "$DESKTOP_FILE"
if [ -d "$HOME/Desktop" ]; then
  cp "$DESKTOP_FILE" "$HOME/Desktop/TCS-Klijent.desktop"
  chmod +x "$HOME/Desktop/TCS-Klijent.desktop"
fi
echo "Precac za TCS Klijent je kreiran u izborniku aplikacija i na radnoj povrsini."
