# CareerOS — Final Release Report (`docs/FINAL_RELEASE_REPORT.md`)

**Date:** 2026-12-05  
**Status:** `RELEASE_VERIFIED` — deployed on Render Free Web Service  
**Model:** `gemini-3.5-flash-lite` (`@google/genai` `1.52.0`), resolved lazily from `GEMINI_MODEL`

## 1. Persistence Architecture
- **Server-side:** Isolated JSON session store (`server/services/memoryStore.ts` → `.data/sessions/<sessionId>.json`) keyed by the HMAC-signed `careeros_sid` guest cookie, written atomically via temp file + rename.
- **Client-side:** Memory is held in React state only. A legacy `careeros_memory_backup` `localStorage` key, if present, is cleared (`src/lib/api.ts`) rather than used to restore state; the server is the single source of truth.
- **Limitation:** Render Free disks are ephemeral. Progress does not survive an instance restart, and recovery of an unreadable session file requires explicit user confirmation (`POST /api/memory/recover`), which quarantines the original bytes. A durable cloud database was deliberately not provisioned to avoid unapproved billable/IAM setup.

## 2. Verification Summary
- **7/7 Live Gemini Endpoints:** Verified `200 OK` on `gemini-3.5-flash-lite` (`/api/discover`, `/api/select-career`, `/api/learning/quiz`, `/api/opportunities/analyze`, `/api/profile/ai`, `/api/jobs/analyze`, `/api/supervisor`).
- **34 files / 259 Automated Tests:** `npm test` passing, covering the API surface, memory store, adaptive planning, supervisor routing, proposal staging/apply, client generation capture, HTTP hardening (CSP, security headers, JSON 404), config validation, and real-DOM shell/component accessibility.
- **Static Analysis:** `npm run lint`, `npm run typecheck`, and `npx tsc -p tsconfig.server.json --noEmit` all pass; both configs enforce `strict`, `noUnusedLocals`, and `noUnusedParameters`.
- **Production Build:** `npm run build` passes (~265 kB / ~81 kB gzip).
- **Security:** `.env` and `.data/` gitignored; no secrets in `dist/` or Git history; signed guest cookies; exact `APP_ORIGIN` enforcement; strict CSP; bounded sliding-window rate limits; Zod-validated writes; prompt-injection delimiters on all model inputs.
