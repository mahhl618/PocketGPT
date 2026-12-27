import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  let tag = '';
  let outDir = path.join(ROOT, 'release-assets');
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--tag' && argv[i + 1]) {
      tag = argv[++i].trim();
    } else if (argv[i] === '--out' && argv[i + 1]) {
      outDir = path.resolve(ROOT, argv[++i]);
    }
  }
  if (!tag) {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    tag = `v${pkg.version || '0.13.0'}`;
  }
  return { tag, outDir };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function writeTextFile(filePath, content, { crlf = false, executable = false } = {}) {
  const normalized = crlf
    ? content.replace(/\r?\n/g, '\r\n')
    : content.replace(/\r\n/g, '\n');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, normalized, 'utf8');
  if (executable && process.platform !== 'win32') {
    fs.chmodSync(filePath, 0o755);
  }
}

function copyCommonApp(destAppDir) {
  fs.mkdirSync(path.join(destAppDir, 'web'), { recursive: true });
  fs.copyFileSync(
    path.join(ROOT, 'server', 'dist', 'server.mjs'),
    path.join(destAppDir, 'server.mjs')
  );
  fs.cpSync(path.join(ROOT, 'web', 'dist'), path.join(destAppDir, 'web'), { recursive: true });
}

function copyCommonDocs(destRoot) {
  for (const name of ['LICENSE', 'README.md', 'README.zh-CN.md']) {
    const src = path.join(ROOT, name);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(destRoot, name));
    }
  }
}

function makeWinBat({ bundledNode, lan }) {
  const nodeCmd = bundledNode ? '"%~dp0runtime\\node.exe"' : 'node';
  const hostVal = lan ? '0.0.0.0' : '127.0.0.1';
  const modeLabel = lan ? 'LAN mode (0.0.0.0)' : 'Local mode (127.0.0.1)';
  return [
    '@echo off',
    'setlocal',
    'chcp 65001 >nul',
    'title PocketGPT',
    'if "%PORT%"=="" set "PORT=3080"',
    `if "%HOST%"=="" set "HOST=${hostVal}"`,
    'set "POCKET_GPT_WEB_DIR=%~dp0app\\web"',
    `echo [PocketGPT] Starting in ${modeLabel} on port %PORT%...`,
    'echo [PocketGPT] Keep this window open while using PocketGPT. Press Ctrl+C to stop.',
    'start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:%PORT%"',
    `${nodeCmd} "%~dp0app\\server.mjs"`,
    'if errorlevel 1 (',
    '  echo.',
    '  echo [PocketGPT] Server exited with an error. Press any key to close.',
    '  pause >nul',
    ')',
    '',
  ].join('\n');
}

function makeMacCommand({ lan }) {
  const hostVal = lan ? '0.0.0.0' : '127.0.0.1';
  return [
    '#!/usr/bin/env sh',
    'set -e',
    'DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
    'export PORT="${PORT:-3080}"',
    `export HOST="\${HOST:-${hostVal}}"`,
    'export POCKET_GPT_WEB_DIR="$DIR/app/web"',
    '(sleep 1.5 && open "http://127.0.0.1:$PORT" >/dev/null 2>&1 || true) &',
    'exec "$DIR/runtime/node" "$DIR/app/server.mjs"',
    '',
  ].join('\n');
}

function makeUnixScript({ bundledNode }) {
  const nodeCmd = bundledNode ? '"$DIR/runtime/node"' : 'node';
  return [
    '#!/usr/bin/env sh',
    'set -e',
    'DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
    'LAN_MODE=0',
    'for arg in "$@"; do',
    '  if [ "$arg" = "--lan" ]; then LAN_MODE=1; fi',
    'done',
    'export PORT="${PORT:-3080}"',
    'if [ "$LAN_MODE" = "1" ]; then',
    '  export HOST="0.0.0.0"',
    'else',
    '  export HOST="${HOST:-127.0.0.1}"',
    'fi',
    'export POCKET_GPT_WEB_DIR="$DIR/app/web"',
    `exec ${nodeCmd} "$DIR/app/server.mjs"`,
    '',
  ].join('\n');
}

