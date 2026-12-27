import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, ensurePrivateDirs } from './config.js';

const MASTER_KEY_FILE = path.join(DATA_DIR, '.master.key');
let cachedMasterKey: Buffer | null = null;

function getMasterKey(): Buffer {
  if (cachedMasterKey) return cachedMasterKey;
  ensurePrivateDirs();
  if (fs.existsSync(MASTER_KEY_FILE)) {
    const raw = fs.readFileSync(MASTER_KEY_FILE, 'utf8').trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32) {
      cachedMasterKey = buf;
      return buf;
    }
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(MASTER_KEY_FILE, key.toString('hex'), { mode: 0o600 });
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(MASTER_KEY_FILE, 0o600);
    } catch {
      // Ignore
    }
  }
  cachedMasterKey = key;
  return key;
}

export function encryptSecret(plaintext: string): string {
  if (!plaintext) return '';
  const key = getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(encoded: string): string {
  if (!encoded) return '';
  const parts = encoded.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted secret format');
  }
  const [ivHex, tagHex, dataHex] = parts;
  const key = getMasterKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataHex, 'hex')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  const prefix = trimmed.slice(0, 3);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

export function hashPasscode(passcode: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPasscode(passcode: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(passcode, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateRandomHex(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export interface SessionPayload {
  v: number; // passcode version
  exp: number; // unix ms
}

export function signSession(payload: SessionPayload, secret: string): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifySession(
  token: string | undefined,
  secret: string,
  expectedVersion: number
): boolean {
  if (!token) return false;
  const dot = token.indexOf('.');
  if (dot <= 0) return false;
  const data = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SessionPayload;
    if (parsed.v !== expectedVersion) return false;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return false;
    return true;
  } catch {
    return false;
  }
}

// Per-IP login rate limiter (prevents brute-force on shared LAN / public Wi-Fi)
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 5 * 60 * 1000;

interface AttemptRecord {
  count: number;
  resetAt: number;
}

const attemptMap = new Map<string, AttemptRecord>();

export function checkLoginRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const rec = attemptMap.get(ip);
  if (!rec || now >= rec.resetAt) {
    return { allowed: true, retryAfterSec: 0 };
  }
  if (rec.count >= MAX_ATTEMPTS) {
    return { allowed: false, retryAfterSec: Math.ceil((rec.resetAt - now) / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const rec = attemptMap.get(ip);
  if (!rec || now >= rec.resetAt) {
    attemptMap.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    rec.count += 1;
  }
}

export function clearLoginFailures(ip: string): void {
  attemptMap.delete(ip);
}

/**
 * Deterministic HMAC signature for the server-side image proxy (/api/media/proxy).
 * Ensures only server-vetted URLs (from search results / model responses) can be fetched
 * through the server's configured proxy, preventing open-proxy abuse while enabling browser caching.
 */
export function signMediaProxyUrl(rawUrl: string): string {
  const clean = rawUrl.trim();
  const sig = crypto
    .createHmac('sha256', getMasterKey())
    .update(`media-proxy:v1:${clean}`)
    .digest('base64url')
    .slice(0, 24);
  return `/api/media/proxy?url=${encodeURIComponent(clean)}&sig=${sig}`;
}

export function verifyMediaProxySignature(rawUrl: string, sig: string | undefined): boolean {
  if (!rawUrl || !sig) return false;
  const expected = crypto
    .createHmac('sha256', getMasterKey())
    .update(`media-proxy:v1:${rawUrl.trim()}`)
    .digest('base64url')
    .slice(0, 24);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export const SESSION_COOKIE_NAME = 'pgpt_session';
export const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;
