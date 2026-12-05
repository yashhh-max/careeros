import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import {
  applyTrustProxy,
  createSecurityHeaders,
  PORT,
  resolveActivePort,
  setActiveServer,
  validateStartupConfig,
} from './config.js';
import { isOriginAllowed } from './http/guards.js';
import { apiIngressMiddleware, stopRateLimiters } from './http/rateLimit.js';
import { registerAiRoutes } from './routes/ai.routes.js';
import { registerMemoryRoutes } from './routes/memory.routes.js';
import { registerSupervisorRoutes } from './routes/supervisor.routes.js';

// Validate signing key and origin configuration at startup (fails fast in production if invalid)
validateStartupConfig();

const app = express();
applyTrustProxy(app);
app.use(createSecurityHeaders());

app.use('/api', (_req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex');
  next();
});

// Cheap liveness health check (zero Gemini calls, zero disk/rate-limit overhead)
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

// Explicit preflight handling without blanket CORS
app.options('/api/*', (req, res) => {
  const origin = req.header('origin');
  const allowed = origin ? isOriginAllowed(origin) : null;
  if (!allowed) {
    res.status(403).json({ error: 'Untrusted CORS origin.' });
    return;
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Origin', allowed);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.status(204).end();
});

app.use('/api', apiIngressMiddleware);
app.use(express.json({ limit: '1mb' }));

registerMemoryRoutes(app);
registerAiRoutes(app);
registerSupervisorRoutes(app);

// Unmatched API routes must fail as JSON, never fall through to the SPA shell.
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

// Serve built Vite SPA in production
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

export { app };

export const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`CareerOS server listening on http://0.0.0.0:${resolveActivePort(server)}`);
});
setActiveServer(server);

server.on('close', () => {
  stopRateLimiters();
});
