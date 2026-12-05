import type express from 'express';

/** Request augmented by `requireVerifiedSession` with the verified session id. */
export interface VerifiedRequest extends express.Request {
  verifiedSessionId?: string;
}
