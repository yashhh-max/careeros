# CareerOS — QA Defect Register (`docs/qa/BUG_REPORT.md`)

## BUG-001: AI Copilot crashes on greeting `"hey"` with invalid JSON (`undefined`)
- **Severity:** Critical | **Priority:** P0 (Release Blocker)
- **Module:** Personal AI Career Agent (`server/services/supervisor.ts`, `server/services/gemini.ts`)
- **Environment:** Production (`https://careeros-1-ebek.onrender.com`)
- **Reproduction Steps:** Open AI Copilot with a fresh guest profile (`Exploring Careers, 90 min/day, Readiness 0%`) and send `"hey"`.
- **Expected Result:** Friendly conversational greeting and guidance without requiring schedule changes.
- **Actual Result:** `AI generation failed: Unexpected token 'u', ..."Minutes": undefined,"... is not valid JSON`.
- **Root Cause:** `runSupervisor` prompt schema specified `number | undefined` / `string | undefined`, causing Gemini to emit JavaScript `undefined` instead of valid RFC 8259 JSON `null`, and `gemini.ts` passed raw output directly to `JSON.parse`.
- **Fix:**
  1. Updated `supervisor.ts` prompt to require RFC 8259 JSON (`null` instead of `undefined`) and `proposedChanges: null` for ordinary greetings.
  2. Added JSON sanitization in `gemini.ts` (strips markdown fences and replaces `:\s*undefined\b` with `: null` before `JSON.parse`).
- **Regression Test:** `tests/supervisor.test.ts` (`BUG-001 regression`).
- **Status:** Fixed locally, pushed to `master`, pending Render redeploy retest.
