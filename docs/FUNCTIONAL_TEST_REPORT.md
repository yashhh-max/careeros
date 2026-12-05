# Functional Test Report — CareerOS

> **Historical Snapshot:** This report records a point-in-time live API run on 2026-12-03. The model id used then was `gemini-2.5-flash`; the current default and `render.yaml` value is `gemini-3.5-flash-lite`.

**Date:** 2026-12-03  
**Target Server:** `http://localhost:8080`  
**Model ID (at time of test):** `gemini-2.5-flash`

## Summary

End-to-end API functional testing was performed against `http://localhost:8080`:
- **Core Server & Session Isolation:** **PASS**
- **AI-Dependent Workflows:** **BLOCKED** (upstream Gemini API `403 PERMISSION_DENIED`)

## Test Results

| Test Case | Endpoint | Status | Latency | Result | Details |
| --- | --- | --- | --- | --- | --- |
| Health Check | `GET /api/health` | `200` | `223 ms` | **PASS** | Server healthy; reports `gemini.ok: false` (`403 PERMISSION_DENIED`) |
| Session Isolation (Write `sid1`) | `PUT /api/memory` | `200` | `13 ms` | **PASS** | Stored `resumeDraft: "ALPHA_RESUME_ONLY"` under `qa-session-alpha-*` |
| Session Isolation (Read `sid2`) | `GET /api/memory` | `200` | `28 ms` | **PASS** | `qa-session-beta-*` returned clean default state without `sid1` data |
| Career Discovery | `POST /api/discover` | `502` | `598 ms` | **BLOCKED** | Blocked by Gemini `403 PERMISSION_DENIED` |
| Career Selection & Roadmap | `POST /api/select-career` | `502` | `400 ms` | **BLOCKED** | Blocked by Gemini `403 PERMISSION_DENIED` |
| Learning Practice Quiz | `POST /api/learning/quiz` | `502` | `191 ms` | **BLOCKED** | Blocked by Gemini `403 PERMISSION_DENIED` |
| Opportunity Analyzer | `POST /api/opportunities/analyze` | `502` | `402 ms` | **BLOCKED** | Blocked by Gemini `403 PERMISSION_DENIED` |
| Profile AI (Resume Review) | `POST /api/profile/ai` | `502` | `401 ms` | **BLOCKED** | Blocked by Gemini `403 PERMISSION_DENIED` |
| Job Description Analyzer | `POST /api/jobs/analyze` | `502` | `395 ms` | **BLOCKED** | Blocked by Gemini `403 PERMISSION_DENIED` |
| Supervisor (30 min/day adaptation) | `POST /api/supervisor` | `502` | `198 ms` | **BLOCKED** | Blocked by Gemini `403 PERMISSION_DENIED` |
