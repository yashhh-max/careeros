import type express from 'express';
import helmet from 'helmet';
import { getSigningKey } from './services/sessionAuth.js';

const DEFAULT_PORT = 8080;

export const PORT =
  process.env.PORT !== undefined && process.env.PORT !== '' ? Number(process.env.PORT) : DEFAULT_PORT;

export const isProduction = process.env.NODE_ENV === 'production';

export interface AddressableServer {
  address: () => unknown;
}

const serverRef: { current?: AddressableServer } = {};

/** Registers the live HTTP server so origin checks can resolve the real bound port. */
export function setActiveServer(server: AddressableServer): void {
  serverRef.current = server;
}

export function resolveActivePort(httpServer?: AddressableServer): number {
  const addr = httpServer?.address();
  if (addr && typeof addr === 'object' && 'port' in addr && typeof (addr as { port: unknown }).port === 'number') {
    return (addr as { port: number }).port;
  }
  return PORT;
}

/** Resolves the port of the live server, falling back to the configured one. */
export function resolveCurrentPort(): number {
  return resolveActivePort(serverRef.current);
}

/**
 * Exact browser origins allowed to call the API. Never a wildcard: production
 * requires an explicit `APP_ORIGIN` (or an HTTPS platform-provided URL), while
 * development allows the local Vite origins and the API port itself.
 */
export function getTrustedOrigins(activePort = PORT): Set<string> {
  const configured = (process.env.APP_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const origins = new Set<string>();
  for (const entry of configured) {
    if (entry === '*') {
      throw new Error('APP_ORIGIN must not be a wildcard (*).');
    }
    const parsed = new URL(entry);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Invalid APP_ORIGIN protocol: ${entry}`);
    }
    origins.add(parsed.origin);
  }
  if (origins.size === 0) {
    if (isProduction) {
      const renderUrl = process.env.RENDER_EXTERNAL_URL?.trim();
      if (renderUrl) {
        const parsed = new URL(renderUrl);
        if (parsed.protocol === 'https:') {
          origins.add(parsed.origin);
        }
      }
      if (origins.size === 0) {
        throw new Error('Production startup requires APP_ORIGIN or an HTTPS RENDER_EXTERNAL_URL.');
      }
    } else {
      origins.add('http://localhost:5173');
      origins.add('http://127.0.0.1:5173');
      origins.add(`http://localhost:${activePort}`);
      origins.add(`http://127.0.0.1:${activePort}`);
    }
  }
  return origins;
}

/** Fails fast at startup when signing keys or allowed origins are invalid. */
export function validateStartupConfig(): void {
  getSigningKey();
  getTrustedOrigins();
}

/** Trusts only the configured number of reverse-proxy hops, never all headers. */
export function applyTrustProxy(app: express.Express): void {
  const trustProxyRaw = process.env.TRUST_PROXY?.trim();
  if (trustProxyRaw === '1' || trustProxyRaw === 'true') {
    app.set('trust proxy', 1);
  } else if (trustProxyRaw && /^\d+$/.test(trustProxyRaw) && Number(trustProxyRaw) > 0) {
    app.set('trust proxy', Number(trustProxyRaw));
  } else if (isProduction && trustProxyRaw !== '0' && trustProxyRaw !== 'false') {
    app.set('trust proxy', 1);
  } else {
    app.set('trust proxy', false);
  }
}

/**
 * Security headers for the bundled SPA: same-origin scripts/styles only, no
 * inline script, no framing. `upgrade-insecure-requests` is production-only so
 * local HTTP development is not rewritten to HTTPS.
 */
export function createSecurityHeaders(): express.RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", 'https:'],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: isProduction ? [] : null,
      },
    },
  });
}
