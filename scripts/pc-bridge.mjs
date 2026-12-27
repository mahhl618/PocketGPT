import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const LOCAL_HOST = '127.0.0.1';
const LOCAL_PORT = Number(process.env.POCKET_GPT_BRIDGE_PORT || 3080);
const UPSTREAM_PORT = Number(process.env.POCKET_GPT_UPSTREAM_PORT || 3080);
const CONFIG_PATH = path.join(os.homedir(), '.pocket-gpt-bridge.json');

function isPrivateIpv4(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  const p = ip.split('.').map(Number);
  if (p.some((n) => n < 0 || n > 255)) return false;
  if (p[0] === 10) return true;
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
  if (p[0] === 192 && p[1] === 168) return true;
  return false;
}

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      return {
        expectedInstanceId: parsed.expectedInstanceId || null,
        lastHost: parsed.lastHost || null,
      };
    }
  } catch {
    // ignore corrupt config
  }
  return { expectedInstanceId: null, lastHost: null };
}

function saveConfig(cfg) {
  try {
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf8');
  } catch {
    // non-fatal
  }
}

let config = loadConfig();
let activeTarget = null; // { host, port, instanceId, version, memoryMb, verifiedAt }
let lastProbeAt = 0;

function getDefaultGateways() {
  return new Promise((resolve) => {
    execFile('route', ['print', '0.0.0.0'], { timeout: 2000 }, (err, stdout) => {
      if (err || !stdout) {
        resolve([]);
        return;
      }
      const gateways = new Set();
      for (const line of stdout.split(/\r?\n/)) {
        const m = line.match(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d+\.\d+\.\d+\.\d+)\s+/);
        if (m && isPrivateIpv4(m[1])) {
          gateways.add(m[1]);
        }
      }
      resolve(Array.from(gateways));
    });
  });
}

function probeHealth(host, port = UPSTREAM_PORT, timeoutMs = 900) {
  return new Promise((resolve) => {
    const req = http.request(
      {
        hostname: host,
        port,
        path: '/api/health',
        method: 'GET',
        timeout: timeoutMs,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve({ ok: false, reason: `HTTP ${res.statusCode}` });
          return;
        }
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 4096) req.destroy();
        });
        res.on('end', () => {
          try {
            const json = JSON.parse(body);
            if (!json || json.ok !== true) {
              resolve({ ok: false, reason: 'invalid health' });
              return;
            }
            const instId = typeof json.instanceId === 'string' ? json.instanceId : '';
            // Security Guard: once bound to the host server's instanceId, STRICTLY reject any other server!
            if (config.expectedInstanceId) {
              if (!instId || instId !== config.expectedInstanceId) {
                resolve({ ok: false, reason: 'fingerprint_mismatch' });
                return;
              }
            }
            resolve({
              ok: true,
              host,
              port,
              instanceId: instId,
              version: json.version || '',
              memoryMb: json.memoryMb || 0,
            });
          } catch {
            resolve({ ok: false, reason: 'bad json' });
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, reason: 'timeout' });
    });
    req.on('error', () => resolve({ ok: false, reason: 'network_error' }));
    req.end();
  });
}

async function resolveTarget(force = false) {
  const now = Date.now();
  if (!force && activeTarget && now - activeTarget.verifiedAt < 15_000) {
    return activeTarget;
  }
  if (!force && !activeTarget && now - lastProbeAt < 1500) {
    return null;
  }
  lastProbeAt = now;

  const gateways = await getDefaultGateways();
  const candidates = [];
  if (config.lastHost && isPrivateIpv4(config.lastHost)) candidates.push(config.lastHost);
  for (const gw of gateways) {
    if (!candidates.includes(gw)) candidates.push(gw);
  }

  // Probe all private candidates in parallel for instant failover when hotspot IP changes
  const results = await Promise.all(candidates.map((h) => probeHealth(h, UPSTREAM_PORT, 900)));
  const matched = results.find((r) => r.ok);

  if (matched) {
    activeTarget = { ...matched, verifiedAt: Date.now() };
    let dirty = false;
    if (matched.instanceId && !config.expectedInstanceId) {
      config.expectedInstanceId = matched.instanceId;
      dirty = true;
    }
    if (config.lastHost !== matched.host) {
      config.lastHost = matched.host;
      dirty = true;
    }
    if (dirty) saveConfig(config);
    return activeTarget;
  }

  activeTarget = null;
  return null;
}

