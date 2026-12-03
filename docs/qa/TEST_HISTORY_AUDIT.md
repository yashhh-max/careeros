# CareerOS — Test History Audit (`docs/qa/TEST_HISTORY_AUDIT.md`)

## Investigation of `16` → `15` Test Count Discrepancy
- **Commit `0e66a31`:** `16` passing tests across 4 files (`readiness.test.ts`: 3, `supervisor.test.ts`: 3, `memoryStore.test.ts`: 5, `api.test.ts`: 5).
- **Commit `5f4c4a3`:** `15` passing tests across 4 files (`supervisor.test.ts` dropped from 3 to 2).
- **Root Cause:** `write_file` overwrote `tests/supervisor.test.ts`, replacing the 3 mocked `supervisor.ts` unit tests (`generateCareerRecommendations`, `generateRoadmapAndPlan`, `runSupervisor`) with 2 tests (milestone preservation + `BUG-001` regex sanitization).
- **Remediation (Phase 6C):** Restore the 3 mocked `supervisor.ts` unit tests alongside the `BUG-001` regression test (bringing total to 18+ tests).
