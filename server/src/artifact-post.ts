/**
 * Server-side Post-Processor & Aegis Admission Guard for HTML/SVG Artifacts.
 * - Enforces source size limit (300 KB) & strips unsafe <base> tags
 * - Strips accidental markdown fences
 * - Injects PocketGPT light/dark host design tokens + runtime error bridge
 * (Client-side InlineSandboxView also rewrites CDN libs to offline `/sandbox-libs/` dynamically per host origin.)
 */

const MAX_ARTIFACT_BYTES = 300 * 1024;

const HOST_STYLE_SNIPPET = `<style data-pgpt-host="1">
:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --surface: #f4f5f7;
  --text: #27272a;
  --text-strong: #09090b;
  --muted: #71717a;
  --border: rgba(15, 23, 42, 0.1);
  --accent: #4f46e5;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #181a1f;
    --surface: #242730;
    --text: #d4d6de;
    --text-strong: #ffffff;
    --muted: #8f96a6;
    --border: rgba(255, 255, 255, 0.1);
    --accent: #818cf8;
  }
}
:where(*, *::before, *::after) { box-sizing: border-box; }
:where(html, body) {
  margin: 0;
  padding: 12px;
  font-family: "Inter", "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.55;
}
</style>`;

const ERROR_BRIDGE_SCRIPT = `<script data-pgpt-guard="1">
(function () {
  function report(msg) {
    try {
      window.parent.postMessage({ type: 'pgpt-artifact-error', message: String(msg || 'Runtime error').slice(0, 500) }, '*');
    } catch (e) {}
  }
  window.addEventListener('error', function (ev) {
    report(ev && (ev.message || (ev.error && ev.error.message)) || 'Script error');
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    report(r && r.message ? r.message : String(r || 'Unhandled promise rejection'));
  });
})();
</script>`;

export function postProcessArtifactCode(code: string, language: 'html' | 'svg'): string {
  const cleaned = String(code || '')
    .replace(/^```(?:html|svg|xml|sandbox)?\s*/i, '')
    .replace(/```\s*$/, '')
    .replace(/<base\b[^>]*>/gi, '')
    .trim();

  if (cleaned.length > MAX_ARTIFACT_BYTES) {
    return `<!doctype html><html><body style="font-family:sans-serif;padding:16px;color:#e11d48;">Artifact 源码超过安全上限（300 KB），已拦截渲染。</body></html>`;
  }

  if (language === 'svg') {
    return cleaned;
  }

  if (cleaned.includes('data-pgpt-guard="1"')) {
    return cleaned;
  }

  const headClose = cleaned.search(/<\/head>/i);
  if (headClose !== -1) {
    return (
      cleaned.slice(0, headClose) +
      '\n' +
      HOST_STYLE_SNIPPET +
      '\n' +
      ERROR_BRIDGE_SCRIPT +
      '\n' +
      cleaned.slice(headClose)
    );
  }

  const htmlOpen = cleaned.search(/<html[^>]*>/i);
  if (htmlOpen !== -1) {
    const endTag = cleaned.indexOf('>', htmlOpen) + 1;
    return (
      cleaned.slice(0, endTag) +
      '\n<head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>' +
      HOST_STYLE_SNIPPET +
      ERROR_BRIDGE_SCRIPT +
      '</head>\n' +
      cleaned.slice(endTag)
    );
  }

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
${HOST_STYLE_SNIPPET}
${ERROR_BRIDGE_SCRIPT}
</head>
<body>
${cleaned}
</body>
</html>`;
}
