# CareerOS — Architecture (`docs/ARCHITECTURE.md`)

## Stack
- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS + Lucide Icons (`src/`)
- **Backend:** Node.js (`node:22-slim` in Docker) + Express + Helmet + Zod validation + `@google/genai` (`server/`)
- **Persistence:** Isolated per-guest JSON files under `.data/sessions/<sid>.json` using atomic temp-file write + rename (`server/services/memoryStore.ts`). Client state is coordinated in-memory via `acceptAcknowledgedMemory` (`src/lib/api.ts`), which clears any obsolete `careeros_memory_backup` `localStorage` key rather than persisting memory in `localStorage`.
- **Deployment:** Single-container Docker service (`Dockerfile`, `PORT=8080`) deployed on a Render Free Web Service at `https://careeros-1-ebek.onrender.com`, serving both `/api/*` and the built Vite SPA (`dist/`).
- **Testing & Type Checking:** Vitest unit and mocked-Gemini HTTP integration suite (33 files / 252 tests, `npm test`), ESLint (`npm run lint`), and dual TypeScript checks (`npm run typecheck` for `tsconfig.json` and `npx tsc -p tsconfig.server.json --noEmit` for `tsconfig.server.json`). Both configs enforce `strict`, `noUnusedLocals`, and `noUnusedParameters`.

---

## Server Module Layout
The Express app is a thin composition root; each concern lives in its own module so routes stay readable and testable.

| Module | Responsibility |
| --- | --- |
| `server/index.ts` (~85 lines) | Composition root: mounts middleware/routes, starts and closes the server. |
| `server/env.ts` | First-loaded side-effect module that runs `dotenv.config()` before any other module reads `process.env` (skipped under Vitest). |
| `server/config.ts` | Port, environment flag, trust-proxy policy, security headers (Helmet + CSP), and trusted-origin resolution. |
| `server/http/guards.ts` | `requireTrustedOrigin`, `requireVerifiedSession`, `requireMemoryGeneration`. |
| `server/http/rateLimit.ts` | Bounded sliding-window limiter factory and the four app limiters. |
| `server/http/errors.ts` | Typed mapping from memory-store errors to HTTP responses. |
| `server/http/types.ts` | `VerifiedRequest` request augmentation. |
| `server/routes/memory.routes.ts` | `GET/PUT/DELETE /api/memory` and `POST /api/memory/recover`. |
| `server/routes/ai.routes.ts` | Discovery, career selection, quiz, opportunities, profile, and jobs endpoints. |
| `server/routes/supervisor.routes.ts` | Supervisor turn and transactional proposal apply. |
| `server/services/planProposals.ts` | Snapshot comparison, proposal validation, and transactional apply logic. |
| `server/services/careerPlanMerge.ts` | Deterministic merge that preserves completed work when seeding a new career plan. |
| `server/services/generations.ts` | Single source of truth for normalizing session generations. |

---

## Shared Student Memory & Optimistic Concurrency
- **`src/shared/types.ts`:** Canonical `StudentMemory` schema and Zod profile schemas (`StudentProfileSchema`, `StudentProfilePatchSchema`) shared between frontend and backend.
- **`server/services/memoryStore.ts`:** Validates session IDs (`^[a-zA-Z0-9_-]{1,64}$`), creates fresh guest state via `createEmptyMemory(sid)` only when the session file is missing (`ENOENT`), migrates missing legacy `revision` fields in memory, validates stored JSON structure via `StoredStudentMemorySchema` + session-ID verification, and increments a monotonic `revision` on every `saveMemory` (with accidental-overwrite and revision-regression guards). Real read errors, malformed JSON, and invalid stored structures raise `MemoryStorageReadError` without overwriting or mutating existing files.
- **Conflict & Reset Safety:**
  - `PUT /api/memory` and `POST /api/supervisor/apply` require `expectedRevision` and return `409 REVISION_CONFLICT` on mismatch.
  - AI writer endpoints (`/api/discover`, `/api/select-career`, `/api/opportunities/analyze`, `/api/jobs/analyze`, `/api/supervisor`) capture `baseRev` before awaiting Gemini and reject stale writes with `409 REVISION_CONFLICT`.
  - `PUT /api/memory` and `POST /api/select-career` preserve completed milestones, learning tasks, projects, and weekly plan items via `mergePreservingCompleted` / completed-ID filtering.
  - `GET/PUT/DELETE /api/memory` and AI endpoints surface a safe `503` on `MemoryStorageReadError` without leaking file paths, session IDs, raw data, or stack traces. Explicit recovery (`POST /api/memory/recover` / `recoverCorruptedMemory`) quarantines corrupted bytes into an isolated quarantine directory before initializing a fresh session.
  - Persisted URL fields (`resourceUrl`, `githubUrl`, `sourceUrl`, `applications[].url`) are validated with `SafeHttpUrlSchema` (`http:` / `https:` only, or empty optional where allowed) across `PUT /api/memory`, `POST /api/select-career`, `POST /api/opportunities/analyze`, and `POST /api/jobs/analyze`, alongside frontend render guards.
  - `src/lib/api.ts` (`acceptAcknowledgedMemory`) rejects stale pre-reset responses, cross-session payloads, and decreasing revisions.

