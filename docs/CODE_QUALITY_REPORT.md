# Code Quality Report — CareerOS

**Date:** 2026-12-05  
**Scope:** Static analysis, TypeScript strictness, architecture, test verification, and lint policy across `src/`, `server/`, and `tests/`.

## Summary

| Check | Command | Result |
| --- | --- | --- |
| Client/Root Typecheck | `npm run typecheck` | Pass |
| Server Typecheck | `npx tsc -p tsconfig.server.json --noEmit` | Pass |
| Unused locals & parameters | `noUnusedLocals` / `noUnusedParameters` in both tsconfigs | Pass |
| Lint | `npm run lint` (ESLint, `no-explicit-any: error`, `prefer-const`, `no-var`, `eqeqeq`) | Pass |
| Tests | `npm test` | 34 files / 259 tests pass |
| Production build | `npm run build` | Pass (~265 kB / ~81 kB gzip) |

## Findings & Fixes Applied

### 1. Monolithic server entrypoint
- **Location:** `server/index.ts`
- **Issue:** A 1,158-line file mixed configuration, rate limiting, guards, error mapping, seven AI routes, two supervisor routes, and the SPA host. Any change required reading the whole file.
- **Fix:** Split into focused modules with `server/index.ts` as a ~110-line composition root:
  - `server/env.ts` — loads `.env` before any other module reads `process.env` (ESM ordering).
  - `server/config.ts` — port, environment, trust proxy, security headers/CSP, trusted origins.
  - `server/http/{guards,rateLimit,errors,types}.ts` — request guards, bounded limiter, typed error mapping.
  - `server/routes/{memory,ai,supervisor}.routes.ts` — route registration.
  - `server/services/{planProposals,careerPlanMerge,generations}.ts` — proposal state machine, deterministic plan merge, generation normalization.
- **Verification:** `export { app, server }` preserved; all 259 tests and both typechecks pass.

### 2. Disabled Content-Security-Policy
- **Location:** `server/index.ts` (former `helmet({ contentSecurityPolicy: false })`)
- **Issue:** The app shipped with CSP fully disabled, so the browser had no script/style confinement.
- **Fix:** Enabled a strict policy in `server/config.ts` (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`), with `upgrade-insecure-requests` gated to production so local HTTP development is unaffected.
- **Verification:** `tests/httpHardening.test.ts` asserts the header contents and the absence of `unsafe-inline` for scripts.

### 3. Unmatched API routes served the SPA shell
- **Location:** `server/index.ts`
- **Issue:** Unknown `/api/*` requests fell through to `index.html`, so API clients received HTML instead of a JSON error.
- **Fix:** Added a JSON `404` handler mounted on `/api` before the static SPA fallback.
- **Verification:** Covered by two tests (GET and POST) in `tests/httpHardening.test.ts`.

### 4. Model id resolved at module load
- **Location:** `server/services/gemini.ts`
- **Issue:** `MODEL_ID` was read at module scope, so ESM import hoisting meant a `.env` `GEMINI_MODEL` was ignored.
- **Fix:** Replaced with `resolveModelId()` resolved lazily per call, plus `DEFAULT_GEMINI_MODEL`.
- **Verification:** `GEMINI_MODEL` from `.env` now takes effect at runtime.

### 5. Dishonest `getMemory` return type
- **Location:** `src/lib/api.ts`
- **Issue:** `getMemory` was typed as always returning `StudentMemory` but could return `undefined` at a recovery gate, relying on callers to cast.
- **Fix:** Return type is now `Promise<StudentMemory | null>` with an `acknowledgedMemory` fallback; `requireAcknowledgedMemory()` guards `saveMemory`.
- **Verification:** Frontend typecheck and page tests pass; `CopilotPage` refresh now has an explicit null guard.

### 6. Weak compiler and lint policy
- **Location:** `tsconfig.json`, `tsconfig.server.json`, `eslint.config.js`
- **Issue:** `noUnusedLocals`/`noUnusedParameters` were off and `@typescript-eslint/no-explicit-any` was off.
- **Fix:** Enabled both compiler flags and the lint rules (`no-explicit-any`, `prefer-const`, `no-var`, `eqeqeq`), with a narrow, documented exemption for the untyped DOM shim used by page tests.
- **Verification:** Zero lint errors across `src`, `server`, and `tests`.

### 7. Stale documentation
- **Issue:** Several reports still described the 3-file / 11-test baseline and the old persistence story.
- **Fix:** Updated `README.md`, `docs/PROJECT_STATUS.md`, `docs/ARCHITECTURE.md`, and this report to the verified 34-file / 259-test baseline and the current server layout. Documents marked as historical snapshots (`docs/EVALUATION_BASELINE.md`, `docs/SECURITY_AUDIT.md`) were intentionally left unchanged.
