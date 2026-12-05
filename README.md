# CareerOS — One Student. One AI Companion. Every Career Milestone.

**Live App:** https://careeros-1-ebek.onrender.com

Copilot separates advisory model commentary from server-owned operation status. The server stages validated proposals for review; the saved plan changes only after an explicit successful Apply, with revision and session checks. The status region uses the server outcome and saved snapshot. If the model does not return a structured time detection, its commentary is unconstrained and can be inaccurate; use the status and saved plan as the source of truth. Session recovery requires explicit confirmation and quarantined files on Render Free are ephemeral.

Commentary is unconstrained when no structured detection fires; status is server-owned; the injection test covers plan content, not all state.

Accessibility: the Copilot internship shortcut now has an explicit dark-mode hover token (`dark:hover:bg-indigo-900/60`) on `text-indigo-300`, which computes to 6.4–7.6:1 contrast over the plausible dark surfaces — above WCAG AA (4.5:1) for normal text. Applied and failed Copilot outcomes now render distinct success/failure colours inside a polite live region. Role, accessible-name, live-region, and keyboard paths are asserted in a real-DOM test suite (`tests/ui.dom.test.tsx`, jsdom + Testing Library); an automated axe runtime scan is still not part of the verification run.
**Repository:** https://github.com/yashhh-max/careeros

An AI-powered **Career Operating System** (Vertical: **AI-Powered Career OS**) built for **PromptWars x InTheLoop**.

---

## Student Persona & Problem

Students from **Class 10 through Graduate / Early-Career**—especially undergraduates juggling coursework, internships, and placement prep with limited daily study time—often rely on disconnected tools for career exploration, learning roadmaps, skill practice, portfolio projects, hackathons, resume reviews, and job tracking. Because those tools do not share state, a change in a student's schedule (such as starting an internship with only 30 minutes a day) forces them to manually rebuild plans or lose track of completed work.

CareerOS unifies all eight stages of a student's career workflow around a single shared `StudentMemory` state, deterministic schedule and progress rules, and a Central AI Supervisor that adapts plans without overwriting completed milestones.

---

## Architecture & Approach

CareerOS runs as a single-container TypeScript web application (`PORT=8080`) serving both the React SPA and the Express REST API:

- **Frontend (`src/`):** React 19, TypeScript, Vite, Tailwind CSS, and Lucide Icons.
- **Backend (`server/`):** Express, Helmet, Zod request/response validation, and `@google/genai` (server-side Gemini client; `GOOGLE_API_KEY` is never exposed to the browser).
- **Canonical Shared Schema (`src/shared/types.ts`):** `StudentMemory` defines the single source of truth across all 8 modules.
- **Contextual Decisions (Learner Inputs + Rules + Gemini):**
  - **Learner Inputs:** Education stage (`Class 10` to `Graduate / Early-Career`), interests, strengths, self-reported skills, aspirations, daily time budget (`dailyMinutes`), learning style, selected career, resume draft, and completed items.
  - **Deterministic Rules:** `server/services/adaptivePlan.ts` enforces valid weekdays (`Mon`–`Sun`), positive integer task durations (`1–600` min), unique item IDs, no collisions with completed work, and per-day aggregate minutes `<= dailyMinutes`. `src/lib/readiness.ts` computes the 0–100% Readiness Breakdown deterministically from completed milestones, learning tasks, projects, profile completeness, and tracked applications.
  - **Gemini Structured Generation:** `server/services/gemini.ts` and `server/services/aiContracts.ts` validate all model outputs against Zod schemas with string-aware JSON sanitization (`sanitizeModelJSON`) and bounded retries/timeouts.
  - **No Claims of Skill Verification:** Career recommendations explicitly avoid presenting themselves as definitive aptitude diagnoses. Practice quizzes, resume reviews, and mock interviews provide guidance grounded in learner-supplied inputs and projects—not formal credentialing or verified skill assessment.

---

## Shared Memory, Revision Concurrency & Signed Guests

