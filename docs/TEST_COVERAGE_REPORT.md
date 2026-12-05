# CareerOS Test Coverage Report

**Date:** 2026-12-05  
**Command:** `npm run coverage` (`vitest run --coverage`, Vitest 5.1.2, `@vitest/coverage-v8`)

## Summary

| Metric | Result |
| --- | --- |
| Test files | 34 passed (34) |
| Tests | 259 passed (259) |
| Statements | 77.24% |
| Branches | 73.75% |
| Functions | 73.82% |
| Lines | 78.8% |

The suite is deliberately layered:

- **Server services** — 84–100% statements on the areas that carry safety logic (`memoryPatch` 100%, `supervisor` 95.65%, `memoryStore` 93.85%, `sessionAuth` 92.64%, `proposalStore` 90.9%, `gemini` 90.8%).
- **HTTP layer** — `memory.routes` 97.91%, `supervisor.routes` 88.63%, `ai.routes` 87.5%, `guards` 84.9%, `rateLimit` 77.02%, `config` 75.55%. CSP, `nosniff`, `noindex`, JSON 404, and origin validation are asserted over real HTTP.
- **Client logic** — `src/lib/api.ts` 93.24%, `sessionStartup` 92.07%.
- **Real-DOM components** — `tests/ui.dom.test.tsx` renders `Sidebar`, `SessionRecoveryScreen`, `CopilotPage`, and `CopilotOutcomeRegion` into jsdom via Testing Library and asserts accessible roles, names, `aria-current`, `aria-live`, `aria-busy`, live-region behaviour, and keyboard paths. `tests/app.dom.test.tsx` covers the `App` shell: skip link, `main` landmark, header summary, every navigation destination, lazy page loading, and each startup phase.

## Test Suites

| Area | Files | Scope |
| --- | --- | --- |
| Shared schema & contracts | `adaptivePlan`, `aiContracts`, `aiSchemaReliability`, `profilePatch`, `memoryPatch` | Deterministic scheduling rules, Zod contract enforcement, model-output sanitisation, patch validation. |
| Persistence & sessions | `memoryStore`, `recoveryGeneration`, `generationBoundary`, `pendingRecoveryRetention`, `sessionStartup`, `clientGenerationCapture` | Atomic session writes, isolation, reset/recovery, generation fencing against late writes. |
| Gemini & supervisor | `gemini`, `geminiDiagnostics`, `supervisor`, `careerosEvals` | Sanitisation, retries, timeouts, provider-failure mapping, supervisor routing and adaptation, no-fabrication evals. |
| Proposal lifecycle | `planProposals`, `proposalLifecycle`, `copilotOutcome`, `copilotStatus` | Snapshot comparison, staging, expiry, idempotent apply, stale-revision rejection. |
| HTTP API & security | `api`, `phaseB2.integration`, `phaseB2.remaining`, `phaseC.security`, `securityRecoveryAndUrls`, `httpHardening`, `config` | Endpoint behaviour, session isolation, rate limits, signed cookies, origin enforcement, CSP, JSON 404. |
| Client sync | `clientSync`, `frontendReliability`, `releaseRepairs` | Acknowledgement ordering, rollback behaviour, null-memory guards. |
| UI rendering | `ui.dom`, `roadmapPage`, `copilotStatus` | Real-DOM accessibility assertions plus server-rendered page marks. |

## Notes

- `App.tsx` (55.81%) is the composition shell: routing, the initial `GET /api/memory` bootstrap, and the recovery screen switch. `tests/app.dom.test.tsx` injects an explicit startup state, so the loading, unavailable, corrupted, and ready phases plus tab routing are rendered without any network access. The remaining uncovered lines are mostly the excluded-branch handlers inside the ready shell.
- Page components other than `CopilotPage` are covered primarily through server-render marks and integration flows; they contain little logic beyond presentational bindings.
- Coverage is a diagnostic, not a target: the suite prioritises the invariants (session safety, concurrency, prompt-injection boundaries, accessibility semantics) over raw line counts.
- `vite.config.ts` enforces regression floors in `test.coverage.thresholds` (statements 75, branches 70, functions 70, lines 75), so `npm run coverage` fails if the suite drops below the verified baseline.
