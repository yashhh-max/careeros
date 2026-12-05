import type express from 'express';
import type { VerifiedRequest } from './types.js';

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  maxKeys: number;
  globalMaxRequests?: number;
  keyFn: (req: VerifiedRequest) => string;
  message: string;
}

export interface BoundedRateLimiter {
  check(req: VerifiedRequest, res: express.Response): boolean;
  middleware(req: VerifiedRequest, res: express.Response, next: express.NextFunction): void;
  stop(): void;
}

function rejectRateLimited(
  res: express.Response,
  oldestHitMs: number,
  windowMs: number,
  now: number,
  limit: number,
  message: string
): false {
  const retryAfterSec = Math.max(1, Math.ceil((oldestHitMs + windowMs - now) / 1000));
  res.setHeader('Retry-After', String(retryAfterSec));
  res.setHeader('X-RateLimit-Limit', String(limit));
  res.setHeader('X-RateLimit-Remaining', '0');
  res.status(429).json({ error: message, retryAfterSeconds: retryAfterSec });
  return false;
}

/**
 * Bounded in-memory sliding-window rate limiter. Per-process by design (the
 * app targets a single free-tier instance); state resets on restart.
 */
export function createBoundedSlidingWindowLimiter(options: RateLimiterOptions): BoundedRateLimiter {
  const hits = new Map<string, number[]>();
  let globalHits: number[] = [];
  const { windowMs, maxRequests, maxKeys, globalMaxRequests, keyFn, message } = options;

  const prune = (now: number) => {
    const cutoff = now - windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const recent = timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) {
        hits.delete(key);
      } else {
        hits.set(key, recent);
      }
    }
    if (globalMaxRequests !== undefined) {
      globalHits = globalHits.filter((t) => t > cutoff);
    }
  };

  const cleanup = setInterval(() => {
    prune(Date.now());
  }, windowMs);
  cleanup.unref();

  return {
    check(req: VerifiedRequest, res: express.Response): boolean {
      const now = Date.now();
      const cutoff = now - windowMs;

      if (globalMaxRequests !== undefined) {
        globalHits = globalHits.filter((t) => t > cutoff);
        if (globalHits.length >= globalMaxRequests) {
          return rejectRateLimited(res, globalHits[0], windowMs, now, globalMaxRequests, message);
        }
      }

      const key = keyFn(req);
      let recent = (hits.get(key) || []).filter((t) => t > cutoff);
      if (recent.length >= maxRequests) {
        return rejectRateLimited(res, recent[0], windowMs, now, maxRequests, message);
      }

      if (!hits.has(key) && hits.size >= maxKeys) {
        prune(now);
        while (hits.size >= maxKeys) {
          const oldestKey = hits.keys().next().value;
          if (!oldestKey) break;
          hits.delete(oldestKey);
        }
      }

      recent = [...recent, now];
      hits.delete(key);
      hits.set(key, recent);
      if (globalMaxRequests !== undefined) {
        globalHits.push(now);
      }

      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(maxRequests - recent.length));
      return true;
    },
    middleware(req: VerifiedRequest, res: express.Response, next: express.NextFunction) {
      if (this.check(req, res)) {
        next();
      }
    },
    stop() {
      clearInterval(cleanup);
    },
  };
}

const apiIngressLimiter = createBoundedSlidingWindowLimiter({
  windowMs: 60_000,
  maxRequests: 120,
  maxKeys: 10_000,
  keyFn: (req) => req.ip || 'unknown',
  message: 'Too many API requests. Please try again shortly.',
});

const bootstrapAdmissionLimiter = createBoundedSlidingWindowLimiter({
  windowMs: 60_000,
  maxRequests: 30,
  maxKeys: 10_000,
  globalMaxRequests: 200,
  keyFn: (req) => req.ip || 'unknown',
  message: 'Too many new session requests. Please try again shortly.',
});

const aiQuotaLimiter = createBoundedSlidingWindowLimiter({
  windowMs: 60_000,
  maxRequests: 20,
  maxKeys: 10_000,
  globalMaxRequests: Number(process.env.AI_GLOBAL_MAX_PER_MIN) || 120,
  keyFn: (req) => req.verifiedSessionId || 'unverified',
  message: 'Too many AI requests. Please slow down to protect free-tier Gemini quota.',
});

const recoveryLimiter = createBoundedSlidingWindowLimiter({
  windowMs: 60_000,
  maxRequests: 10,
  maxKeys: 10_000,
  globalMaxRequests: 60,
  keyFn: (req) => req.verifiedSessionId || 'unverified',
  message: 'Too many session recovery requests. Please wait a moment and try again.',
});

export const apiIngressMiddleware: express.RequestHandler = (req, res, next) => {
  apiIngressLimiter.middleware(req as VerifiedRequest, res, next);
};

export const bootstrapAdmissionLimiterCheck = (req: express.Request, res: express.Response): boolean =>
  bootstrapAdmissionLimiter.check(req as VerifiedRequest, res);

export const aiRateLimitMiddleware: express.RequestHandler = (req, res, next) => {
  aiQuotaLimiter.middleware(req as VerifiedRequest, res, next);
};

export const recoveryRateLimitMiddleware: express.RequestHandler = (req, res, next) => {
  recoveryLimiter.middleware(req as VerifiedRequest, res, next);
};

export function stopRateLimiters(): void {
  apiIngressLimiter.stop();
  bootstrapAdmissionLimiter.stop();
  aiQuotaLimiter.stop();
  recoveryLimiter.stop();
}
