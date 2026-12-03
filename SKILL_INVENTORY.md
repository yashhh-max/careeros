# Skill Inventory (`SKILL_INVENTORY.md`)

**Audit Date:** 2026-12-03  
**Method:** Automated static inspection of YAML frontmatter and SHA-256 content hashing across all accessible skill directories (no embedded scripts executed).

---

## Discovery Summary

| Location | `SKILL.md` Count | Notes |
|---|---:|---|
| `C:\Users\yashw\.gemini\antigravity\builtin\skills` | 16 | Core Antigravity built-in skills |
| `C:\Users\yashw\.gemini\config\skills` | 326 | User-installed global skills (GSD, Superpowers, Addy, Matt Pocock, UI/UX, etc.) |
| `C:\Users\yashw\.agents\skills` | 348 | Shared agent skills directory (heavy overlap with `config\skills`) |
| `C:\Users\yashw\.gemini\config\plugins` | 136 | Plugin-bundled skills (Firebase, Vercel, Netlify, Notion, Google Workspace) |
| **Total Discovered** | **826** | |
| **Unique Skill Names** | **499** | 295 name collisions across directories |
| **Unique Content Hashes** | **519** | 307 exact duplicate `SKILL.md` files |

## Key Duplicates, Overlaps & Incompatibilities
- **Exact Duplicates (307 files):** Most skills in `C:\Users\yashw\.agents\skills` are exact copies of `C:\Users\yashw\.gemini\config\skills` (e.g., `gsd-*`, `sp-*`, `addy-*`, `matt-*`). **Rule:** Prefer `builtin` first, then `config\skills` over `agents\skills`.
- **Overlapping Orchestrators:** `gsd-autonomous` / `gsd-execute-phase` vs `sp-subagent-driven-development` vs `ruflo` vs `swarm`. **Decision:** Use native Antigravity `invoke_subagent` + `gsd-*` planning artifacts (`.planning/`) as the single source of truth; do not mix `ruflo` or `swarm` unless explicitly requested.
- **Overlapping UI/UX Skills:** `ui-ux-pro-max`, `impeccable`, `frontend-design`, `stitch-skill`, `taste-skill` (`gpt-tasteskill`), `design-system`, `generative_ui`. **Decision:** Use `ui-ux-pro-max` + `impeccable` + `frontend-design` for web app UI; `design-system` for tokens.
- **Incompatible / Out-of-Scope Plugins:** `vercel-plugin`, `netlify`, `notion`, `gcalendar/gdocs/gdrive/gmail/gsheets/gslides` require OAuth/CLI sign-ins and target platforms other than Google Cloud Run.
- **Security Note:** All inspected `SKILL.md` files are markdown instruction sets; no embedded scripts were executed during Phase 0.
