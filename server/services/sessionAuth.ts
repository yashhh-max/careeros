import crypto from 'node:crypto';

const COOKIE_NAME = 'careeros_sid';
const TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DEV_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');
const VALID_SID_RE = /^[a-zA-Z0-9_-]{8,64}$/;
const VALID_EXP_RE = /^\d{1,16}$/;
const VALID_SIG_RE = /^[A-Za-z0-9_-]+$/;
const PLACEHOLDER_KEY_RE = /^(your_|change[-_]?me|placeholder|example|default|secret)/i;

export function isStrongSigningKey(key: string): boolean {
  if (!key || key !== key.trim() || PLACEHOLDER_KEY_RE.test(key)) {
    return false;
  }
  if (new Set(key).size < 8) {
    return false;
  }
  if (/^[0-9a-f]+$/i.test(key)) {
    return key.length >= 64;
  }
  return Buffer.byteLength(key, 'utf8') >= 32;
}

export function getSigningKey(): string {
  const key = process.env.SESSION_SIGNING_KEY;
  if (key) {
    if (!isStrongSigningKey(key)) {
      throw new Error('SESSION_SIGNING_KEY must be generated from at least 32 random bytes.');
    }
    return key;
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SIGNING_KEY must be configured in production from at least 32 random bytes.');
  }
  return DEV_FALLBACK_KEY;
}

function signPayload(payload: string, key: string): string {
  return crypto.createHmac('sha256', key).update(payload).digest('base64url');
}

export function issueSessionToken(): { sid: string; token: string } {
  const sid = `guest-${crypto.randomBytes(16).toString('hex')}`;
  const exp = Date.now() + TTL_MS;
  const payload = `${sid}.${exp}`;
  const sig = signPayload(payload, getSigningKey());
  return { sid, token: `${payload}.${sig}` };
}

export function verifySessionToken(token: string | undefined): string | null {
  if (!token || typeof token !== 'string' || token.length > 512) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [sid, expStr, sig] = parts;
  if (!sid || !expStr || !sig) return null;
  if (!VALID_SID_RE.test(sid) || !VALID_EXP_RE.test(expStr) || !VALID_SIG_RE.test(sig)) {
    return null;
  }
  const exp = Number(expStr);
  if (!Number.isSafeInteger(exp) || Date.now() > exp) return null;

  const expectedSig = signPayload(`${sid}.${expStr}`, getSigningKey());
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return sid;
}

function safeDecodeCookieValue(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = safeDecodeCookieValue(v);
  }
  return out;
}

export function buildSessionCookie(token: string, isProd: boolean): string {
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.floor(TTL_MS / 1000)}`,
  ];
  if (isProd) parts.push('Secure');
  return parts.join('; ');
}

export { COOKIE_NAME };
