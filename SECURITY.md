# Security Policy & Architecture Notes — CareerOS

This document summarizes the security model, operational assumptions, known limitations, and disclosure guidelines for CareerOS based on the current repository documentation and session authentication implementation. It describes implemented controls and audit status at the time of writing and does not constitute a guarantee of security.

---

## Guest Sessions & Browser Ownership

- **No User Accounts:** CareerOS uses anonymous, browser-owned guest sessions rather than user accounts or passwords.
- **Signed Cookie (`careeros_sid`):** `GET /api/memory` issues an HMAC-SHA256 signed session cookie (`careeros_sid`, format `sid.exp.sig`) configured with `HttpOnly`, `SameSite=Lax`, `Path=/`, a 7-day TTL (`Max-Age=604800`), and `Secure` when running in production (`server/services/sessionAuth.ts`).
- **Token Verification & Isolation:** `verifySessionToken` enforces length (`<= 512` chars), format (`sid` matching `^[a-zA-Z0-9_-]{8,64}$`, numeric expiry, base64url signature), expiration, and constant-time HMAC comparison (`crypto.timingSafeEqual`). Invalid, malformed, tampered, or expired cookies are replaced with a fresh empty guest session on `GET /api/memory` without importing prior data; protected endpoints reject invalid cookies with `401`.
- **Browser Ownership & Storage:** Guest isolation is scoped to the browser holding the `careeros_sid` cookie; clearing cookies or switching browsers starts a new guest session. Server-side session files are stored in `.data/sessions/<sid>.json` using sanitized session IDs (alphanumeric, `_`, `-`, max 64 chars) and atomic temp-file write + rename (`server/services/memoryStore.ts`). `PUT /api/memory` preserves `sessionId: current.sessionId`, and `POST /api/supervisor/apply` verifies session ownership of staged proposals.

---

## Origin Enforcement

- **Strict `APP_ORIGIN` Matching:** State mutations and AI endpoints enforce exact `APP_ORIGIN` matching and `sec-fetch-site` checks (no wildcard `*`).
- **Environment Values:** Configure `APP_ORIGIN` to match the exact serving origin (e.g., `http://localhost:5173` in Vite dev mode, `http://localhost:8080` for local production-bundle previews, and `https://careeros-1-ebek.onrender.com` on Render).

---

## Input, Schedule & AI Output Validation

- **Request Validation & Middleware:** Express uses `helmet` (with `contentSecurityPolicy: false`), `express.json({ limit: '1mb' })`, and Zod schemas. `PUT /api/memory` validates payloads against a strict `MemoryPatchSchema` (`StudentProfileSchema.partial()` with bounded string/array lengths) to prevent unvalidated mass assignment.
- **Deterministic Schedule Rules:** `server/services/adaptivePlan.ts` (`validateAdaptiveSchedule`) enforces valid weekdays (`Mon`–`Sun`), integer task durations (`1–600` minutes), unique item IDs, no collisions with completed work, and per-day totals `<= dailyMinutes`.
- **Structured AI Contracts & Prompt Boundaries:** Gemini responses are sanitized (`sanitizeModelJSON`) and validated against Zod schemas with bounded retries and timeouts (`server/services/gemini.ts`, `server/services/aiContracts.ts`). Untrusted user text in `/api/supervisor` (`<user_message>...</user_message>`) and `/api/opportunities/analyze` (capped at 3,000 characters) is delimited and treated as untrusted input.

---

## Shared Memory, Revision Concurrency & Reset Behavior

- **Optimistic Concurrency (`revision`):** Every `saveMemory` increments a monotonic `revision`. `PUT /api/memory` and `POST /api/supervisor/apply` require `expectedRevision`, while AI writers (`/api/discover`, `/api/select-career`, `/api/opportunities/analyze`, `/api/jobs/analyze`, `/api/supervisor`) capture `baseRev` before calling Gemini and return `409 REVISION_CONFLICT` if the session state changed concurrently.
- **Transactional Proposals:** `POST /api/supervisor` stages a 15-minute TTL server-owned proposal (`proposalId`, `baseRevision`) in `proposalStore.ts` without mutating active state until `POST /api/supervisor/apply` validates session ownership, proposal validity, and `expectedRevision` (returning `{ memory, alreadyApplied: true }` on idempotent duplicate apply at the applied revision).
- **Client & Reset Guards:** On the client, `acceptAcknowledgedMemory` (`src/lib/api.ts`) rejects decreasing revisions, cross-session responses, and late pre-reset responses. Replacing or clearing an invalid/expired cookie issues a fresh empty guest session on `GET /api/memory` without carrying over prior state.