function renderOfflineHtml() {
  const fpMask = config.expectedInstanceId
    ? `${config.expectedInstanceId.slice(0, 9)}••••${config.expectedInstanceId.slice(-4)}`
    : '待首次绑定服务端指纹';
  const lastIp = config.lastHost || '尚未记录';

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>PocketGPT · 等待连接自托管服务端</title>
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: #fafafa; color: #171717; padding: 20px; box-sizing: border-box;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #212121; color: #ececec; }
      .card { background: #2a2a2a !important; border-color: #3a3a3a !important; }
      input { background: #212121 !important; color: #ececec !important; border-color: #444 !important; }
      .muted { color: #a3a3a3 !important; }
    }
    .card {
      width: 100%; max-width: 440px; border-radius: 24px; border: 1px solid #e5e5e5;
      background: #fff; padding: 28px; box-shadow: 0 10px 30px rgba(0,0,0,0.06);
    }
    h1 { font-size: 19px; margin: 0 0 8px; }
    .muted { font-size: 13px; color: #666; line-height: 1.65; }
    .pill {
      display: inline-block; margin-top: 10px; padding: 4px 10px; border-radius: 999px;
      font-size: 11px; background: rgba(16,185,129,.12); color: #059669; font-family: monospace;
    }
    .steps { margin: 16px 0; padding-left: 18px; font-size: 13px; line-height: 1.8; }
    .row { display: flex; gap: 8px; margin-top: 14px; }
    input {
      flex: 1; border-radius: 12px; border: 1px solid #d4d4d4; padding: 8px 12px;
      font-size: 13px; font-family: monospace; outline: none;
    }
    button {
      border: 0; border-radius: 12px; padding: 8px 14px; font-size: 13px; font-weight: 500;
      background: #171717; color: #fff; cursor: pointer;
    }
    @media (prefers-color-scheme: dark) { button { background: #fff; color: #171717; } }
    #msg { margin-top: 10px; font-size: 12px; min-height: 18px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>正在寻找你的 PocketGPT 服务端...</h1>
    <div class="muted">
      本机安全桥接已就绪（<code>localhost:${LOCAL_PORT}</code>），每 3 秒自动重连。若当前处于陌生公共 Wi-Fi，桥接器会自动拦截，绝不泄露登录态。
    </div>
    <div class="pill">已锁定实例指纹: ${fpMask}</div>
    <ol class="steps">
      <li>确认电脑已连上<strong>自托管服务端所在设备的热点</strong>（或处于同一局域网）</li>
      <li>确认服务端上的 PocketGPT 已在后台运行（上次 IP：<code>${lastIp}</code>）</li>
    </ol>
    <div class="muted" style="font-size:12px;">如果服务端与电脑同连局域网路由器而非手机热点，可在此填写服务端的新局域网 IP：</div>
    <div class="row">
      <input id="ip" placeholder="例如 192.168.1.x 或 10.0.0.x" value="${config.lastHost || ''}" />
      <button id="btn">验证并连接</button>
    </div>
    <div id="msg" class="muted">正在自动扫描默认网关...</div>
  </div>
  <script>
    const msg = document.getElementById('msg');
    async function check() {
      try {
        const r = await fetch('/__bridge/status');
        const j = await r.json();
        if (j.connected) {
          msg.textContent = '已找到服务端 (' + j.targetHost + ')，正在进入...';
          location.reload();
        }
      } catch {}
    }
    document.getElementById('btn').onclick = async () => {
      const host = document.getElementById('ip').value.trim();
      if (!host) return;
      msg.textContent = '正在核对服务端实例指纹...';
      try {
        const r = await fetch('/__bridge/manual', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ host })
        });
        const j = await r.json();
        if (j.ok) {
          msg.textContent = '指纹核对通过！正在跳转...';
          location.reload();
        } else {
          msg.textContent = '连接失败：' + (j.error || '未能验证为已绑定的服务端');
        }
      } catch (e) {
        msg.textContent = '请求出错';
      }
    };
    setInterval(check, 3000);
    check();
  </script>
</body>
</html>`;
}

function forwardRequest(req, res, target, retryOnFail = true) {
  const headers = { ...req.headers, host: `${target.host}:${target.port}` };
  // Prevent upstream gzip compression buffering on SSE streams
  if (req.url?.startsWith('/api/chat') || req.url?.startsWith('/api/canvas/refine')) {
    delete headers['accept-encoding'];
  }

  const proxyReq = http.request(
    {
      hostname: target.host,
      port: target.port,
      path: req.url,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      const resHeaders = { ...proxyRes.headers };
      const ct = String(resHeaders['content-type'] || '');
      if (ct.includes('text/event-stream')) {
        resHeaders['cache-control'] = 'no-cache, no-transform';
        resHeaders['x-accel-buffering'] = 'no';
      }
      res.writeHead(proxyRes.statusCode || 502, resHeaders);
      if (ct.includes('text/event-stream') && typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', async () => {
    activeTarget = null;
    if (retryOnFail && (req.method === 'GET' || req.method === 'HEAD')) {
      const refreshed = await resolveTarget(true);
      if (refreshed) {
        forwardRequest(req, res, refreshed, false);
        return;
      }
    }
    if (!res.headersSent) {
      if (req.url?.startsWith('/api/')) {
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '自托管服务端暂时离线，桥接器正在自动重连' }));
      } else {
        res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderOfflineHtml());
      }
    } else {
      res.end();
    }
  });

  req.pipe(proxyReq);
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-PocketGPT-Bridge', '1');

  if (req.url === '/__bridge/status' && req.method === 'GET') {
    const target = await resolveTarget(true);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        bridge: true,
        connected: Boolean(target),
        targetHost: target?.host || null,
        expectedInstanceId: config.expectedInstanceId,
        version: target?.version || null,
        memoryMb: target?.memoryMb || null,
      })
    );
    return;
  }

  if (req.url === '/__bridge/manual' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > 2048) req.destroy();
    });
    req.on('end', async () => {
      try {
        const parsed = JSON.parse(body || '{}');
        const host = String(parsed.host || '')
          .trim()
          .replace(/^https?:\/\//, '')
          .replace(/:\d+.*$/, '');
        if (!isPrivateIpv4(host)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: '安全限制：仅允许填写内网私有 IPv4 地址' }));
          return;
        }
        const probe = await probeHealth(host, UPSTREAM_PORT, 1500);
        if (!probe.ok) {
          const reasonMap = {
            fingerprint_mismatch: '该设备的实例指纹与已绑定服务端不匹配，已安全拦截！',
            timeout: '连接超时，请确认服务端在同一局域网且已启动 PocketGPT',
          };
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: false, error: reasonMap[probe.reason] || probe.reason }));
          return;
        }
        activeTarget = { ...probe, verifiedAt: Date.now() };
        config.lastHost = host;
        if (probe.instanceId && !config.expectedInstanceId) {
          config.expectedInstanceId = probe.instanceId;
        }
        saveConfig(config);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, host }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '参数格式错误' }));
      }
    });
    return;
  }

  const target = await resolveTarget(false);
  if (!target) {
    if (req.url?.startsWith('/api/')) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '未检测到已绑定的服务端（已拦截陌生网络）' }));
    } else {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderOfflineHtml());
    }
    return;
  }

  forwardRequest(req, res, target, true);
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    // Already running cleanly in background
    process.exit(0);
  }
  console.error('[PocketGPT Bridge] Error:', err);
  process.exit(1);
});

server.listen(LOCAL_PORT, LOCAL_HOST, () => {
  console.log(`[PocketGPT Bridge] Listening strictly on http://${LOCAL_HOST}:${LOCAL_PORT}`);
  void resolveTarget(true);
});
