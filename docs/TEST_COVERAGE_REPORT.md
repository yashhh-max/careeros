# CareerOS Test Coverage Report

## Summary

- **Test Runner:** Vitest v3.2.7 (`npm test` -> `vitest run`)
- **Test Files:** 4 passed (4)
- **Total Tests:** 16 passed (16)
- **Duration:** 1.72s

## Test Suites

| File | Tests | Scope |
| --- | --- | --- |
| `tests/readiness.test.ts` | 3 | Empty memory baseline (0), partial progress scoring, and component/total score capping (`roadmapScore: 25`, `learningScore: 25`, `projectScore: 25`, `profileScore: 15`, `applicationScore: 10`, `total: 100`). |
| `tests/memoryStore.test.ts` | 5 | Session-scoped persistence, isolation, updates, and reset behavior. |
| `tests/supervisor.test.ts` | 3 | Mocked `generateStructuredJSON` unit tests for `generateCareerRecommendations`, `generateRoadmapAndPlan` (preserving completed milestones), and `runSupervisor` (time-budget adaptation). |
| `tests/api.test.ts` | 5 | `GET /api/health`, `GET/PUT/DELETE /api/memory` session isolation, `POST /api/discover` 400 validation, invalid AI endpoint payloads, and sliding-window rate-limiting (`X-RateLimit-*` headers and `429` enforcement after 20 AI requests). |
