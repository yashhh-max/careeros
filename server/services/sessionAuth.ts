import crypto from 'node:crypto';

const COOKIE_NAME = 'careeros_sid';
const TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const DEV_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');

export function getSigningKey(): string {
  const key = process.env.SESSION_SIGNING_KEY;
  if (key && key.length >= 16) return key;
  if (process.env.NODE_ENV === 'production' && !process.env.VITEST) {
    throw new Error('SESSION_SIGNING_KEY must be configured in production (min 16 chars).');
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
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [sid, expStr, sig] = parts;
  if (!sid || !expStr || !sig) return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return null;

  const expectedSig = signPayload(`${sid}.${expStr}`, getSigningKey());
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  return sid;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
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
