import { LEGACY_SESSION_GENERATION } from '../../src/shared/types.js';

/** Treats a missing generation as the legacy generation, never as `undefined`. */
export function normalizeMemoryGeneration(generation: string | undefined): string {
  return generation ?? LEGACY_SESSION_GENERATION;
}