async function fetchNode22Manifest() {
  const baseUrl = 'https://nodejs.org/dist/latest-v22.x';
  const res = await fetch(`${baseUrl}/SHASUMS256.txt`);
  if (!res.ok) throw new Error(`Failed to fetch Node 22 SHASUMS256.txt: HTTP ${res.status}`);
  const text = await res.text();
  const entries = {};
  const patterns = {
    'win-x64': /^([0-9a-f]{64})\s+(node-v22\.\d+\.\d+-win-x64\.zip)$/,
    'macos-arm64': /^([0-9a-f]{64})\s+(node-v22\.\d+\.\d+-darwin-arm64\.tar\.gz)$/,
    'macos-x64': /^([0-9a-f]{64})\s+(node-v22\.\d+\.\d+-darwin-x64\.tar\.gz)$/,
    'linux-x64': /^([0-9a-f]{64})\s+(node-v22\.\d+\.\d+-linux-x64\.tar\.xz)$/,
  };
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    for (const [key, re] of Object.entries(patterns)) {
      const m = line.match(re);
      if (m) {
        entries[key] = { sha256: m[1], filename: m[2], url: `${baseUrl}/${m[2]}` };
      }
    }
  }
  for (const key of Object.keys(patterns)) {
    if (!entries[key]) throw new Error(`Missing Node 22 entry for ${key} in SHASUMS256.txt`);
  }
  return entries;
}

