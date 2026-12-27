import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const bundlePath = path.join(rootDir, 'pocket-gpt-bundle.tar.gz');

function resolveAdbBinary() {
  if (process.env.ADB_PATH && fs.existsSync(process.env.ADB_PATH)) {
    return process.env.ADB_PATH;
  }
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  const sdkRoots = [
    process.env.ANDROID_SDK_ROOT,
    process.env.ANDROID_HOME,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : null,
  ].filter(Boolean);
  for (const sdk of sdkRoots) {
    const candidate = path.join(sdk, 'platform-tools', exe);
    if (fs.existsSync(candidate)) return candidate;
  }
  return exe;
}

function resolveDeviceSerial(adbBin) {
  const explicit = (process.argv[2] || process.env.ADB_SERIAL || '').trim();
  if (explicit) return explicit;
  const out = execFileSync(adbBin, ['devices'], { encoding: 'utf8' });
  const online = out
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter((line) => line && /\tdevice$/.test(line))
    .map((line) => line.split(/\s+/)[0]);
  if (online.length === 1) return online[0];
  if (online.length === 0) {
    console.error('No online ADB device detected. Connect your Android phone with USB debugging enabled.');
  } else {
    console.error(`Multiple ADB devices detected (${online.join(', ')}). Specify one:`);
    console.error('  node scripts/push-over-usb.mjs <ADB_SERIAL>');
  }
  process.exit(1);
}

const adb = resolveAdbBinary();
const serial = resolveDeviceSerial(adb);
const usbPort = 18999;
const token = crypto.randomBytes(8).toString('hex');

if (!fs.existsSync(bundlePath)) {
  console.error('Bundle not found:', bundlePath);
  process.exit(1);
}

const setupScript = `#!/data/data/com.termux/files/usr/bin/sh
set -e
URL_BASE="http://127.0.0.1:${usbPort}/${token}"
report() {
  echo "$1"
  curl -fsS -X POST --data-binary "$1" "$URL_BASE/log" >/dev/null 2>&1 || true
}

report "[1/4] Downloading PocketGPT bundle over USB..."
mkdir -p "$HOME/pocket-gpt"
curl -fsSL -o "$HOME/pocket-gpt/bundle.tar.gz" "$URL_BASE/bundle.tar.gz"
rm -rf "$HOME/pocket-gpt/web"
tar -xzf "$HOME/pocket-gpt/bundle.tar.gz" -C "$HOME/pocket-gpt"
rm -f "$HOME/pocket-gpt/bundle.tar.gz"
chmod +x "$HOME/pocket-gpt/start-termux.sh"

if ! node -v >/dev/null 2>&1; then
  report "[2/4] Switching to fast Tsinghua mirror, upgrading openssl & installing nodejs-lts..."
  export DEBIAN_FRONTEND=noninteractive
  echo "deb https://mirrors.tuna.tsinghua.edu.cn/termux/apt/termux-main stable main" > "$PREFIX/etc/apt/sources.list"
  dpkg --configure -a >/dev/null 2>&1 || true
  apt-get update -y 2>&1 | tail -n 8 | curl -fsS -X POST --data-binary @- "$URL_BASE/log" >/dev/null 2>&1 || true
  apt-get upgrade -y -o Dpkg::Options::="--force-confold" 2>&1 | tail -n 15 | curl -fsS -X POST --data-binary @- "$URL_BASE/log" >/dev/null 2>&1 || true
  apt-get install -y -o Dpkg::Options::="--force-confold" openssl nodejs-lts 2>&1 | tail -n 15 | curl -fsS -X POST --data-binary @- "$URL_BASE/log" >/dev/null 2>&1 || true
fi

NODE_VER="$(node -v 2>&1 || echo missing)"
report "[2/4] Node version: $NODE_VER"

if ! command -v python3 >/dev/null 2>&1; then
  report "[2.5/4] Installing official Termux python (on-demand only, 0MB idle RAM)..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get install -y -o Dpkg::Options::="--force-confold" python 2>&1 | tail -n 10 | curl -fsS -X POST --data-binary @- "$URL_BASE/log" >/dev/null 2>&1 || true
fi
PY_VER="$(python3 --version 2>&1 || echo missing)"
report "[2.5/4] Python version: $PY_VER"

report "[3/4] Creating quick shortcuts, Termux:Boot auto-start, and bashrc hook..."
mkdir -p "$HOME/.shortcuts" "$HOME/.termux/boot"
printf '#!/data/data/com.termux/files/usr/bin/sh\\n~/pocket-gpt/start-termux.sh\\n' > "$HOME/.shortcuts/PocketGPT-Start.sh"
printf '#!/data/data/com.termux/files/usr/bin/sh\\nif [ -f "$HOME/.pocket-gpt/server.pid" ]; then kill "$(cat "$HOME/.pocket-gpt/server.pid")" 2>/dev/null || true; rm -f "$HOME/.pocket-gpt/server.pid"; fi\\n' > "$HOME/.shortcuts/PocketGPT-Stop.sh"
printf '#!/data/data/com.termux/files/usr/bin/sh\\ntermux-wake-lock || true\\nsleep 3\\n~/pocket-gpt/start-termux.sh\\n' > "$HOME/.termux/boot/start-pocketgpt.sh"
chmod +x "$HOME/.shortcuts/PocketGPT-Start.sh" "$HOME/.shortcuts/PocketGPT-Stop.sh" "$HOME/.termux/boot/start-pocketgpt.sh"
touch "$HOME/.bashrc"
if ! grep -q "pocket-gpt/start-termux.sh" "$HOME/.bashrc"; then
  printf '\\n# Auto-start PocketGPT if not running\\npgrep -f "pocket-gpt/server.mjs" >/dev/null 2>&1 || ~/pocket-gpt/start-termux.sh >/dev/null 2>&1\\n' >> "$HOME/.bashrc"
fi

report "[4/4] Starting PocketGPT server..."
START_OUT="$("$HOME/pocket-gpt/start-termux.sh" 2>&1 || true)"
report "$START_OUT"
rm -f "$HOME/s.sh"
report "__SETUP_FINISHED__"
`;

