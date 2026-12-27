import {
  AlertTriangle,
  Camera,
  Check,
  Code2,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { api } from '../../api';

export interface PocketUIHostBridge {
  onExpandArtifact?: (title: string, language: 'html' | 'svg', code: string) => void;
  onAutoFixArtifact?: (title: string, language: 'html' | 'svg', errorMsg: string, code: string) => void;
  onSendToAssistant?: (message: string, stateContext?: Record<string, unknown>) => void;
  onToast?: (msg: string) => void;
}

export const PocketUIHostContext = createContext<PocketUIHostBridge>({});

const MAX_SOURCE_BYTES = 300 * 1024;
const MIN_H = 150;
const MAX_H = 720;

/**
 * Rewrite external CDN script/style URLs for Chart.js, KaTeX, and Three.js
 * to the host server's local `/sandbox-libs/` assets so LAN/mobile clients
 * load 2D/3D/math sandboxes offline in <10ms!
 */
export function rewriteOfflineSandboxHtml(
  rawHtml: string,
  origin: string,
  isDark: boolean,
  nonce: string,
  language: 'html' | 'svg' = 'html'
): { html: string; blocked?: string } {
  const cleaned = String(rawHtml || '')
    .replace(/^```(?:html|svg|xml|sandbox)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();

  if (cleaned.length > MAX_SOURCE_BYTES) {
    return { html: '', blocked: `沙盒源码超过安全上限 (${Math.round(cleaned.length / 1024)} KB > 300 KB)` };
  }

  let bodyHtml =
    language === 'svg'
      ? `<div style="display:flex;align-items:center;justify-content:center;min-height:180px;padding:8px;">${cleaned}</div>`
      : cleaned;

  const libBase = `${origin}/sandbox-libs`;

  // Rewrite common CDN URLs -> local LAN vendor libs
  bodyHtml = bodyHtml
    .replace(
      /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)\/[^\s"'<>]*chart(?:\.umd)?(?:\.min)?\.js[^\s"'<>]*/gi,
      `${libBase}/chart.umd.min.js`
    )
    .replace(
      /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)\/[^\s"'<>]*katex(?:\.min)?\.js[^\s"'<>]*/gi,
      `${libBase}/katex/katex.min.js`
    )
    .replace(
      /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)\/[^\s"'<>]*katex(?:\.min)?\.css[^\s"'<>]*/gi,
      `${libBase}/katex/katex.min.css`
    )
    .replace(
      /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|esm\.sh)\/[^\s"'<>]*three(?:\.module)?(?:\.min)?\.js[^\s"'<>]*/gi,
      `${libBase}/three.module.js`
    )
    // Strip <base> tags (Aegis security policy)
    .replace(/<base\b[^>]*>/gi, '');

  // Auto-inject local vendor libs when used without explicit <script>
  const autoTags: string[] = [];
  const usesChart = /\bnew\s+Chart\s*\(/.test(bodyHtml) && !bodyHtml.includes('chart.umd.min.js');
  const usesKatex = /\bkatex\.(?:render|renderToString)\b/.test(bodyHtml) && !bodyHtml.includes('katex.min.js');
  const usesThreeImport =
    /from\s+['"]three['"]|import\s*\(\s*['"]three['"]\s*\)/.test(bodyHtml) &&
    !bodyHtml.includes('type="importmap"');

  if (usesThreeImport) {
    autoTags.push(
      `<script type="importmap">${JSON.stringify({ imports: { three: `${libBase}/three.module.js` } })}<\/script>`
    );
  }
  if (usesChart) {
    autoTags.push(`<script src="${libBase}/chart.umd.min.js"><\/script>`);
  }
  if (usesKatex) {
    autoTags.push(`<link rel="stylesheet" href="${libBase}/katex/katex.min.css">`);
    autoTags.push(`<script src="${libBase}/katex/katex.min.js"><\/script>`);
  }

  const csp = [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${libBase}/`,
    `style-src 'unsafe-inline' ${libBase}/`,
    `font-src ${libBase}/ data:`,
    'img-src data: blob:',
    'media-src data: blob:',
    `connect-src ${libBase}/`,
    "frame-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');

  const themeVars = isDark
    ? `--bg:#181a1f;--surface:#242730;--text:#d4d6de;--text-strong:#ffffff;--muted:#8f96a6;--border:rgba(255,255,255,0.1);--accent:#818cf8;color-scheme:dark;`
    : `--bg:#ffffff;--surface:#f4f5f7;--text:#27272a;--text-strong:#09090b;--muted:#71717a;--border:rgba(15,23,42,0.1);--accent:#4f46e5;color-scheme:light;`;

  const hostStyle = `<style data-pgpt-aegis="1">
:root { ${themeVars} }
:where(*, *::before, *::after) { box-sizing: border-box; }
:where(html, body) {
  margin: 0;
  padding: 12px;
  font-family: "Inter", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.55;
  overflow-x: auto;
}
:where(canvas, svg) { max-width: 100%; }
</style>`;

  const bridgeScript = `<script data-pgpt-aegis="1">
(function () {
  var NONCE = ${JSON.stringify(nonce)};
  var lastH = 0;
  function post(payload) {
    try {
      payload.nonce = NONCE;
      window.parent.postMessage(payload, '*');
    } catch (e) {}
  }
  function measure() {
    var h = Math.ceil(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));
    if (h > 20 && Math.abs(h - lastH) > 2) {
      lastH = h;
      post({ type: 'pgpt-sandbox-height', height: h });
    }
  }
  window.addEventListener('error', function (ev) {
    post({ type: 'pgpt-sandbox-error', message: String((ev && (ev.message || (ev.error && ev.error.message))) || 'Script error').slice(0, 500) });
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    post({ type: 'pgpt-sandbox-error', message: String(r && r.message ? r.message : (r || 'Unhandled rejection')).slice(0, 500) });
  });
  window.addEventListener('message', function (ev) {
    if (!ev || !ev.data || ev.data.nonce !== NONCE) return;
    if (ev.data.type === 'pgpt-sandbox-measure') { lastH = 0; measure(); }
    if (ev.data.type === 'pgpt-sandbox-snapshot') {
      try {
        var cvs = document.querySelector('canvas');
        if (cvs && cvs.toDataURL) {
          post({ type: 'pgpt-sandbox-snapshot-result', dataUrl: cvs.toDataURL('image/png') });
          return;
        }
        var svg = document.querySelector('svg');
        if (svg) {
          var xml = new XMLSerializer().serializeToString(svg);
          post({ type: 'pgpt-sandbox-snapshot-result', svgXml: xml });
          return;
        }
        post({ type: 'pgpt-sandbox-snapshot-result', error: '当前演示中未找到可导出的 Canvas 或 SVG' });
      } catch (err) {
        post({ type: 'pgpt-sandbox-snapshot-result', error: String(err && err.message ? err.message : err) });
      }
    }
  });
  window.addEventListener('load', function () { measure(); setTimeout(measure, 250); });
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(measure).observe(document.documentElement);
  }
  setTimeout(measure, 60);
})();
<\/script>`;

  const headInject = `<meta charset="utf-8"/><meta http-equiv="Content-Security-Policy" content="${csp}"/><meta name="viewport" content="width=device-width,initial-scale=1"/>${hostStyle}${autoTags.join('')}${bridgeScript}`;

  const hasDoc = /<!doctype|<html\b/i.test(bodyHtml);
  if (hasDoc) {
    const headOpen = bodyHtml.search(/<head[^>]*>/i);
    if (headOpen !== -1) {
      const end = bodyHtml.indexOf('>', headOpen) + 1;
      return { html: bodyHtml.slice(0, end) + '\n' + headInject + '\n' + bodyHtml.slice(end) };
    }
    const htmlOpen = bodyHtml.search(/<html[^>]*>/i);
    if (htmlOpen !== -1) {
      const end = bodyHtml.indexOf('>', htmlOpen) + 1;
      return { html: bodyHtml.slice(0, end) + `\n<head>${headInject}</head>\n` + bodyHtml.slice(end) };
    }
  }

  return {
    html: `<!doctype html><html lang="zh-CN"><head>${headInject}</head><body>${bodyHtml}</body></html>`,
  };
}

interface InlineSandboxViewProps {
  html: string;
  language?: 'html' | 'svg';
  title?: string;
  height?: number;
  pending?: boolean;
  onExpand?: () => void;
  onAutoFix?: (errorMsg: string) => void;
}

export function InlineSandboxView({
  html,
  language = 'html',
  title,
  height,
  pending = false,
  onExpand,
  onAutoFix,
}: InlineSandboxViewProps) {
  const hostBridge = useContext(PocketUIHostContext);
  const nonce = useId().replace(/[^a-zA-Z0-9]/g, '') + '_aegis';
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const [isDark, setIsDark] = useState(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );
  const [measuredH, setMeasuredH] = useState<number | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [showCode, setShowCode] = useState(false);
  const [runtimeErr, setRuntimeErr] = useState<string | null>(null);
  const [snapState, setSnapState] = useState<'idle' | 'saving' | 'saved'>('idle');

  // Watch host theme class changes so inline sandbox immediately re-syncs dark/light
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setIsDark(document.documentElement.classList.contains('dark'));
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  const prepared = useMemo(
    () => rewriteOfflineSandboxHtml(html, origin, isDark, nonce, language),
    [html, origin, isDark, nonce, language]
  );

  useEffect(() => {
    setRuntimeErr(null);
  }, [html, reloadKey]);

  useEffect(() => {
    const onMessage = async (ev: MessageEvent) => {
      if (ev.source !== iframeRef.current?.contentWindow) return;
      const d = ev.data as {
        nonce?: string;
        type?: string;
        height?: number;
        message?: string;
        dataUrl?: string;
        svgXml?: string;
        error?: string;
      } | null;
      if (!d || d.nonce !== nonce) return;

      if (d.type === 'pgpt-sandbox-height' && typeof d.height === 'number' && Number.isFinite(d.height)) {
        setMeasuredH(Math.max(MIN_H, Math.min(MAX_H, d.height)));
      } else if (d.type === 'pgpt-sandbox-error' && d.message) {
        setRuntimeErr(String(d.message));
      } else if (d.type === 'pgpt-sandbox-snapshot-result') {
        if (d.error) {
          setSnapState('idle');
          hostBridge.onToast?.(d.error);
          return;
        }
        try {
          const safeTitle = (title || 'sandbox_snapshot').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 36);
          if (d.dataUrl) {
            const resp = await fetch(d.dataUrl);
            const blob = await resp.blob();
            const file = new File([blob], `${safeTitle}_${Date.now().toString().slice(-4)}.png`, {
              type: 'image/png',
            });
            const res = await api.vaultUpload(file, '03-Exports');
            setSnapState('saved');
            hostBridge.onToast?.(`已保存快照至 StudyVault/${res.path}`);
            setTimeout(() => setSnapState('idle'), 2000);
          } else if (d.svgXml) {
            const target = `03-Exports/${safeTitle}_${Date.now().toString().slice(-4)}.svg`;
            await api.vaultWriteFile(target, d.svgXml);
            setSnapState('saved');
            hostBridge.onToast?.(`已保存矢量图至 StudyVault/${target}`);
            setTimeout(() => setSnapState('idle'), 2000);
          }
        } catch (err) {
          setSnapState('idle');
          hostBridge.onToast?.(err instanceof Error ? err.message : '快照保存失败');
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [nonce, title, hostBridge]);

  const fixedHeight =
    typeof height === 'number' && Number.isFinite(height) && height > 0
      ? Math.max(MIN_H, Math.min(MAX_H, height))
      : null;
  const effectiveHeight = fixedHeight ?? measuredH ?? 340;

  const triggerExpand = () => {
    if (onExpand) onExpand();
    else hostBridge.onExpandArtifact?.(title || '交互演示', language, prepared.html || html);
  };

  const triggerAutoFix = () => {
    if (!runtimeErr) return;
    const err = runtimeErr;
    setRuntimeErr(null);
    if (onAutoFix) onAutoFix(err);
    else hostBridge.onAutoFixArtifact?.(title || '交互演示', language, err, html);
  };

  const triggerSnapshot = () => {
    if (!iframeRef.current?.contentWindow) return;
    setSnapState('saving');
    iframeRef.current.contentWindow.postMessage({ nonce, type: 'pgpt-sandbox-snapshot' }, '*');
  };

  return (
    <div className="pgpt-card my-2.5">
      <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-5 h-5 rounded-md bg-violet-500/14 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5" />
          </span>
          <span className="text-xs sm:text-[13px] font-bold text-[var(--text-strong)] truncate">
            {title || '内联交互沙盒'}
          </span>
          <span className="hidden sm:inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 shrink-0">
            <ShieldCheck className="w-3 h-3" /> 离线隔离沙盒
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0 text-[var(--text-secondary)]">
          {!pending && !showCode && (
            <>
              <button
                type="button"
                onClick={triggerSnapshot}
                disabled={snapState === 'saving'}
                title="截取 Canvas / SVG 快照存入 StudyVault"
                className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] cursor-pointer disabled:opacity-40"
              >
                {snapState === 'saved' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Camera className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setReloadKey((k) => k + 1)}
                title="重新运行沙盒"
                className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setShowCode((v) => !v)}
            title="切换源码视图"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={triggerExpand}
            title="在侧边大屏面板展开"
            className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] hover:text-[var(--text-strong)] cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {prepared.blocked ? (
        <div className="p-4 text-xs text-rose-600 dark:text-rose-400">{prepared.blocked}</div>
      ) : pending ? (
        <div className="px-4 py-10 text-center text-xs text-[var(--text-muted)] animate-pulse">
          正在流式构建交互演示源码，完成后自动在离线隔离沙盒中运行...
        </div>
      ) : showCode ? (
        <pre className="p-3.5 text-xs font-mono leading-relaxed overflow-auto max-h-[420px] bg-[#0d0f13] text-neutral-200">
          {html}
        </pre>
      ) : (
        <iframe
          key={`${reloadKey}-${isDark ? 'd' : 'l'}`}
          ref={iframeRef}
          title={title || 'Interactive Sandbox'}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={prepared.html}
          style={{ height: effectiveHeight }}
          className="w-full block border-0 bg-[var(--bg-main)] transition-[height] duration-150"
        />
      )}

      {runtimeErr && (
        <div className="px-3.5 py-2 border-t border-rose-500/20 bg-rose-500/10 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 min-w-0 text-rose-600 dark:text-rose-300">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate" title={runtimeErr}>
              沙盒运行报错：{runtimeErr}
            </span>
          </div>
          <button
            type="button"
            onClick={triggerAutoFix}
            className="px-2.5 py-1 rounded-full bg-rose-600 text-white text-[11px] font-medium hover:opacity-90 cursor-pointer shrink-0"
          >
            一键让 AI 修复
          </button>
        </div>
      )}
    </div>
  );
}
