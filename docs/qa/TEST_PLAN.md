# CareerOS — Phase 6B Test Plan (`docs/qa/TEST_PLAN.md`)

**Target:** `https://careeros-1-ebek.onrender.com` (Commit `5f4c4a3`)  
**Scope:** All 10 UI views, 7 Gemini AI endpoints, `StudentMemory` persistence & session isolation, security, accessibility, and performance.  
**Strategy:**
1. Automated unit & API integration tests (`vitest run`) using deterministic mocks for repeatability.
2. Live browser E2E journeys (Journeys A, B, C) on `https://careeros-1-ebek.onrender.com` with fresh guest sessions.
3. No source code modifications during Phase 6B discovery.
