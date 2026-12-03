# Antigravity Capability Audit (`AG_CAPABILITY_AUDIT.md`)

**Audit Date:** 2026-12-03  
**Workspace:** `c:\Users\yashw\OneDrive\Desktop\hack2skill`  
**Execution Surface:** Antigravity Agentic IDE (Windows, PowerShell)  
**Model:** Gemini 4 Hydrogen (Low)

---

## Capability Classification Matrix

| Capability | Status | Evidence & Notes |
|---|---|---|
| **Native Subagents** | **AVAILABLE** | `invoke_subagent`, `send_message`, `manage_subagents` tools active. Built-in roles: `self`, `research`, `browser`, `image-generator`, `firestore-rules-author`, `ai-architect`, `deployment-expert`, `performance-optimizer`. |
| **Custom Subagents** | **AVAILABLE** | `define_subagent` tool active. Supports custom `Name`, `Description`, `SystemPrompt`, and scoped tool permissions (`EnableWriteTools`, `EnableMCPTools`, `EnableSubagentTools`). |
| **Native Swarm Orchestration** | **AVAILABLE (ON-DEMAND)** | `swarm` tool active (`add`, `status`, `models`, `model`, `kill`, `title`). **Constraint:** Only callable when user explicitly invokes `/swarm`, a skill instructs it, or an active swarm exists. For autonomous Phase 1+ execution without `/swarm`, use `invoke_subagent` + `run_workflow`. |
| **Dynamic Workflows** | **AVAILABLE** | `run_workflow` tool active for Python-based multi-agent/tool fan-out orchestration. |
| **Orchestrator Models** | **AVAILABLE** | `invoke_subagent` supports `Model`: `inherit` (Gemini 4 Hydrogen), `flash_lite`, `flash`, `pro`. |
| **Parallel Execution** | **AVAILABLE** | Multiple `invoke_subagent`, `run_command`, `read_file`, `write_file` calls execute concurrently in a single turn. |
| **Git Worktree Isolation** | **AVAILABLE** | `invoke_subagent` supports `Workspace`: `inherit`, `branch` (isolated clone), or `share` (git worktree-like shared repo). |
| **Agent Skills** | **AVAILABLE** | 826 `SKILL.md` files discovered across `builtin`, `config_skills`, `agents_skills`, and `plugins`. |
| **Workspace Rules** | **AVAILABLE** | Global user rules active (`Autonomous Full-Stack AI Engineering & Design Intelligence`). Workspace-level `.antigravity/rules` or `AGENTS.md` can be created in Phase 1. |
| **Workspace Workflows** | **AVAILABLE** | Slash commands (`/goal`, `/plan`, `/teamwork`, `/compact`, `/schedule`, etc.) supported; custom `.agent/workflows/` supported. |
| **JSON Hooks** | **UNVERIFIED** | No active `.claude/settings.json` or Antigravity hook config observed in workspace; `git-guardrails-claude-code` skill is available if needed. |
| **MCP Servers** | **AVAILABLE** | Configured in `C:\Users\yashw\.gemini\antigravity\mcp`: `aas`, `agentpipeline`, `chrome_devtools`, `gsd`, `playwright`, `StitchMCP`, `vercel-plugin_vercel`. |
| **Browser Automation** | **AVAILABLE** | `browser` subagent + `playwright` MCP server (`browser_navigate`, `browser_click`, `browser_snapshot`, `browser_take_screenshot`, etc.) + `playwright` CLI. |
| **Chrome DevTools Integration** | **AVAILABLE** | `chrome_devtools` MCP server configured. |
| **Background Execution** | **AVAILABLE** | `run_command` with `IsDaemon: true` or `WaitMsBeforeAsync`, `manage_task`, `schedule` (one-shot timers & cron). |
| **Agent Artifacts** | **AVAILABLE** | `write_file` with `ArtifactMetadata` writes to `C:\Users\yashw\.gemini\antigravity\brain\<conversation-id>`. |
| **Context Management** | **AVAILABLE** | `update_focus`, `update_steps`, subagent context isolation, `/compact`. |
| **Antigravity SDK** | **UNAVAILABLE / UNVERIFIED** | No local Antigravity SDK package or CLI detected in workspace or PATH. |
