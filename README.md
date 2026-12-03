# CareerOS — One Student. One AI Companion. Every Career Milestone.

**Live App:** https://careeros-1-ebek.onrender.com  
**Repository:** https://github.com/yashhh-max/careeros  

An original, AI-powered Career Operating System built for **PromptWars x InTheLoop**.

## Features (All 8 Building Blocks)
1. **Career Discovery** — Stage-aware onboarding (Class 10 to Graduate) & Gemini-powered career recommendations.
2. **Dynamic Career Roadmap** — Short/medium/long-term milestones that adapt while preserving completed progress.
3. **Learn & Upskill** — Skill-gap analysis, actionable tasks, and AI practice quizzes.
4. **Build & Showcase** — Skill-matched portfolio projects with GitHub repo linking.
5. **Opportunity Radar** — Curated verified sources + AI opportunity URL/text analyzer.
6. **Professional Identity** — Grounded resume review and mock interview generator.
7. **Internships & Jobs** — Job description skill-matching and application tracker.
8. **Personal AI Career Agent** — Central Gemini Supervisor with shared student memory, day-grouped schedule previews, and transactional apply.

## Local Setup
```bash
npm install
cp .env.example .env
# Add GOOGLE_API_KEY in .env
# Keep APP_ORIGIN=http://localhost:5173 for Vite dev mode
npm run dev            # Runs Express API (8080) + Vite SPA (5173)
```

For local production-bundle preview (`npm start` serves `dist/` on `http://localhost:8080`):
```bash
npm run build
APP_ORIGIN=http://localhost:8080 NODE_ENV=production SESSION_SIGNING_KEY=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))") TRUST_PROXY=0 npm start
```
On Windows PowerShell:
```powershell
npm run build
$env:NODE_ENV="production"
$env:APP_ORIGIN="http://localhost:8080"
$env:TRUST_PROXY="0"
$env:SESSION_SIGNING_KEY=(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
npm start
```

## Verification Commands
```bash
npm test       # Vitest unit + mocked-Gemini HTTP integration suite
npm run typecheck
npm run lint
npm run build
```

## Security & Session Architecture
- **Signed Guest Cookies:** `GET /api/memory` issues an `HttpOnly`, `SameSite=Lax` (`Secure` in production) HMAC-SHA256 signed guest session cookie (`careeros_sid`) and replaces invalid or expired cookies with a fresh empty guest without importing prior data. Protected endpoints reject missing, malformed, tampered, or expired cookies with `401`.
- **Origin Enforcement:** Mutations and AI endpoints enforce exact `APP_ORIGIN` matching (no wildcard CORS). Use `APP_ORIGIN=http://localhost:5173` in local Vite dev and your exact `https://...` origin in production.
- **Rate Limits & Proxy Trust:** Independent bounded sliding-window limiters guard API ingress (per IP), guest session bootstrap (per IP + global), and AI endpoints (per verified guest + global bound), ignoring spoofable headers like `x-session-id`. `TRUST_PROXY=1` trusts only the single reverse-proxy hop in production (`0` locally).
- **Optimistic Concurrency & Schedule Safety:** AI writers capture `revision` before awaiting Gemini and reject stale writes with `409 REVISION_CONFLICT`. Pending weekly tasks are validated for shape, unique IDs, positive integer minutes, valid weekdays, and daily time budget while preserving completed history.

## Known Limitations
- **Ephemeral Free-Tier Storage:** Session files under `.data/sessions/` live on local container disk; on Render Free Web Services, restarts/redeploys clear ephemeral disk unless a persistent volume is attached.
- **Single-Instance In-Memory State:** Rate-limit windows and 15-minute supervisor proposals live in Node memory per process.
- **No User Accounts:** Guest isolation is scoped to the signed `HttpOnly` browser cookie; clearing cookies or switching browsers starts a new guest session.
- **Gemini Quota:** Live AI features depend on `GOOGLE_API_KEY` and upstream Gemini rate/quota limits.

## Deploy on Render (₹0 Blueprint)
CareerOS includes a `render.yaml` Blueprint for a **Render Free Web Service** (`plan: free`, `env: docker`, `healthCheckPath: /api/health`, `PORT=8080`, `TRUST_PROXY=1`):
1. Push this repository to GitHub.
2. In the Render Dashboard, select **New + → Blueprint** and connect the repository.
3. Configure the required `sync: false` variables when prompted:
   - `GOOGLE_API_KEY`: Your server-side Gemini API key.
   - `SESSION_SIGNING_KEY`: A stable random secret of at least 32 random bytes (e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
   - `APP_ORIGIN`: Your exact public Render service URL (e.g. `https://careeros.onrender.com`).
4. Deploy — Render builds the `Dockerfile` and serves both the Express API and Vite SPA on port `8080`.

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full deployment and verification details.
