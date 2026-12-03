# CareerOS — QA Defect Register (`docs/qa/BUG_REPORT.md`)

## BUG-001: AI Copilot crashes on greeting `"hey"` with invalid JSON (`undefined`)
- **Severity:** Critical | **Priority:** P0 | **Status:** **CLOSED (Verified on Production `5f4c4a3`)**
- **Root Cause:** `supervisor.ts` prompt allowed `undefined` instead of `null`; `gemini.ts` lacked JSON sanitization.
- **Fix:** Updated prompt to RFC 8259 JSON (`null`) + added fence/undefined sanitization in `gemini.ts` + regression test in `tests/supervisor.test.ts`.

## BUG-002: `tests/supervisor.test.ts` lost 3 mocked unit tests in `5f4c4a3`
- **Severity:** Medium | **Priority:** P1 | **Status:** **CLOSED (Fixed in Phase 6C)**
- **Root Cause:** `write_file` overwrote `tests/supervisor.test.ts` instead of appending.
- **Fix:** Restored all 3 mocked `supervisor.ts` unit tests (`generateCareerRecommendations`, `generateRoadmapAndPlan`, `runSupervisor`) alongside milestone preservation and `BUG-001`/`BUG-003` regression tests (5 tests total in `tests/supervisor.test.ts`, 18 total across 4 files).

## BUG-003: `gemini.ts` global `: undefined` regex could alter string literals
- **Severity:** Low | **Priority:** P2 | **Status:** **CLOSED (Fixed in Phase 6C)**
- **Root Cause:** `.replace(/:\s*undefined\b/g, ': null')` was not string-aware.
- **Fix:** Replaced with string-aware `sanitizeModelJSON` in `server/services/gemini.ts` and added regression test in `tests/supervisor.test.ts`.
