import crypto from 'crypto';
import fs from 'fs';
import type { Request, Response } from 'express';
import path from 'path';
import type { PermissionKey, RoleDefinition, UserRole } from '../shared/types.ts';

function resolveSessionSecret(): string {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  const secretDir = path.resolve(process.cwd(), 'data');
  const secretFile = path.join(secretDir, '.session-secret');
  try {
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, 'utf8').trim();
      if (saved.length >= 32) return saved;
    }
    fs.mkdirSync(secretDir, { recursive: true });
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

// Session signing secret: uses env var if provided, otherwise persisted per-install secret
const SESSION_SECRET = resolveSessionSecret();

export const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 365 days (until explicit logout)
export const SESSION_COOKIE_NAME = 'atlas_session';

export interface SessionPayload {
  userId: string;
  sessionId?: string;
  role: UserRole;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

export function signSessionToken(payload: Omit<SessionPayload, 'exp'>): string {
  const fullPayload: SessionPayload = {
    ...payload,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!decoded.userId || !decoded.role || typeof decoded.exp !== 'number') return null;
    if (Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || typeof auth !== 'string') return null;
  if (auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  return null;
}

export function parseCookies(cookieHeader: string | undefined | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function generateSessionToken(): { rawToken: string; tokenHash: string; expiresAt: string } {
  const rawToken = `atlas_sess_${crypto.randomBytes(32).toString('hex')}`;
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  return { rawToken, tokenHash, expiresAt };
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function isHttpsRequest(req?: Request): boolean {
  if (!req) return true;
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

export function setSessionCookie(
  res: Response,
  rawToken: string,
  maxAgeMs: number = SESSION_TTL_MS,
  req?: Request
): void {
  const maxAgeSec = Math.max(60, Math.floor(maxAgeMs / 1000));
  const expiresUtc = new Date(Date.now() + maxAgeMs).toUTCString();
  const attrs = isHttpsRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned'
    : 'HttpOnly; SameSite=Lax';
  const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; Path=/; Max-Age=${maxAgeSec}; Expires=${expiresUtc}; ${attrs}`;
  res.append('Set-Cookie', cookie);
}

export function clearSessionCookie(res: Response, req?: Request): void {
  const attrs = isHttpsRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned'
    : 'HttpOnly; SameSite=Lax';
  const cookie = `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; ${attrs}`;
  res.append('Set-Cookie', cookie);
}

export function verifyCsrfForCookieAuth(req: Request): boolean {
  const xrw = req.headers['x-requested-with'];
  if (typeof xrw === 'string' && xrw.toLowerCase() === 'xmlhttprequest') {
    return true;
  }
  const forwardedHost = req.headers['x-forwarded-host'];
  const expectedHost = (
    typeof forwardedHost === 'string' && forwardedHost.trim()
      ? forwardedHost.split(',')[0].trim()
      : req.headers.host || ''
  ).toLowerCase();

  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader.trim()) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      return Boolean(expectedHost && originHost === expectedHost);
    } catch {
      return false;
    }
  }
  const refererHeader = req.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader.trim()) {
    try {
      const refHost = new URL(refererHeader).host.toLowerCase();
      return Boolean(expectedHost && refHost === expectedHost);
    } catch {
      return false;
    }
  }
  return false;
}

export function normalizeIp(rawIp: string | undefined | null): string {
  if (!rawIp) return '127.0.0.1';
  let ip = rawIp.split(',')[0]?.trim() || '127.0.0.1';
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  if (ip === '::1') {
    ip = '127.0.0.1';
  }
  return ip;
}

export function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return normalizeIp(xff);
  }
  const cfIp = req.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim()) {
    return normalizeIp(cfIp);
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return normalizeIp(realIp);
  }
  return normalizeIp(req.ip || req.socket?.remoteAddress);
}

/**
 * Strictly confines any relative user-supplied path inside baseDir.
 * Throws an error if the normalized path escapes baseDir.
 */
export function resolveConfinedPath(baseDir: string, relativePath: string = ''): string {
  const resolvedBase = path.resolve(baseDir);
  const cleaned = String(relativePath || '').replace(/^\/+/, '');
  const resolvedTarget = path.resolve(resolvedBase, cleaned);

  if (resolvedTarget !== resolvedBase && !resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Access denied: path escapes server workspace boundary');
  }
  return resolvedTarget;
}

// ---------------------------------------------------------------------------
// RFC 6238 TOTP Two-Factor Authentication (Pure Node.js crypto)
// ---------------------------------------------------------------------------
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(str: string): Buffer {
  const cleaned = str.toUpperCase().replace(/=+$/, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildTotpUri(username: string, issuer: string, secret: string): string {
  const cleanIssuer = encodeURIComponent(issuer || 'ATLAS HOST');
  const cleanUser = encodeURIComponent(username);
  return `otpauth://totp/${cleanIssuer}:${cleanUser}?secret=${secret}&issuer=${cleanIssuer}&algorithm=SHA1&digits=6&period=30`;
}

export function computeTotpCode(secret: string, timeStepOffset: number = 0): string {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + timeStepOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string): boolean {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = computeTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(clean), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// API Tokens & Rate Limiting
// ---------------------------------------------------------------------------
export function generateApiToken(): { rawToken: string; prefix: string; tokenHash: string } {
  const raw = `atlas_${crypto.randomBytes(24).toString('hex')}`;
  const prefix = raw.slice(0, 14);
  const tokenHash = crypto.createHash('sha256').update(raw).digest('hex');
  return { rawToken: raw, prefix, tokenHash };
}

export function hashApiToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(
  key: string,
  maxRequests: number = 120,
  windowMs: number = 60_000
): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  const existing = rateBuckets.get(key);
  if (!existing || now > existing.resetAt) {
    const bucket = { count: 1, resetAt: now + windowMs };
    rateBuckets.set(key, bucket);
    return { allowed: true, remaining: Math.max(0, maxRequests - 1), resetAt: bucket.resetAt };
  }
  existing.count += 1;
  if (existing.count > maxRequests) {
    return { allowed: false, remaining: 0, resetAt: existing.resetAt };
  }
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.count),
    resetAt: existing.resetAt,
  };
}

// ---------------------------------------------------------------------------
// RBAC Helpers
// ---------------------------------------------------------------------------
export function isAdminRole(role: UserRole): boolean {
  return role === 'super_admin' || role === 'admin';
}

export function isStaffRole(role: UserRole): boolean {
  return (
    role === 'super_admin' ||
    role === 'admin' ||
    role === 'support' ||
    role === 'moderator' ||
    role === 'readonly_staff'
  );
}

export function hasPermission(
  role: UserRole,
  customRoleId: string | undefined,
  roles: RoleDefinition[],
  permission: PermissionKey
): boolean {
  if (role === 'super_admin' || role === 'admin') return true;
  if (role === 'user') return false;
  const def = roles.find((r) => r.id === (customRoleId || role));
  if (!def) return false;
  return def.permissions.includes(permission);
}
