# CareerOS — AI Reliability Report (`docs/qa/AI_RELIABILITY_REPORT.md`)

- **Model:** `gemini-3.5-flash-lite`
- **BUG-001 (`"hey"` greeting):** **VERIFIED FIXED** on `https://careeros-1-ebek.onrender.com` (`200 OK`, clean conversational greeting, no JSON parse error).
- **30-min Internship Adaptation:** **VERIFIED** on `https://careeros-1-ebek.onrender.com` (`200 OK`, `Proposed Plan Adaptation` card, preserves completed milestones).
- **Remaining Contract Hardening (Phase 6C):**
  - `gemini.ts` uses `.replace(/:\s*undefined\b/g, ': null')` which could affect `: undefined` inside a JSON string literal (`BUG-003`).
  - Add Zod validation on `runSupervisor` output so malformed model responses never reach the UI.
