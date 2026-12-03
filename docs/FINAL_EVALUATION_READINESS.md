# CareerOS — Final Evaluation Readiness (`docs/FINAL_EVALUATION_READINESS.md`)

> **Historical Snapshot:** This document is a point-in-time readiness snapshot and is preserved as-is for historical reference.

## 1. Deployment & Hosting Readiness (Render Free Web Service — ₹0)
- **Blueprint (`render.yaml`)**: Configured with `type: web`, `env: docker`, `plan: free`, `healthCheckPath: /api/health`, `PORT=8080`, `NODE_ENV=production`, `GEMINI_MODEL=gemini-2.5-flash`, and `GOOGLE_API_KEY` (`sync: false`).
- **Single-Container Build (`Dockerfile`)**: Multi-stage `node:22-slim` build producing `dist/` (Vite SPA) and `dist-server/` (Express API) served together on port `8080`.
- **Documentation**: `README.md` and `docs/DEPLOYMENT.md` updated for Render Free Web Service (₹0) deployment and post-deploy verification.

## 2. Core Feature Coverage (All 8 Building Blocks)
1. **Career Discovery** — Stage-aware onboarding (Class 10 to Graduate) & Gemini-powered recommendations.
2. **Dynamic Career Roadmap** — Short/medium/long-term milestones preserving completed progress.
3. **Learn & Upskill** — Skill-gap analysis, actionable tasks, and AI practice quizzes.
4. **Build & Showcase** — Skill-matched portfolio projects with GitHub repo linking.
5. **Opportunity Radar** — Curated verified sources + AI opportunity URL/text analyzer.
6. **Professional Identity** — Grounded resume review and mock interview generator.
7. **Internships & Jobs** — Job description skill-matching and application tracker.
8. **Personal AI Career Agent** — Central Gemini Supervisor with shared student memory and adaptive weekly planning.

## 3. Pre-Evaluation Verification Checklist
- [ ] `GOOGLE_API_KEY` set in Render Dashboard (or `.env` locally).
- [ ] `GET /api/health` returns `{ "status": "ok" }` with HTTP 200.
- [ ] Root URL `/` serves the CareerOS SPA and connects to `/api/memory`.
- [ ] Cold-start behavior accounted for on Render Free Tier (allow ~30–60s on first request after 15m idle).
