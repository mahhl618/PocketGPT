import { Hono, type Context, type Next } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { TRUST_PROXY } from '../config.js';
import { getMeta, setMeta } from '../db.js';
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SEC,
  checkLoginRateLimit,
  clearLoginFailures,
  hashPasscode,
  recordLoginFailure,
  signSession,
  verifyPasscode,
  verifySession,
} from '../security.js';

function getClientIp(c: Context): string {
  if (TRUST_PROXY) {
    const forwarded = (c.req.header('x-forwarded-for') || '').split(',')[0]?.trim();
    if (forwarded) return forwarded;
    const realIp = (c.req.header('x-real-ip') || '').trim();
    if (realIp) return realIp;
  }
  const raw =
    (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming
      ?.socket?.remoteAddress || 'unknown';
  return raw;
}

function isInitialized(): boolean {
  return Boolean(getMeta('passcode_hash') && getMeta('passcode_salt'));
}

function isAuthenticated(c: Context): boolean {
  if (!isInitialized()) return false;
  const token = getCookie(c, SESSION_COOKIE_NAME);
  const secret = getMeta('session_secret') || '';
  const version = Number(getMeta('passcode_version') || '1');
  return verifySession(token, secret, version);
}

function issueSessionCookie(c: Context): void {
  const secret = getMeta('session_secret') || '';
  const version = Number(getMeta('passcode_version') || '1');
  const token = signSession(
    { v: version, exp: Date.now() + SESSION_MAX_AGE_SEC * 1000 },
    secret
  );
  const forwardedProto = (c.req.header('x-forwarded-proto') || '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  const isHttps =
    (TRUST_PROXY && forwardedProto === 'https') || c.req.url.startsWith('https://');
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttps,
    path: '/',
    maxAge: SESSION_MAX_AGE_SEC,
  });
}

export async function requireAuth(c: Context, next: Next): Promise<Response | void> {
  if (!isInitialized()) {
    return c.json({ error: '尚未设置访问口令', code: 'NOT_INITIALIZED' }, 401);
  }
  if (!isAuthenticated(c)) {
    return c.json({ error: '未登录或会话已过期', code: 'UNAUTHORIZED' }, 401);
  }
  await next();
}

export const authRoutes = new Hono();

authRoutes.get('/status', (c) => {
  return c.json({
    initialized: isInitialized(),
    authenticated: isAuthenticated(c),
  });
});

authRoutes.post('/setup', async (c) => {
  if (isInitialized()) {
    return c.json({ error: '访问口令已设置，请直接登录' }, 400);
  }
  const body = (await c.req.json().catch(() => ({}))) as { passcode?: string };
  const passcode = String(body.passcode || '').trim();
  if (passcode.length < 6) {
    return c.json({ error: '为了保障局域网安全，口令至少需要 6 位字符' }, 400);
  }
  const { salt, hash } = hashPasscode(passcode);
  setMeta('passcode_salt', salt);
  setMeta('passcode_hash', hash);
  setMeta('passcode_version', '1');
  issueSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.post('/login', async (c) => {
  if (!isInitialized()) {
    return c.json({ error: '请先设置访问口令' }, 400);
  }
  const ip = getClientIp(c);
  const limit = checkLoginRateLimit(ip);
  if (!limit.allowed) {
    return c.json(
      { error: `尝试次数过多，请 ${limit.retryAfterSec} 秒后重试` },
      429
    );
  }

  const body = (await c.req.json().catch(() => ({}))) as { passcode?: string };
  const passcode = String(body.passcode || '').trim();
  const salt = getMeta('passcode_salt') || '';
  const hash = getMeta('passcode_hash') || '';

  if (!passcode || !verifyPasscode(passcode, salt, hash)) {
    recordLoginFailure(ip);
    return c.json({ error: '访问口令不正确' }, 401);
  }

  clearLoginFailures(ip);
  issueSessionCookie(c);
  return c.json({ ok: true });
});

authRoutes.post('/logout', (c) => {
  deleteCookie(c, SESSION_COOKIE_NAME, { path: '/' });
  return c.json({ ok: true });
});

authRoutes.post('/change-passcode', requireAuth, async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    currentPasscode?: string;
    newPasscode?: string;
  };
  const currentPasscode = String(body.currentPasscode || '').trim();
  const newPasscode = String(body.newPasscode || '').trim();

  if (newPasscode.length < 6) {
    return c.json({ error: '新口令至少需要 6 位字符' }, 400);
  }

  const salt = getMeta('passcode_salt') || '';
  const hash = getMeta('passcode_hash') || '';
  if (!verifyPasscode(currentPasscode, salt, hash)) {
    return c.json({ error: '当前口令不正确' }, 401);
  }

  const next = hashPasscode(newPasscode);
  const nextVersion = Number(getMeta('passcode_version') || '1') + 1;
  setMeta('passcode_salt', next.salt);
  setMeta('passcode_hash', next.hash);
  setMeta('passcode_version', String(nextVersion));
  issueSessionCookie(c);

  return c.json({ ok: true });
});
