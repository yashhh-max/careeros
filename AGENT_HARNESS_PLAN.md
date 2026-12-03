# Agent Harness Plan (`AGENT_HARNESS_PLAN.md`)

## Evidence-Driven Execution Harness

1. **Persistent Project Context:** Maintain `.planning/PROJECT.md`, `.planning/ROADMAP.md`, `.planning/REQUIREMENTS.md`, and `.planning/STATE.md` in the workspace root.
2. **Requirements Traceability:** Every CareerOS building block (1–8) + Shared Student Memory + Central AI Supervisor gets a unique ID (`REQ-01`..`REQ-10`) mapped to files and tests.
3. **Phase-Based Execution & Git Checkpoints:**
   - Phase 0: Audit (current)
   - Phase 1: Master Build Specification & Architecture
   - Phase 2: Core Platform, Shared Memory & AI Supervisor
   - Phase 3: 8 CareerOS Modules Implementation
   - Phase 4: E2E Browser QA, Security Gate & Polish
   - Phase 5: GitHub Public Repo & Cloud Run Deployment
   - *Rule:* `git commit` after every verified phase.
4. **Context Isolation:** Delegate heavy exploration to `research` and UI verification to `browser` so the Master Orchestrator context stays clean.
5. **Test-Driven & Anti-Fake Policy:**
   - No fabricated tests, no mocked-out AI responses presented as live Gemini calls, no skipped assertions.
   - Every API route and UI flow must be verified against real `npm run build`, unit/integration tests, and Playwright browser checks.
6. **Security Gates:**
   - Zero hardcoded secrets; `GOOGLE_API_KEY` read only server-side.
   - Application opens without mandatory login.
   - Pre-commit/pre-deploy secret scan before pushing to public GitHub.
7. **Deadline-Aware Prioritisation (10:00 PM IST):**
   - Prioritize working end-to-end 8-module MVP + shared memory + live Gemini supervisor + Cloud Run deploy over optional polish (e.g., launch video).
8. **Verification Before Completion:**
   - `verifier` subagent must confirm all `REQ-01`..`REQ-10` pass live checks before declaring any phase complete.
