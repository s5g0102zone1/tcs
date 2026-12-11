#!/usr/bin/env bash
set -euo pipefail

# Instalacijska skripta za TCS Poslužitelj na Linuxu (Desktop .tar.gz + Headless systemd podrška + Samba AD / OpenLDAP)
# Pokrenuti kao root (sudo ./install-tcs-server.sh [putanja-do-TCS-Server-Linux-*.tar.gz])

TARBALL="${1:-}"
INSTALL_DIR="/opt/tcs-server"
CONFIG_DIR="/etc/tcs-server"
DATA_DIR="/var/lib/tcs-server"

if [[ $EUID -ne 0 ]]; then
  echo "Pokrenite ovu skriptu s root ovlastima: sudo $0 $*"
  exit 1
fi

mkdir -p "$CONFIG_DIR" "$DATA_DIR"

if [[ -n "$TARBALL" && -f "$TARBALL" ]]; then
  echo "-> Raspakiravam $TARBALL u $INSTALL_DIR ..."
  rm -rf "$INSTALL_DIR"
  mkdir -p "$INSTALL_DIR"
  tar -xzf "$TARBALL" -C "$INSTALL_DIR" --strip-components=1
  chmod +x "$INSTALL_DIR/tactical-chat-system-server" 2>/dev/null || true

  if [[ -f "$INSTALL_DIR/resources/login.env.example" && ! -f "$CONFIG_DIR/login.env" ]]; then
    cp "$INSTALL_DIR/resources/login.env.example" "$CONFIG_DIR/login.env"
    chmod 600 "$CONFIG_DIR/login.env"
    echo "-> Kreirana početna konfiguracija: $CONFIG_DIR/login.env"
  fi

  cat >/usr/share/applications/tcs-server.desktop <<EOF
[Desktop Entry]
Name=Tactical Chat System - Server
Comment=Centralni LAN poslužitelj (Lokalno / Samba AD / OpenLDAP)
Exec=$INSTALL_DIR/tactical-chat-system-server --no-sandbox %U
Icon=$INSTALL_DIR/resources/icon.png
Terminal=false
Type=Application
Categories=Network;
EOF
  ln -sf "$INSTALL_DIR/tactical-chat-system-server" /usr/local/bin/tcs-server
  echo "-> Desktop instalacija gotova: pokrenite 'tcs-server' ili iz izbornika aplikacija."
fi

# Otvaranje TCP porta 3000 u Linux firewallu (UFW ili firewalld)
if command -v ufw >/dev/null 2>&1; then
  ufw allow 3000/tcp comment "TCS Posluzitelj" || true
elif command -v firewall-cmd >/dev/null 2>&1; then
  firewall-cmd --permanent --add-port=3000/tcp || true
  firewall-cmd --reload || true
fi

echo ""
echo "Konfiguracija autentikacije (Lokalno / Samba AD / OpenLDAP):"
echo "  $CONFIG_DIR/login.env  (ili izravno kroz gumb 'LDAP / Samba' u sučelju poslužitelja)"
echo "TCP port 3000 je konfiguriran za LAN pristup."
