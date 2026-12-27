import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { HOST, PORT, WEB_DIST_DIR, getLanUrls } from './config.js';
import { getMeta } from './db.js';
import { approvalRoutes } from './routes/approvals.js';
import { assistRoutes } from './routes/assist.js';
import { authRoutes, requireAuth } from './routes/auth.js';
import { canvasRoutes } from './routes/canvas.js';
import { chatRoutes } from './routes/chat.js';
import { conversationRoutes } from './routes/conversations.js';
import { fileRoutes } from './routes/files.js';
import { mcpRoutes } from './routes/mcp.js';
import { memoryRoutes } from './routes/memories.js';
import { projectRoutes } from './routes/projects.js';
import { providerRoutes } from './routes/providers.js';
import { sideThreadRoutes } from './routes/side-threads.js';
import { studyCardRoutes } from './routes/study-cards.js';
import { taskRoutes } from './routes/tasks.js';
import { vaultRoutes } from './routes/vault.js';
import { startTaskScheduler, stopTaskScheduler } from './scheduler.js';

const app = new Hono();

// Strict privacy & security headers on all responses
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Permissions-Policy', 'geolocation=(), payment=(), usb=()');
});

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    version: '0.13.0',
    instanceId: getMeta('instance_id') || '',
    uptimeSec: Math.round(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
  });
});

app.route('/api/auth', authRoutes);

// All functional APIs require authenticated session cookie
app.use('/api/*', async (c, next) => {
  const reqPath = c.req.path;
  if (reqPath === '/api/health' || reqPath.startsWith('/api/auth/')) {
    await next();
    return;
  }
  return requireAuth(c, next);
});

app.route('/api', providerRoutes);
app.route('/api', projectRoutes);
app.route('/api', conversationRoutes);
app.route('/api', fileRoutes);
app.route('/api', vaultRoutes);
app.route('/api', approvalRoutes);
app.route('/api', memoryRoutes);
app.route('/api', taskRoutes);
app.route('/api', mcpRoutes);
app.route('/api', canvasRoutes);
app.route('/api', assistRoutes);
app.route('/api', sideThreadRoutes);
app.route('/api', studyCardRoutes);
app.route('/api', chatRoutes);

// Serve prebuilt static frontend (zero SSR RAM overhead on the host device)
if (WEB_DIST_DIR) {
  const MIME_TYPES: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
    '.mjs': 'application/javascript; charset=utf-8',
    '.bcmap': 'application/octet-stream',
  };

  const resolvedWebRoot = path.resolve(WEB_DIST_DIR);

  app.get('*', (c) => {
    if (c.req.path.startsWith('/api/')) {
      return c.json({ error: 'Not Found' }, 404);
    }

    const reqRel = c.req.path === '/' ? 'index.html' : c.req.path.replace(/^\/+/, '');
    let candidate = path.resolve(resolvedWebRoot, reqRel);

    if (
      !candidate.startsWith(resolvedWebRoot + path.sep) ||
      !fs.existsSync(candidate) ||
      fs.statSync(candidate).isDirectory()
    ) {
      candidate = path.join(resolvedWebRoot, 'index.html');
    }

    const ext = path.extname(candidate).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    c.header('Content-Type', contentType);
    if (reqRel.startsWith('sandbox-libs/')) {
      // Offline vendor libs (Chart.js, KaTeX, Three.js) loaded by opaque-origin sandbox="allow-scripts" iframes
      c.header('Access-Control-Allow-Origin', '*');
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (reqRel.startsWith('assets/') || reqRel.startsWith('pdfjs-cmaps/')) {
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
    } else {
      c.header('Cache-Control', 'no-cache');
    }
    return c.body(fs.readFileSync(candidate));
  });
}

startTaskScheduler();

const server = serve(
  {
    fetch: app.fetch,
    hostname: HOST,
    port: PORT,
  },
  () => {
    const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    console.log('');
    console.log('===============================================');
    console.log('  PocketGPT v0.13.0 已启动（轻量自托管安全模式）');
    console.log(`  当前内存占用: ${rssMb} MB`);
    console.log(`  静态前端目录: ${WEB_DIST_DIR || '(开发模式，由 Vite 提供)'}`);
    console.log('  访问地址:');
    for (const url of getLanUrls()) {
      console.log(`    -> ${url}`);
    }
    console.log('===============================================');
    console.log('');
  }
);

function shutdown() {
  stopTaskScheduler();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
