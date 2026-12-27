#!/usr/bin/env sh
set -e

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
ROOT_DIR="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)"

if ! command -v node >/dev/null 2>&1; then
  echo "[PocketGPT] Error: Node.js >= 22 is required (https://nodejs.org/)." >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "[PocketGPT] Error: Node.js v$NODE_MAJOR detected, but >= 22 is required for built-in node:sqlite." >&2
  exit 1
fi

LAN_MODE=0
for arg in "$@"; do
  if [ "$arg" = "--lan" ]; then
    LAN_MODE=1
  fi
done

if [ ! -f "$ROOT_DIR/server/dist/server.mjs" ] || [ ! -f "$ROOT_DIR/web/dist/index.html" ]; then
  echo "[PocketGPT] First run detected: installing dependencies and building..."
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "[PocketGPT] Error: pnpm not found. Run 'corepack enable' or 'npm install -g pnpm'." >&2
    exit 1
  fi
  (
    cd "$ROOT_DIR"
    if [ ! -d "$ROOT_DIR/node_modules" ]; then
      pnpm install
    fi
    pnpm build
  )
fi

export PORT="${PORT:-3080}"
if [ "$LAN_MODE" = "1" ]; then
  export HOST="0.0.0.0"
else
  export HOST="${HOST:-127.0.0.1}"
fi

echo "[PocketGPT] Starting server on http://$HOST:$PORT ..."
exec node "$ROOT_DIR/server/dist/server.mjs"
