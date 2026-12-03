# Agent Orchestration Plan (`AGENT_ORCHESTRATION_PLAN.md`)

## Recommended Orchestration Mode
**Primary:** Native Antigravity Subagents (`invoke_subagent` + `define_subagent`) with `Workspace: "share"` for parallel writers and `Workspace: "inherit"` for readers/verifiers.  
**Sequential Fallback:** Single-agent phased execution using `update_steps` + `.planning/` state files if subagent quota or concurrency limits are hit.

## Agent Hierarchy & Role Assignment

| Role | Subagent Type | Assigned Skills | File Ownership |
|---|---|---|---|
| **Master Orchestrator** | Main Agent | `gsd-autonomous`, `gsd-plan-phase`, `gsd-execute-phase` | `.planning/*`, `ROADMAP.md`, `STATE.md` |
| **Product & Research Agent** | `research` | `sp-brainstorming`, `gsd-spec-phase`, `public-apis` | `.planning/REQUIREMENTS.md`, `SPEC.md` |
| **Software Architect** | `define_subagent` (`architect`) | `matt-codebase-design`, `addy-api-and-interface-design` | `ARCHITECTURE.md`, `src/types/*`, `src/lib/memory/*` |
| **UI/UX Design Agent** | `define_subagent` (`ux-designer`) | `ui-ux-pro-max`, `impeccable`, `design-system` | `DESIGN.md`, `src/styles/*`, `tailwind.config.*` |
| **Frontend Engineer** | `define_subagent` (`frontend-eng`) | `anthropic-frontend-design`, `react-best-practices` | `src/app/*`, `src/components/*` |
| **Backend Engineer** | `define_subagent` (`backend-eng`) | `lean-build`, `addy-api-and-interface-design` | `src/app/api/*`, `src/server/*` |
| **AI Integration Engineer** | `ai-architect` | `gsd-ai-integration-phase` | `src/lib/ai/*`, `src/lib/supervisor/*` |
| **Functional QA Agent** | `browser` | `webapp-testing`, `browser-testing-with-devtools` | `tests/e2e/*` (verification only) |
| **Security Reviewer** | `define_subagent` (`sec-reviewer`) | `gsd-secure-phase`, `web-security-hardening` | Read-only audit + security report |
| **DevOps Engineer** | `deployment-expert` | `addy-shipping-and-launch`, `gsd-ship` | `Dockerfile`, `.github/*`, Cloud Run config |
| **Independent Verification Agent** | `define_subagent` (`verifier`) | `sp-verification-before-completion`, `verify-and-stop` | Read-only verification against `REQUIREMENTS.md` |

## Parallelisation & Conflict Prevention
1. **Phase 1 (Spec & Arch):** `research` + `architect` + `ux-designer` run in parallel; Master Orchestrator merges into `SPEC.md` & `ARCHITECTURE.md`.
2. **Phase 2 (Core Build):** `frontend-eng` (`src/components/*`), `backend-eng` (`src/server/*`), and `ai-architect` (`src/lib/ai/*`) work in strict non-overlapping directory ownership.
3. **Phase 3 (Integration & QA):** `browser` + `sec-reviewer` + `verifier` run after build passes.
4. **Git Checkpoints:** Commit at the end of every phase before launching the next wave.
