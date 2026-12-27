import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveVaultPath } from './vault.js';

export interface StagedInputFile {
  filename: string;
  absPath: string;
}

export interface FileExportWidgetPayload {
  id: string;
  type: 'file_export';
  filename: string;
  relPath: string;
  format: string;
  sizeBytes: number;
  downloadUrl: string;
  previewUrl: string;
  summary: string;
  isImage?: boolean;
}

export interface PythonRunResult {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  generatedFiles: string[];
  exportWidgets: FileExportWidgetPayload[];
  durationMs: number;
}

const MAX_OUTPUT_CHARS = 24_000;
const PYTHON_TIMEOUT_MS = 25_000;

function detectPythonBin(): string {
  return process.platform === 'win32' ? 'python' : 'python3';
}

export function buildFileExportWidgetFromVaultPath(
  relPosix: string,
  summaryOverride?: string
): FileExportWidgetPayload | null {
  try {
    const { absPath } = resolveVaultPath(relPosix);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return null;
    const stat = fs.statSync(absPath);
    const filename = path.basename(absPath);
    const ext = path.extname(filename).toLowerCase().replace(/^\./, '') || 'file';
    const isImage = ['png', 'jpg', 'jpeg', 'webp', 'svg', 'gif'].includes(ext);
    return {
      id: crypto.randomUUID(),
      type: 'file_export',
      filename,
      relPath: relPosix,
      format: ext,
      sizeBytes: stat.size,
      downloadUrl: `/api/vault/download?path=${encodeURIComponent(relPosix)}`,
      previewUrl: `/api/vault/download?path=${encodeURIComponent(relPosix)}&inline=1`,
      summary: summaryOverride || (isImage ? 'Python 沙盒生成图像' : `Python 沙盒生成文件 (.${ext})`),
      isImage,
    };
  } catch {
    return null;
  }
}

/**
 * Ephemeral on-demand Python runner (T02).
 * Confined to StudyVault/03-Exports with strict 25s timeout and immediate process termination.
 * Supports staging current conversation attachments into `_inputs/` so scripts can read user files.
 */
export async function runApprovedPython(
  code: string,
  subdir = '03-Exports',
  stagedInputs: StagedInputFile[] = []
): Promise<PythonRunResult> {
  const { absPath: workDir, vaultRoot } = resolveVaultPath(subdir || '03-Exports');
  if (!fs.existsSync(workDir)) {
    fs.mkdirSync(workDir, { recursive: true });
  }

  // Stage uploaded conversation attachments into _inputs/ (read-only copy for scripts)
  const inputsDir = path.join(workDir, '_inputs');
  if (stagedInputs.length > 0) {
    fs.mkdirSync(inputsDir, { recursive: true });
    for (const item of stagedInputs) {
      try {
        if (fs.existsSync(item.absPath)) {
          const safeName = path.basename(item.filename).replace(/[\\/:*?"<>|]/g, '_');
          if (safeName) {
            fs.copyFileSync(item.absPath, path.join(inputsDir, safeName));
          }
        }
      } catch {
        // non-fatal
      }
    }
  }

  // Snapshot mtimes before run so we detect both newly created AND updated files!
  const beforeMtimes = new Map<string, number>();
  for (const name of fs.readdirSync(workDir)) {
    if (name.startsWith('_') || name.startsWith('.')) continue;
    const full = path.join(workDir, name);
    try {
      const stat = fs.statSync(full);
      if (stat.isFile()) beforeMtimes.set(full, stat.mtimeMs);
    } catch {
      // ignore
    }
  }

  const started = Date.now();
  const pythonBin = detectPythonBin();

  const childEnv: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: workDir,
    TEMP: workDir,
    PYTHONUTF8: '1',
    PYTHONIOENCODING: 'utf-8',
    MPLBACKEND: 'Agg',
    STUDY_VAULT_EXPORTS: workDir,
    POCKETGPT_INPUTS_DIR: inputsDir,
  };

  return new Promise((resolve) => {
    const child = spawn(pythonBin, ['-I', '-c', code], {
      cwd: workDir,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, PYTHON_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < MAX_OUTPUT_CHARS) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < MAX_OUTPUT_CHARS) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        ok: false,
        exitCode: -1,
        stdout,
        stderr: `无法启动 ${pythonBin}：${err.message}（若在手机 Termux 中，可运行 pkg install python 安装）`,
        generatedFiles: [],
        exportWidgets: [],
        durationMs: Date.now() - started,
      });
    });

    child.on('close', (exitCode) => {
      clearTimeout(timer);
      const afterNames = fs.existsSync(workDir) ? fs.readdirSync(workDir) : [];
      const generatedFiles: string[] = [];
      const exportWidgets: FileExportWidgetPayload[] = [];

      for (const name of afterNames) {
        if (name.startsWith('_') || name.startsWith('.')) continue;
        const full = path.join(workDir, name);
        try {
          const stat = fs.statSync(full);
          if (!stat.isFile()) continue;
          const prevMtime = beforeMtimes.get(full);
          if (prevMtime === undefined || stat.mtimeMs > prevMtime) {
            const rel = path.relative(vaultRoot, full).replace(/\\/g, '/');
            generatedFiles.push(rel);
            const w = buildFileExportWidgetFromVaultPath(rel);
            if (w) exportWidgets.push(w);
          }
        } catch {
          // ignore
        }
      }

      if (timedOut) {
        stderr = `${stderr}\n[已触发 25 秒安全超时，子进程已终止并释放内存]`.trim();
      }
      resolve({
        ok: !timedOut && exitCode === 0,
        exitCode,
        stdout: stdout.slice(0, MAX_OUTPUT_CHARS),
        stderr: stderr.slice(0, MAX_OUTPUT_CHARS),
        generatedFiles,
        exportWidgets,
        durationMs: Date.now() - started,
      });
    });
  });
}
