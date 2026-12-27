#!/data/data/com.termux/files/usr/bin/sh
set -e

STAGE_DIR="/sdcard/Android/data/com.termux/files"
BUNDLE="$STAGE_DIR/pocket-gpt-bundle.tar.gz"
APP_DIR="$HOME/pocket-gpt"

echo "[1/4] 正在更新 Termux 软件源并安装官方 Node.js LTS..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y -o Dpkg::Options::="--force-confold" nodejs-lts

echo "[2/4] Node.js 版本: $(node -v)"
mkdir -p "$APP_DIR"
if [ -f "$BUNDLE" ]; then
  tar -xzf "$BUNDLE" -C "$APP_DIR"
  rm -f "$BUNDLE"
else
  echo "未找到安装包: $BUNDLE"
  exit 1
fi
chmod +x "$APP_DIR/start-termux.sh"

echo "[3/4] 正在创建快捷启停脚本..."
mkdir -p "$HOME/.shortcuts"
cat > "$HOME/.shortcuts/PocketGPT-Start.sh" <<'EOF'
#!/data/data/com.termux/files/usr/bin/sh
~/pocket-gpt/start-termux.sh
EOF
cat > "$HOME/.shortcuts/PocketGPT-Stop.sh" <<'EOF'
#!/data/data/com.termux/files/usr/bin/sh
if [ -f "$HOME/.pocket-gpt/server.pid" ]; then
  kill "$(cat "$HOME/.pocket-gpt/server.pid")" 2>/dev/null || true
  rm -f "$HOME/.pocket-gpt/server.pid"
  echo "[PocketGPT] 已停止服务"
fi
EOF
chmod +x "$HOME/.shortcuts/PocketGPT-Start.sh" "$HOME/.shortcuts/PocketGPT-Stop.sh"

echo "[4/4] 正在启动 PocketGPT 服务..."
"$APP_DIR/start-termux.sh"

# Clean up installer script after success
rm -f "$STAGE_DIR/setup.sh"
echo "[完成] PocketGPT 部署完成！"
