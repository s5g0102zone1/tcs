#!/usr/bin/env bash
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN="$DIR/tactical-chat-system-server"
if [ ! -f "$BIN" ]; then
  echo "[GRESKA] Nije pronadjena datoteka: $BIN"
  exit 1
fi
chmod +x "$BIN" "$DIR/"*.sh 2>/dev/null || true
if [ "${1:-}" = "--headless" ]; then
  export TCS_HEADLESS=1
  export ELECTRON_RUN_AS_NODE=1
  exec "$BIN" "$DIR/resources/app.asar/server/server.js"
fi
exec "$BIN" --no-sandbox --disable-dev-shm-usage "$@"