---

## Security & Session Architecture
- **Signed Guest Cookies (`server/services/sessionAuth.ts`):** `GET /api/memory` issues an `HttpOnly`, `SameSite=Lax` (`Secure` in production) HMAC-SHA256 signed `careeros_sid` cookie (7-day TTL). Invalid or expired cookies are replaced with a fresh guest on `GET /api/memory` without importing prior data; protected routes reject invalid cookies with `401`. Production startup fails fast if `SESSION_SIGNING_KEY` is missing or weak (< 32 random bytes).
- **Origin & Proxy Controls (`server/config.ts`, `server/http/guards.ts`):** Mutations and AI routes enforce exact `APP_ORIGIN` matching (or HTTPS `RENDER_EXTERNAL_URL` fallback if `APP_ORIGIN` is unset in production; wildcards `*` are rejected) and `sec-fetch-site` checks. `TRUST_PROXY=1` trusts only the single reverse-proxy hop in production (`0` locally).
- **Security Headers:** Helmet sets a strict Content-Security-Policy (`default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`) with no inline-script allowance; `upgrade-insecure-requests` is production-only. Unknown `/api/*` routes return a JSON `404` instead of the SPA shell.
- **Bounded Rate Limiters:** Independent sliding-window limiters guard `/api/*` ingress (`120/min` per IP), guest session bootstrap (`30/min` per IP, `200/min` global), and AI endpoints (`20/min` per verified guest, `120/min` global default).

---

## AI Services, Supervisor & Adaptive Schedule Flow
- **`server/services/gemini.ts`:** Server-side `@google/genai` client (`GOOGLE_API_KEY` / `GEMINI_API_KEY` never exposed to browser; configurable `GEMINI_MODEL`, default `gemini-3.5-flash-lite`) with `sanitizeModelJSON`, 25s timeout, 2 attempts, and `generateValidatedJSON`. The model id is resolved lazily via `resolveModelId()` so `.env` overrides are honoured regardless of ESM import order.
- **`server/services/aiContracts.ts`:** Zod contracts for career discovery, roadmap/plan seeding, practice quizzes, opportunity analysis, resume review, mock interviews, job analysis, and supervisor responses.
- **`server/services/supervisor.ts`:** Central AI Supervisor (`runSupervisor`), `generateCareerRecommendations`, and `generateRoadmapAndPlan`. User messages in `runSupervisor` are wrapped in `<user_message>` delimiters and treated as untrusted input.
- **`server/services/proposalStore.ts` & `server/services/adaptivePlan.ts`:**
  - `POST /api/supervisor` validates any proposed schedule changes via `validateAdaptiveSchedule` (valid weekdays, integer `1–600` minutes, unique IDs, no collisions with completed items, per-day aggregate `<= dailyMinutes`) and stores a server-owned 15-minute TTL proposal (`proposalId`, `baseRevision`, max 1,000 active/replay records) without mutating `StudentMemory`.
  - `POST /api/supervisor/apply` verifies session ownership, TTL (`410` if expired), and `expectedRevision` (`409` on conflict, or idempotent `{ memory, alreadyApplied: true }` replay), re-validates the schedule, and commits `[...completedItems, ...proposedItems]` + `dailyMinutes`.

---

## API Routes by Module
- `GET /api/health` — Cheap liveness check (no Gemini or disk overhead).
- `GET /api/memory`, `PUT /api/memory`, `DELETE /api/memory` — Guest bootstrap, validated patch/merge, and session reset.
- `POST /api/discover`, `POST /api/select-career` — Module 1 (Career Discovery) & Module 2/3/4/8 seeding.
- `POST /api/learning/quiz` — Module 3 (Learn & Upskill 3-question quiz).
- `POST /api/opportunities/analyze` — Module 5 (Opportunity Radar text/URL analysis).
- `POST /api/profile/ai` — Module 6 (Professional Identity resume review & mock interview).
- `POST /api/jobs/analyze` — Module 7 (Internships & Jobs JD skill-matcher).
- `POST /api/supervisor`, `POST /api/supervisor/apply` — Module 8 (Personal AI Career Agent preview & transactional apply).