async function downloadAndVerify(entry, cacheDir) {
  const archivePath = path.join(cacheDir, entry.filename);
  console.log(`[package] Downloading ${entry.filename}...`);
  const res = await fetch(entry.url);
  if (!res.ok) throw new Error(`Download failed for ${entry.url}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(archivePath, buf);
  const actual = sha256File(archivePath);
  if (actual !== entry.sha256) {
    throw new Error(`SHA-256 mismatch for ${entry.filename}: expected ${entry.sha256}, got ${actual}`);
  }
  console.log(`[package] Verified SHA-256 for ${entry.filename}`);
  return archivePath;
}

function extractNodeBinary(key, archivePath, destBinPath, tmpDir) {
  const extractDir = path.join(tmpDir, `extract-${key}`);
  fs.mkdirSync(extractDir, { recursive: true });
  fs.mkdirSync(path.dirname(destBinPath), { recursive: true });

  if (key === 'win-x64') {
    execFileSync('unzip', ['-q', '-o', archivePath, '*/node.exe', '-d', extractDir]);
    const topDir = fs.readdirSync(extractDir)[0];
    fs.copyFileSync(path.join(extractDir, topDir, 'node.exe'), destBinPath);
  } else if (key.startsWith('macos-')) {
    execFileSync('tar', ['-xzf', archivePath, '-C', extractDir, '--wildcards', '*/bin/node']);
    const topDir = fs.readdirSync(extractDir)[0];
    fs.copyFileSync(path.join(extractDir, topDir, 'bin', 'node'), destBinPath);
    fs.chmodSync(destBinPath, 0o755);
  } else {
    execFileSync('tar', ['-xJf', archivePath, '-C', extractDir, '--wildcards', '*/bin/node']);
    const topDir = fs.readdirSync(extractDir)[0];
    fs.copyFileSync(path.join(extractDir, topDir, 'bin', 'node'), destBinPath);
    fs.chmodSync(destBinPath, 0o755);
  }
}

async function main() {
  const { tag, outDir } = parseArgs(process.argv.slice(2));
  const serverEntry = path.join(ROOT, 'server', 'dist', 'server.mjs');
  const webIndex = path.join(ROOT, 'web', 'dist', 'index.html');
  if (!fs.existsSync(serverEntry) || !fs.existsSync(webIndex)) {
    throw new Error('Build outputs missing. Run `pnpm build` first.');
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocketgpt-release-'));
  const cacheDir = path.join(workDir, 'cache');
  fs.mkdirSync(cacheDir, { recursive: true });

  try {
    // 1. Universal Portable ZIP (requires Node >= 22)
    const portableStage = path.join(workDir, 'portable', 'PocketGPT');
    copyCommonApp(path.join(portableStage, 'app'));
    copyCommonDocs(portableStage);
    writeTextFile(
      path.join(portableStage, 'Start-PocketGPT.bat'),
      makeWinBat({ bundledNode: false, lan: false }),
      { crlf: true }
    );
    writeTextFile(
      path.join(portableStage, 'Start-PocketGPT-LAN.bat'),
      makeWinBat({ bundledNode: false, lan: true }),
      { crlf: true }
    );
    writeTextFile(
      path.join(portableStage, 'start-pocketgpt.sh'),
      makeUnixScript({ bundledNode: false }),
      { executable: true }
    );
    const termuxSh = fs.readFileSync(path.join(ROOT, 'scripts', 'start-termux.sh'), 'utf8');
    writeTextFile(path.join(portableStage, 'start-termux.sh'), termuxSh, { executable: true });
    execFileSync('zip', ['-rq', path.join(outDir, `PocketGPT-${tag}-portable.zip`), 'PocketGPT'], {
      cwd: path.join(workDir, 'portable'),
    });

    // 2. Direct Android Termux drop-in tarball
    const termuxStage = path.join(workDir, 'termux');
    copyCommonApp(termuxStage);
    writeTextFile(path.join(termuxStage, 'start-termux.sh'), termuxSh, { executable: true });
    execFileSync('tar', ['-czf', path.join(outDir, `PocketGPT-${tag}-termux.tar.gz`), '.'], {
      cwd: termuxStage,
    });

    // 3. Standalone bundles with verified official Node 22 LTS runtime
    const manifest = await fetchNode22Manifest();
    for (const [key, entry] of Object.entries(manifest)) {
      const archivePath = await downloadAndVerify(entry, cacheDir);
      const stageParent = path.join(workDir, `standalone-${key}`);
      const stageRoot = path.join(stageParent, 'PocketGPT');
      copyCommonApp(path.join(stageRoot, 'app'));
      copyCommonDocs(stageRoot);

      const binName = key === 'win-x64' ? 'node.exe' : 'node';
      extractNodeBinary(key, archivePath, path.join(stageRoot, 'runtime', binName), workDir);

      if (key === 'win-x64') {
        writeTextFile(
          path.join(stageRoot, 'Start-PocketGPT.bat'),
          makeWinBat({ bundledNode: true, lan: false }),
          { crlf: true }
        );
        writeTextFile(
          path.join(stageRoot, 'Start-PocketGPT-LAN.bat'),
          makeWinBat({ bundledNode: true, lan: true }),
          { crlf: true }
        );
        execFileSync(
          'zip',
          ['-rq', path.join(outDir, `PocketGPT-${tag}-win-x64-standalone.zip`), 'PocketGPT'],
          { cwd: stageParent }
        );
      } else if (key.startsWith('macos-')) {
        writeTextFile(
          path.join(stageRoot, 'Start-PocketGPT.command'),
          makeMacCommand({ lan: false }),
          { executable: true }
        );
        writeTextFile(
          path.join(stageRoot, 'Start-PocketGPT-LAN.command'),
          makeMacCommand({ lan: true }),
          { executable: true }
        );
        execFileSync(
          'tar',
          ['-czf', path.join(outDir, `PocketGPT-${tag}-${key}-standalone.tar.gz`), 'PocketGPT'],
          { cwd: stageParent }
        );
      } else {
        writeTextFile(
          path.join(stageRoot, 'start-pocketgpt.sh'),
          makeUnixScript({ bundledNode: true }),
          { executable: true }
        );
        execFileSync(
          'tar',
          ['-czf', path.join(outDir, `PocketGPT-${tag}-${key}-standalone.tar.gz`), 'PocketGPT'],
          { cwd: stageParent }
        );
      }
    }

    console.log('[package] Generated release archives:');
    for (const f of fs.readdirSync(outDir).sort()) {
      const mb = (fs.statSync(path.join(outDir, f)).size / 1024 / 1024).toFixed(2);
      console.log(`  - ${f} (${mb} MB)`);
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[package] Failed:', err);
  process.exit(1);
});
