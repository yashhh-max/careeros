import type express from 'express';
import { getTrustedOrigins, resolveCurrentPort } from '../config.js';
import { getMemory } from '../services/memoryStore.js';
import { COOKIE_NAME, parseCookies, verifySessionToken } from '../services/sessionAuth.js';
import { normalizeMemoryGeneration } from '../services/generations.js';
import { handleMemoryRouteError } from './errors.js';
import type { VerifiedRequest } from './types.js';

export function isOriginAllowed(originHeader: string): string | null {
  if (!originHeader || originHeader === 'null') return null;
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return getTrustedOrigins(resolveCurrentPort()).has(parsed.origin) ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Rejects cross-site requests: `Sec-Fetch-Site` must be same-origin, and any
 * `Origin`/`Referer` must match an exactly configured trusted origin.
 */
export function requireTrustedOrigin(req: express.Request, res: express.Response, next: express.NextFunction) {
  res.setHeader('Cache-Control', 'no-store');
  const secFetchSite = req.header('sec-fetch-site');
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    res.status(403).json({ error: 'Cross-site request blocked.' });
    return;
  }
  const origin = req.header('origin');
  if (origin !== undefined) {
    const allowed = isOriginAllowed(origin);
    if (!allowed) {
      res.status(403).json({ error: 'Untrusted request origin.' });
      return;
    }
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Origin', allowed);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    next();
    return;
  }
  const referer = req.header('referer');
  if (!referer) {
    res.status(403).json({ error: 'Missing request origin.' });
    return;
  }
  if (!isOriginAllowed(referer)) {
    res.status(403).json({ error: 'Untrusted request referer.' });
    return;
  }
  next();
}

/** Requires a valid HMAC-signed guest session cookie. */
export function requireVerifiedSession(req: VerifiedRequest, res: express.Response, next: express.NextFunction) {
  res.setHeader('Cache-Control', 'no-store');
  const cookies = parseCookies(req.header('cookie'));
  const sid = verifySessionToken(cookies[COOKIE_NAME]);
  if (!sid) {
    res.status(401).json({ error: 'Valid guest session cookie required.' });
    return;
  }
  req.verifiedSessionId = sid;
  next();
}

/**
 * Requires the `X-Memory-Generation` header to match the session generation,
 * preventing late writes from a pre-reset client generation.
 */
export function requireMemoryGeneration(req: VerifiedRequest, res: express.Response, next: express.NextFunction) {
  const sid = req.verifiedSessionId;
  if (!sid) {
    res.status(401).json({ error: 'Valid guest session cookie required.' });
    return;
  }

  let currentGeneration: string;
  try {
    currentGeneration = normalizeMemoryGeneration(getMemory(sid).generation);
  } catch (err) {
    handleMemoryRouteError(err, res);
    return;
  }

  const providedGeneration = normalizeMemoryGeneration(req.header('X-Memory-Generation'));
  if (!providedGeneration || providedGeneration !== currentGeneration) {
    res.status(409).json({
      error: 'REVISION_CONFLICT',
      message: 'Student memory session generation mismatch. Refresh and retry.',
    });
    return;
  }

  next();
}
