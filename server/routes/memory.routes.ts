import express from 'express';
import { z } from 'zod';
import { isProduction } from '../config.js';
import { handleMemoryRouteError } from '../http/errors.js';
import { requireMemoryGeneration, requireTrustedOrigin, requireVerifiedSession } from '../http/guards.js';
import { bootstrapAdmissionLimiterCheck, recoveryRateLimitMiddleware } from '../http/rateLimit.js';
import type { VerifiedRequest } from '../http/types.js';
import { applyMemoryPatch, MemoryPatchSchema } from '../services/memoryPatch.js';
import {
  getMemory,
  recoverCorruptedMemory,
  resetMemory,
  saveMemory,
} from '../services/memoryStore.js';
import { invalidateSessionProposals } from '../services/proposalStore.js';
import {
  buildSessionCookie,
  COOKIE_NAME,
  issueSessionToken,
  parseCookies,
  verifySessionToken,
} from '../services/sessionAuth.js';

const RecoverRequestSchema = z.object({ confirmRecover: z.literal(true) }).strict();

export function registerMemoryRoutes(app: express.Express): void {
  // Bootstrap or fetch student memory (replaces invalid/expired cookies with a fresh empty guest)
  app.get('/api/memory', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const cookies = parseCookies(req.header('cookie'));
      let sid = verifySessionToken(cookies[COOKIE_NAME]);
      let newCookie: string | null = null;
      if (!sid) {
        if (!bootstrapAdmissionLimiterCheck(req, res)) {
          return;
        }
        const issued = issueSessionToken();
        sid = issued.sid;
        newCookie = buildSessionCookie(issued.token, isProduction);
      }
      const memory = getMemory(sid);
      if (newCookie) {
        res.setHeader('Set-Cookie', newCookie);
      }
      res.json(memory);
    } catch (err) {
      handleMemoryRouteError(err, res);
    }
  });

  app.put('/api/memory', requireTrustedOrigin, requireVerifiedSession, (req: VerifiedRequest, res) => {
    try {
      const sid = req.verifiedSessionId!;
      const parsed = MemoryPatchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid memory payload' });
        return;
      }
      const current = getMemory(sid);
      const result = applyMemoryPatch(current, parsed.data);
      if (!result.ok) {
        res.status(result.status).json(result.body);
        return;
      }
      res.json(saveMemory(result.updated));
    } catch (err) {
      handleMemoryRouteError(err, res);
    }
  });

  app.delete(
    '/api/memory',
    requireTrustedOrigin,
    requireVerifiedSession,
    requireMemoryGeneration,
    (req: VerifiedRequest, res) => {
      try {
        const reset = resetMemory(req.verifiedSessionId!);
        invalidateSessionProposals(reset.sessionId);
        res.json(reset);
      } catch (err) {
        handleMemoryRouteError(err, res);
      }
    }
  );

  // Explicit recovery path for corrupted session storage (requires consent, quarantines original bytes)
  app.post(
    '/api/memory/recover',
    requireTrustedOrigin,
    requireVerifiedSession,
    recoveryRateLimitMiddleware,
    (req: VerifiedRequest, res) => {
      try {
        const parsed = RecoverRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          res.status(400).json({ error: 'Explicit recovery confirmation (confirmRecover: true) is required.' });
          return;
        }
        const recovered = recoverCorruptedMemory(req.verifiedSessionId!);
        invalidateSessionProposals(recovered.memory.sessionId);
        res.json(recovered);
      } catch (err) {
        handleMemoryRouteError(err, res);
      }
    }
  );
}