- **Signed Guest Cookies (`server/services/sessionAuth.ts`):** `GET /api/memory` issues an `HttpOnly`, `SameSite=Lax` (`Secure` in production) HMAC-SHA256 signed guest cookie (`careeros_sid`, 7-day TTL). Invalid, malformed, tampered, or expired cookies are replaced with a fresh empty guest on `GET /api/memory` without importing prior data, and protected endpoints reject invalid cookies with `401`.
- **Server-Side Persistence (`server/services/memoryStore.ts`):** Each guest session is stored in `.data/sessions/<sid>.json` using validated session IDs and atomic temp-file write + rename.
- **Optimistic Concurrency (`revision`):** Every `saveMemory` increments a monotonic `revision`. `PUT /api/memory` and `POST /api/supervisor/apply` require `expectedRevision`, and AI writers (`/api/discover`, `/api/select-career`, `/api/opportunities/analyze`, `/api/jobs/analyze`, `/api/supervisor`) capture `baseRev` before awaiting Gemini and return `409 REVISION_CONFLICT` if memory changed in the meantime. On the client, `acceptAcknowledgedMemory` (`src/lib/api.ts`) rejects decreasing revisions, cross-session responses, and late pre-reset responses.

---

## All 8 Modules

1. **Career Discovery (`DiscoverPage` / `POST /api/discover`, `POST /api/select-career`):** Stage-aware onboarding (`Class 10` to `Graduate / Early-Career`) and Gemini-powered career recommendations. Selecting a career seeds the Roadmap, Target Skills, Learning Tasks, Projects, and Weekly Plan while preserving completed items.
2. **Dynamic Career Roadmap (`RoadmapPage` / `PUT /api/memory`):** Short-Term, Medium-Term, and Long-Term milestones with prerequisites and skills gained.
3. **Learn & Upskill (`LearningPage` / `POST /api/learning/quiz`):** Target skill gaps, actionable learning tasks with resource links, and Gemini-generated 3-question multiple-choice practice quizzes.
4. **Build & Showcase (`ProjectsPage` / `PUT /api/memory`):** Portfolio project ideas (`Beginner`, `Intermediate`, `Advanced`) with tech stacks, milestones, status tracking (`Suggested`, `In Progress`, `Completed`), and GitHub repo links.
5. **Opportunity Radar (`OpportunitiesPage` / `POST /api/opportunities/analyze`):** Curated verified sources (GSoC, SIH, MLH) plus an AI opportunity text/URL analyzer (`User-Submitted Analysis`) that avoids inventing missing deadlines.
6. **Professional Identity (`ProfilePage` / `POST /api/profile/ai`):** Grounded resume review (`resume-review`) and 4-question role-specific mock interview generator (`mock-interview`) based on actual skills, projects, and `resumeDraft`.
7. **Internships & Jobs (`JobsPage` / `POST /api/jobs/analyze`):** Job description skill-matcher (`matchingSkills`, `missingSkills`, `prepSteps`) and application tracker (`Saved`, `Preparing`, `Applied`, `Interview`, `Offer`, `Rejected`).
8. **Personal AI Career Agent (`CopilotPage` / `POST /api/supervisor`, `POST /api/supervisor/apply`):** Central Gemini Supervisor with shared `StudentMemory` context, role routing, day-grouped schedule previews, and transactional apply.

---

## 30-Minute Preview & Apply Flow (Preserving Completed Work)

1. **Propose (`POST /api/supervisor`):** When a student reports a schedule change (for example, *"I recently started an internship, so I only have 30 minutes a day to learn."*), `runSupervisor` generates a proposed `dailyMinutes` and `weeklyPlan`.
2. **Validate & Stage (`proposalStore.ts`):** The server validates pending tasks with `validateAdaptiveSchedule` (checking weekday names, `1–600` integer minutes, unique IDs, no collisions with completed items, and per-day totals `<= dailyMinutes`) and stages a 15-minute TTL server-owned proposal (`proposalId`, `baseRevision`) without mutating `dailyMinutes` or `weeklyPlan` yet.
3. **Preview (`CopilotPage.tsx`):** The UI renders a **Proposed Plan Adaptation** card with a **Schedule Preview by Day** (`Mon`–`Sun` buckets showing `totalMinutes / previewDailyBudget min`) and displays the count of preserved completed weekly items and milestones.
4. **Transactional Apply (`POST /api/supervisor/apply`):** Clicking **Apply to Shared State** sends `{ proposalId, expectedRevision }`. The server checks session ownership, proposal validity/expiry (expired or missing proposals generally return `404` because `getProposal` prunes expired entries, with no guarantee of a `410`), and revision match (`409 REVISION_CONFLICT`, or idempotent `{ memory, alreadyApplied: true }` on duplicate apply at the applied revision), re-validates the schedule, and commits `[...completedItems, ...proposedItems]` alongside the updated `dailyMinutes`.