let finished = false;
let resolveDone;
const donePromise = new Promise((resolve) => {
  resolveDone = resolve;
});

const server = http.createServer((req, res) => {
  if (req.url === `/${token}/setup.sh` && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(setupScript);
    console.log('[usb-http] Served setup.sh');
    return;
  }
  if (req.url === `/${token}/bundle.tar.gz` && req.method === 'GET') {
    const data = fs.readFileSync(bundlePath);
    res.writeHead(200, {
      'Content-Type': 'application/gzip',
      'Content-Length': String(data.length),
    });
    res.end(data);
    console.log(`[usb-http] Served bundle.tar.gz (${data.length} bytes)`);
    return;
  }
  if (req.url === `/${token}/log` && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      console.log('[phone]', body.trim());
      if (body.includes('__SETUP_FINISHED__') && !finished) {
        finished = true;
        resolveDone();
      }
      res.writeHead(200);
      res.end('ok');
    });
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

await new Promise((resolve) => server.listen(usbPort, '127.0.0.1', resolve));
console.log(`[usb-http] Listening strictly on 127.0.0.1:${usbPort}`);

try {
  // Clean up any leftover files from earlier staging attempt
  execFileSync(adb, ['-s', serial, 'shell', 'rm', '-rf', '/sdcard/Android/data/com.termux/files'], {
    stdio: 'ignore',
  });
  execFileSync(adb, ['-s', serial, 'reverse', `tcp:${usbPort}`, `tcp:${usbPort}`], {
    stdio: 'inherit',
  });
  execFileSync(
    adb,
    [
      '-s',
      serial,
      'shell',
      'am',
      'start',
      '-a',
      'android.intent.action.MAIN',
      '-c',
      'android.intent.category.LAUNCHER',
      '-f',
      '0x10200000',
      '-n',
      'com.termux/.app.TermuxActivity',
    ],
    { stdio: 'ignore' }
  );
  await new Promise((r) => setTimeout(r, 1500));
  execFileSync(adb, ['-s', serial, 'shell', 'input', 'tap', '540', '550'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 300));
  execFileSync(adb, ['-s', serial, 'shell', 'input', 'keycombination', '113', '31'], {
    stdio: 'ignore',
  });
  await new Promise((r) => setTimeout(r, 300));

  // Type pure ASCII commands with ZERO pipes or redirects
  const cmd1 = `curl%s-fsSL%s-o%ss.sh%shttp://127.0.0.1:${usbPort}/${token}/setup.sh`;
  execFileSync(adb, ['-s', serial, 'shell', 'input', 'text', cmd1]);
  execFileSync(adb, ['-s', serial, 'shell', 'input', 'keyevent', '66']);
  await new Promise((r) => setTimeout(r, 1500));

  execFileSync(adb, ['-s', serial, 'shell', 'input', 'text', 'sh%ss.sh']);
  execFileSync(adb, ['-s', serial, 'shell', 'input', 'keyevent', '66']);
  console.log('[adb] Triggered USB setup inside Termux, waiting for completion...');

  await Promise.race([
    donePromise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('Timeout waiting for Termux setup (180s)')), 180_000)
    ),
  ]);

  // Verify live health on Termux host via temporary forward
  execFileSync(adb, ['-s', serial, 'forward', 'tcp:13080', 'tcp:3080']);
  try {
    await new Promise((r) => setTimeout(r, 1000));
    const healthRes = await fetch('http://127.0.0.1:13080/api/health');
    const health = await healthRes.json();
    console.log('[VERIFY] Termux host /api/health =', JSON.stringify(health));
    const authRes = await fetch('http://127.0.0.1:13080/api/conversations');
    console.log('[VERIFY] Termux host unauth /api/conversations status =', authRes.status);
  } finally {
    execFileSync(adb, ['-s', serial, 'forward', '--remove', 'tcp:13080'], { stdio: 'ignore' });
  }
} finally {
  try {
    execFileSync(adb, ['-s', serial, 'reverse', '--remove', `tcp:${usbPort}`], { stdio: 'ignore' });
  } catch {
    // ignore
  }
  server.closeAllConnections?.();
  server.close();
}
process.exit(0);
