#!/usr/bin/env bash
set -euo pipefail

# Instalacijska skripta za TCS Klijent na Linuxu (.tar.gz)
# Pokrenuti kao root: sudo ./install-tcs-client.sh TCS-Klijent-Linux-*.tar.gz

TARBALL="${1:-}"
INSTALL_DIR="/opt/tcs-client"

if [[ $EUID -ne 0 ]]; then
  echo "Pokrenite ovu skriptu s root ovlastima: sudo $0 <TCS-Klijent-Linux.tar.gz>"
  exit 1
fi

if [[ -z "$TARBALL" || ! -f "$TARBALL" ]]; then
  echo "Upotreba: sudo $0 <putanja-do-TCS-Klijent-Linux-*.tar.gz>"
  exit 1
fi

echo "-> Raspakiravam $TARBALL u $INSTALL_DIR ..."
rm -rf "$INSTALL_DIR"
mkdir -p "$INSTALL_DIR"
tar -xzf "$TARBALL" -C "$INSTALL_DIR" --strip-components=1
chmod +x "$INSTALL_DIR/tactical-chat-system-client" 2>/dev/null || true

cat >/usr/share/applications/tcs-client.desktop <<EOF
[Desktop Entry]
Name=Tactical Chat System - Klijent
Comment=Sigurna LAN taktička komunikacija (TCS)
Exec=$INSTALL_DIR/tactical-chat-system-client --no-sandbox %U
Icon=$INSTALL_DIR/resources/icon.png
Terminal=false
Type=Application
Categories=Network;InstantMessaging;
EOF

ln -sf "$INSTALL_DIR/tactical-chat-system-client" /usr/local/bin/tcs-client
echo "-> TCS Klijent instaliran! Pokrenite naredbom 'tcs-client' ili iz izbornika aplikacija."
