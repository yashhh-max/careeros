# AI Verification Report — CareerOS

**Date:** 2026-12-03  
**Target Server:** `http://localhost:8080`  
**Configured Model ID:** `gemini-2.5-flash`  
**Overall AI Status:** **BLOCKED** (Upstream Gemini API `403 PERMISSION_DENIED` on `generativelanguage.googleapis.com`)

## Summary

Live AI verification was executed against the running CareerOS server at `http://localhost:8080`. The `/api/health` endpoint responded with `200 OK` and reported `gemini.ok: false` for model `gemini-2.5-flash` due to `403 PERMISSION_DENIED` (`ACCESS_DENIED` on `generativelanguage.googleapis.com`). Consequently, all AI-backed endpoints returned `502 Bad Gateway` when invoked with valid payloads.

## Endpoint Results

| Endpoint | Method | Status | Observed Latency | Result | Notes |
| --- | --- | --- | --- | --- | --- |
| `/api/health` | `GET` | `200` | `223 ms` | **PASS** (Server) / **BLOCKED** (Gemini) | `gemini.ok: false`, `model: "gemini-2.5-flash"`, `403 PERMISSION_DENIED` |
| `/api/discover` | `POST` | `502` | `598 ms` | **BLOCKED** | Valid `StudentProfileSchema` payload; blocked by Gemini 403 |
| `/api/select-career` | `POST` | `502` | `400 ms` | **BLOCKED** | `{ careerTitle: "AI Engineer" }`; blocked by Gemini 403 |
| `/api/learning/quiz` | `POST` | `502` | `191 ms` | **BLOCKED** | `{ skill: "Python" }`; blocked by Gemini 403 |
| `/api/opportunities/analyze` | `POST` | `502` | `402 ms` | **BLOCKED** | Hackathon text payload; blocked by Gemini 403 |
| `/api/profile/ai` | `POST` | `502` | `401 ms` | **BLOCKED** | `mode: "resume-review"`; blocked by Gemini 403 |
| `/api/jobs/analyze` | `POST` | `502` | `395 ms` | **BLOCKED** | ML Intern JD payload; blocked by Gemini 403 |
| `/api/supervisor` | `POST` | `502` | `198 ms` | **BLOCKED** | 30 min/day internship adaptation prompt; blocked by Gemini 403 |

## Root Cause & Remediation

- **Root Cause:** The configured `GEMINI_API_KEY` (or associated GCP project) lacks permission to call `generativelanguage.googleapis.com` (`403 PERMISSION_DENIED`).
- **Action Required:** Provide a valid `GEMINI_API_KEY` with the Generative Language API enabled, restart the server, and re-run this verification suite.
