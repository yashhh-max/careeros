import type express from 'express';
import {
  MemoryConflictError,
  MemorySessionHealthyError,
  MemoryStorageReadError,
} from '../services/memoryStore.js';

/** Maps typed memory-store failures to their documented HTTP responses. */
export function handleMemoryRouteError(err: unknown, res: express.Response): void {
  if (err instanceof MemoryConflictError) {
    res.status(409).json({
      error: err.code,
      message: err.message,
      currentRevision: err.currentRevision,
      currentGeneration: err.currentGeneration,
    });
    return;
  }
  if (err instanceof MemorySessionHealthyError) {
    res.status(409).json({
      error: err.message,
      code: err.code,
    });
    return;
  }
  if (err instanceof MemoryStorageReadError) {
    res.status(503).json({
      error: err.message,
      code: err.code,
      recoverySupported: err.recoverySupported,
    });
    return;
  }
  res.status(500).json({ error: 'Unable to process session request. Please try again.' });
}

/** Maps AI-route failures, delegating storage conflicts to the memory handler. */
export function handleAiRouteError(err: unknown, res: express.Response, fallbackMessage: string): void {
  if (err instanceof MemoryStorageReadError || err instanceof MemoryConflictError) {
    handleMemoryRouteError(err, res);
    return;
  }
  res.status(502).json({ error: fallbackMessage });
}
