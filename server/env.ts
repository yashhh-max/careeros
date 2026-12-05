import dotenv from 'dotenv';

/**
 * Loads `.env` before any other server module reads `process.env`. This file
 * MUST be the first import in the entrypoint: ESM evaluates imports in source
 * order, so this side-effect module runs before config, routes, and services.
 *
 * Vitest populates its own environment, so `.env` is skipped under test.
 */
if (!process.env.VITEST) {
  dotenv.config();
}
