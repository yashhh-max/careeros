# Skill Activation Matrix (`SKILL_ACTIVATION_MATRIX.md`)

**Rule:** Never load all skills simultaneously. Activate only the role-specific skills needed for the current phase.

| Category | Selected Skills | Primary Location | Activation Phase | Dependencies / Notes |
|---|---|---|---|---|
| **1. Core Orchestration** | `agy-customizations`, `using-agent-skills`, `gsd-new-project`, `gsd-plan-phase`, `gsd-execute-phase`, `gsd-autonomous` | `builtin` / `config\skills` | Phase 0–5 | Drives `.planning/` state |
| **2. Research & Ideation** | `sp-brainstorming`, `matt-research`, `public-apis` | `config\skills` | Phase 1 | `public-apis` uses local Python search script |
| **3. Product Specification** | `gsd-spec-phase`, `addy-planning-and-task-breakdown`, `sp-writing-plans` | `config\skills` | Phase 1 | Produces `SPEC.md` & `REQUIREMENTS.md` |
| **4. Architecture** | `matt-codebase-design`, `addy-api-and-interface-design`, `matt-domain-modeling` | `config\skills` | Phase 1–2 | Defines 8-module CareerOS + shared memory contracts |
| **5. UI/UX** | `ui-ux-pro-max`, `impeccable`, `design-system`, `stitch-skill` | `config\skills` | Phase 2 | `ui-ux-pro-max` uses local Python search |
| **6. Frontend** | `anthropic-frontend-design`, `react-best-practices`, `generative_ui` | `config\skills` / `builtin` | Phase 3 | Next.js / React + Tailwind |
| **7. Backend** | `addy-api-and-interface-design`, `lean-build` | `config\skills` | Phase 3 | API routes, shared student memory store |
| **8. AI Integration** | `gsd-ai-integration-phase`, `ai-sdk` (patterns only) | `config\skills` / `plugins` | Phase 3 | Gemini API (`GOOGLE_API_KEY`) + central AI supervisor |
| **9. Testing** | `superpowers-test-driven-development`, `webapp-testing`, `browser-testing-with-devtools` | `agents\skills` / `config\skills` | Phase 3–4 | Playwright MCP + Chrome DevTools MCP |
| **10. Debugging** | `sp-systematic-debugging`, `matt-diagnosing-bugs` | `config\skills` | Phase 3–4 | Evidence-ranked root-cause analysis |
| **11. Security** | `gsd-secure-phase`, `security-and-hardening`, `web-security-hardening` | `config\skills` | Phase 4 | No exposed keys, no mandatory login, input validation |
| **12. Performance** | `performance-optimization`, `web-motion-auditor` | `config\skills` / `agents\skills` | Phase 4 | Core Web Vitals & bundle size |
| **13. Deployment** | `addy-shipping-and-launch`, `gsd-ship` | `config\skills` | Phase 5 | **Blocked on `gcloud` CLI** (Cloud Run target) |
| **14. Documentation** | `addy-documentation-and-adrs`, `gsd-docs-update` | `config\skills` | Phase 5 | `README.md`, architecture docs |
| **15. Presentation** | `brag`, `remotion-video-agent` | `config\skills` / `agents\skills` | Phase 5 (Optional) | Only if time permits before 10 PM IST |
| **16. Irrelevant / Duplicate** | `vercel-plugin/*`, `netlify/*`, `notion/*`, `gslides`, `agents\skills` duplicates | `plugins` / `agents\skills` | Excluded | Not aligned with Cloud Run / no-login constraints |
