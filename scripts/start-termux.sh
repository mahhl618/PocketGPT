#!/data/data/com.termux/files/usr/bin/sh
set -e

APP_DIR="$HOME/pocket-gpt"
DATA_ROOT="$HOME/.pocket-gpt"
PID_FILE="$DATA_ROOT/server.pid"
LOG_FILE="$DATA_ROOT/server.log"

mkdir -p "$DATA_ROOT/data" "$DATA_ROOT/uploads"
chmod 700 "$DATA_ROOT" "$DATA_ROOT/data" "$DATA_ROOT/uploads" 2>/dev/null || true

# Stop previous instance cleanly if running
if [ -f "$PID_FILE" ]; then
  OLD_PID="$(cat "$PID_FILE" 2>/dev/null || true)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    kill "$OLD_PID" 2>/dev/null || true
    sleep 1
  fi
  rm -f "$PID_FILE"
fi

# Keep Termux awake while running (Android background wake-lock protection)
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

export PORT="${PORT:-3080}"
export HOST="0.0.0.0"
export POCKET_GPT_WEB_DIR="$APP_DIR/web"
export POCKET_GPT_DATA_DIR="$DATA_ROOT/data"
export POCKET_GPT_UPLOADS_DIR="$DATA_ROOT/uploads"
export POCKET_GPT_VAULT_DIR="$HOME/StudyVault"

if [ "$1" = "--fg" ]; then
  exec node "$APP_DIR/server.mjs"
fi

nohup node "$APP_DIR/server.mjs" > "$LOG_FILE" 2>&1 &
NEW_PID=$!
echo "$NEW_PID" > "$PID_FILE"
sleep 1

if kill -0 "$NEW_PID" 2>/dev/null; then
  echo "[PocketGPT] 已在后台启动 (PID: $NEW_PID)"
  cat "$LOG_FILE"
else
  echo "[PocketGPT] 启动失败，请检查日志："
  cat "$LOG_FILE"
  exit 1
fi
