#!/usr/bin/env bash
set -e
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN="$DIR/tactical-chat-system-client"
if [ ! -f "$BIN" ]; then
  echo "[GRESKA] Nije pronadjena datoteka: $BIN"
  exit 1
fi
chmod +x "$BIN" "$DIR/"*.sh 2>/dev/null || true
exec "$BIN" --no-sandbox --disable-dev-shm-usage "$@"