---

## Local Setup & Verification

### Development Mode
```bash
npm install
cp .env.example .env
# Add GOOGLE_API_KEY in .env
# Keep APP_ORIGIN=http://localhost:5173 for Vite dev mode
npm run dev            # Runs Express API (8080) + Vite SPA (5173)
```

### Local Production-Bundle Preview
`npm start` serves the built `dist/` bundle on `http://localhost:8080`:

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

### Type Checks, Tests, Lint & Build
Run **both** TypeScript checks (frontend `tsconfig.json` and server/shared `tsconfig.server.json`) along with tests, linting, and production build:

```bash
npm run typecheck                           # Frontend TypeScript check (tsconfig.json)
npx tsc -p tsconfig.server.json --noEmit    # Server & shared TypeScript check (tsconfig.server.json)
npm test                                    # Vitest unit + mocked-Gemini HTTP integration suite
npm run lint                                # ESLint across src, server, and tests
npm run build                               # Vite client build + server TypeScript emit
```

---

## Validated Baseline Security & Testing Evidence

- **Current Verified Baseline:** 34 files / 259 tests passing in the Vitest suite (`npm test`), establishing the validated security and concurrency baseline (signed `careeros_sid` cookies, exact `APP_ORIGIN` enforcement, strict CSP, `TRUST_PROXY=1`, bounded sliding-window rate limiters, optimistic `revision` conflict handling, transactional `proposalId` preview/apply, and real-DOM accessibility assertions).
- **Security Controls:**
  - **Origin Enforcement:** Mutations and AI endpoints enforce exact `APP_ORIGIN` matching and `sec-fetch-site` checks (no wildcard `*`).
  - **Rate Limits & Proxy Trust:** Bounded sliding-window limiters guard `/api/*` ingress (`120/min` per IP), guest session bootstrap (`30/min` per IP, `200/min` global), and AI endpoints (`20/min` per verified guest, `120/min` global default). `TRUST_PROXY=1` trusts only the single reverse-proxy hop in production (`0` locally).
  - **Prompt Injection Boundaries:** Untrusted user text in `/api/supervisor` and `/api/opportunities/analyze` is delimited and constrained by Zod output validation.

---

## Existing Render Service & Deployment

CareerOS is already deployed as a Render Free Web Service at **https://careeros-1-ebek.onrender.com**. For updates to the existing deployment, update and redeploy that service in the Render Dashboard rather than creating a duplicate Blueprint service (ensure `APP_ORIGIN=https://careeros-1-ebek.onrender.com`, `TRUST_PROXY=1`, `NODE_ENV=production`, `PORT=8080`, `GOOGLE_API_KEY`, and `SESSION_SIGNING_KEY` are configured). `render.yaml` is also included for fresh provisioning if needed.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full details.

---

## Assumptions & Known Limitations

- **Ephemeral Render Free State & Cold Starts:** On Render Free Web Services, instances spin down after ~15 minutes of inactivity (~30–60s cold start) and container restarts/redeploys clear local ephemeral disk (`.data/sessions/`).
- **Single-Instance In-Memory State:** Rate-limit windows and 15-minute supervisor proposals (`proposalStore.ts`) live in Node memory per process.
- **No User Accounts:** Guest isolation is scoped to the signed `HttpOnly` `careeros_sid` cookie; clearing cookies or switching browsers starts a new guest session.
- **Gemini Quota & External Sources:** Live AI features require a valid `GOOGLE_API_KEY` and are subject to upstream Gemini API quota and latency. CareerOS does not scrape external job boards or verify user-claimed skills.
