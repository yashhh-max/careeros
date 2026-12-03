# CareerOS — AI Verification Report (`docs/AI_VERIFICATION_REPORT.md`)

**Verification Date:** 2026-12-03  
**Model ID:** `gemini-3.5-flash-lite` (via `@google/genai` `1.52.0`)  
**Mechanism:** Structured prompt routing with `responseMimeType: 'application/json'`, Zod input validation, and application-layer confirmation for state changes.

## Live Endpoint Verification Results (`http://localhost:8080`)

| Endpoint | HTTP Status | Latency | Validated Output |
|---|---:|---:|---|
| `GET /api/health` | `200 OK` | < 1s | `gemini.ok: true`, `model: "gemini-3.5-flash-lite"` |
| `POST /api/discover` | `200 OK` | 4,716 ms | 3 personalised career recommendations |
| `POST /api/select-career` | `200 OK` | 7,102 ms | 6 roadmap milestones + target skills + tasks + projects + weekly plan |
| `POST /api/learning/quiz` | `200 OK` | 3,334 ms | 3 TypeScript practice questions |
| `POST /api/opportunities/analyze` | `200 OK` | 2,822 ms | Structured analysis (`Google Summer of Code 2026`) |
| `POST /api/profile/ai` (`resume-review`) | `200 OK` | 3,049 ms | Grounded strengths & improvements |
| `POST /api/profile/ai` (`mock-interview`) | `200 OK` | 3,727 ms | 4 role-specific interview questions |
| `POST /api/jobs/analyze` | `200 OK` | 2,747 ms | Matching/missing skills + `status=Preparing` |
| `POST /api/supervisor` | `200 OK` | 3,909 ms | `routedRole=Weekly Planning`, `dailyMinutes=30` (preserves career goal & completed work) |
