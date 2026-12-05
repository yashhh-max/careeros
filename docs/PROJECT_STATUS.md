# CareerOS — Project Status (`docs/PROJECT_STATUS.md`)

- **Current Status:** `RELEASE_VERIFIED` — deployed on Render Free Web Service at <https://careeros-1-ebek.onrender.com>.
- **Live AI:** Verified on `gemini-3.5-flash-lite` across all 7 AI endpoints (`200 OK`).
- **Automated Tests:** `npm test` — 34 files / 259 tests passing (unit + mocked-Gemini HTTP integration + HTTP hardening + config + proposal state machine).
- **Static Analysis:** `npm run lint` (ESLint, `no-explicit-any: error`), `npm run typecheck`, and `npx tsc -p tsconfig.server.json --noEmit` all pass. Both TypeScript configs enforce `strict`, `noUnusedLocals`, and `noUnusedParameters`.
- **Build & Runtime:** `npm run build` passes (production bundle ≈ 265 kB / ≈ 81 kB gzip); `0.0.0.0:8080` verified.
- **Persistence:** Isolated per-guest JSON files under `.data/sessions/<sid>.json` with atomic temp-file write + rename. Render Free disks are ephemeral, so progress does not survive instance restarts; recovery requires explicit confirmation.
- **Known Limitations:**
  1. Session storage and the in-process rate limiter are single-instance by design (Render Free tier).
  2. Optional Cloud Run deployment is documented in `docs/DEPLOYMENT.md` but not performed; it requires the owner's `gcloud` CLI and billing authorization.