---

## In-Memory Rate Limits & Single-Instance Scope

- **Sliding-Window Limiters:** Bounded in-memory sliding-window rate limiters protect `/api/*` ingress (`120/min` per IP), guest session bootstrap (`30/min` per IP, `200/min` global), and AI endpoints (`20/min` per verified guest, `120/min` global default), returning `429` with `Retry-After`, `X-RateLimit-Limit`, and `X-RateLimit-Remaining` headers.
- **Single-Instance Limitation:** Both rate-limit windows and 15-minute supervisor proposals (`proposalStore.ts`) live in Node process memory. They do not synchronize across multiple instances and reset whenever the Node process restarts.

---

## Safe Diagnostics & Gemini Reliance

- **Server-Side Secrets:** The application is designed to keep API keys (`GOOGLE_API_KEY` and `GEMINI_API_KEY` server references) strictly server-side so they are not bundled into client builds (`dist/`) or exposed to browsers; a comprehensive git history secret scan has not been completed.
- **Non-Diagnostic Guidance:** CareerOS does not claim formal aptitude diagnosis, credentialing, or verified skill assessment. Recommendations, quizzes, resume reviews, and mock interviews rely on learner-supplied inputs and projects, and opportunity analysis avoids inventing missing deadlines.
- **External Gemini Dependency:** Live AI features depend on a valid `GOOGLE_API_KEY` and upstream Gemini API quota, availability, and latency. CareerOS does not scrape external job boards.

---

## Render Ephemeral Storage

- **Free Web Service Lifecycle:** On Render Free Web Services, instances spin down after ~15 minutes of inactivity (~30–60s cold starts), and container restarts or redeploys wipe local ephemeral disk storage (`.data/sessions/`), along with in-memory proposals and rate-limit state.

---

## Production Signing Key & Proxy Configuration

- **`SESSION_SIGNING_KEY`:** In `NODE_ENV=production`, `server/services/sessionAuth.ts` requires `SESSION_SIGNING_KEY` to be set from at least 32 random bytes (hex keys must be >= 64 hex characters; non-hex keys >= 32 UTF-8 bytes), contain at least 8 distinct characters, have no leading/trailing whitespace, and not use placeholder prefixes (`your_`, `change-me`, `placeholder`, `example`, `default`, `secret`). In non-production environments without `SESSION_SIGNING_KEY`, a random per-process fallback key is generated at startup.
- **`TRUST_PROXY` & Production Environment:** Set `TRUST_PROXY=1` in production behind Render's single reverse-proxy hop (`TRUST_PROXY=0` locally) so IP-based rate limiters read the correct client IP without trusting arbitrary proxy chains. Production deployments require `NODE_ENV=production`, `PORT=8080`, `APP_ORIGIN`, `TRUST_PROXY=1`, `GOOGLE_API_KEY`, and `SESSION_SIGNING_KEY`.

---

## Dependency Audit Status

- As verified on Dec 3, 2026, both `npm audit` and `npm audit --omit=dev` report **0 vulnerabilities** with `vitest` and `@vitest/coverage-v8` pinned to `5.1.2` and `vite` at `6.4.6`; on Node `22.23.5`, the 133-test suite passes.
- The earlier 7 dev-only advisories (5 moderate and 2 critical) preceded this dependency upgrade, and earlier historical findings in `docs/SECURITY_AUDIT.md` (commit `b55e5cd` / `d388c01`) preceded the `56f222d` 57-test hardening baseline.
- Point-in-time audit and test results do not predict future advisories or guarantee security; ongoing dependency updates and audits remain necessary.

---

## Responsible Disclosure

If you discover a security vulnerability or potential secret exposure in CareerOS, **do not file secrets in public issues; contact repository maintainer privately.**
