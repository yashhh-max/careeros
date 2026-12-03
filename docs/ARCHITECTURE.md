# CareerOS — Architecture (`docs/ARCHITECTURE.md`)

## Stack
- **Frontend:** React 19 + TypeScript + Vite + Tailwind CSS + Lucide Icons
- **Backend:** Node.js (`v26.4.0`) + Express + Zod validation + `@google/genai` (official Google Gen AI SDK)
- **Persistence:** Isolated per-guest-session JSON/in-memory store on server + `localStorage` client sync (no mandatory login; clean reset/delete controls).
- **Deployment:** Single-container Docker service (`PORT=8080`) for Google Cloud Run (`*.run.app`), serving both `/api/*` and the built Vite SPA.
- **Testing:** Vitest (unit/API) + Playwright (E2E browser verification).

## Shared Student Memory & Central AI Supervisor
- `src/shared/types.ts`: Canonical Zod-validated `StudentMemory` schema shared between frontend and backend.
- `server/services/gemini.ts`: Server-side Gemini client (`GOOGLE_API_KEY` never sent to browser) with structured JSON outputs, timeouts, retries, and transparent error states (no silent fake AI).
- `server/services/supervisor.ts`: Central AI Supervisor that reads `StudentMemory`, routes intent to the appropriate specialized role, proposes state updates, and applies approved changes across all 8 modules.
