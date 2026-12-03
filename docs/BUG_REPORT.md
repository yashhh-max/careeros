# CareerOS Bug & Security Issue Report (`docs/BUG_REPORT.md`)

**Date:** 2026-12-03  
**Reporter:** `sec-auditor`

| ID | Severity | Component | Description | Status |
|---|---|---|---|---|
| SEC-01 | High | `server/index.ts` (`PUT /api/memory`) | Unvalidated `req.body` spread onto `StudentMemory` (mass assignment / arbitrary field injection). | **Fixed** (added `MemoryPatchSchema` `.strict()` validation returning `400`). |
| SEC-02 | Medium | `server/services/supervisor.ts` (`runSupervisor`) | `userMessage` interpolated into prompt without untrusted-input delimiters or override guard. | **Fixed** (wrapped in `<user_message>` tags with untrusted-input instruction). |
| BUG-01 | Medium | `server/index.ts` (`POST /api/supervisor`) | Invalid `{ message: "" }` returned `502 Bad Gateway` instead of `400 Bad Request`. | **Fixed** (switched to `.safeParse()` -> `400`; updated `tests/api.test.ts`). |
| SEC-03 | High | `package.json` (`zod <4.6.6`) | `GHSA-mrhx-c7xc-m3w5` memory exhaustion on oversized constrained collections. | **Open** (requires `zod@4.6.7` major/breaking upgrade). |
| SEC-04 | Low/Info | `server/index.ts` | `cors()` allows `*` and `helmet({ contentSecurityPolicy: false })` disables CSP. | **Open** (acceptable for local/hackathon demo; tighten for production). |
| BUG-02 | Low | `server/index.ts` | Remaining AI routes (`/api/select-career`, `/api/learning/quiz`, `/api/opportunities/analyze`, `/api/profile/ai`, `/api/jobs/analyze`) return `502` on Zod validation errors. | **Open** (low risk; recommend `.safeParse()` -> `400`). |
