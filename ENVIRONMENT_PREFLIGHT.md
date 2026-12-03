# Environment Preflight (`ENVIRONMENT_PREFLIGHT.md`)

**Audit Date:** 2026-12-03  
**OS:** Windows (PowerShell)  
**Workspace:** `c:\Users\yashw\OneDrive\Desktop\hack2skill` (currently empty)

---

## Tooling & Runtime Availability

| Component | Status | Version / Details |
|---|---|---|
| **Node.js** | **AVAILABLE** | `v26.4.0` |
| **npm / npx** | **AVAILABLE** | `11.17.0` |
| **pnpm / yarn / bun** | **UNAVAILABLE** | Not installed |
| **Git** | **AVAILABLE** | `git version 2.55.0.windows.3` |
| **GitHub CLI (`gh`)** | **AVAILABLE** | `gh version 2.96.0 (2026-07-02)` |
| **GitHub Auth** | **AVAILABLE** | Logged in as `yashhh-max` (keyring, HTTPS, scopes: `gist`, `read:org`, `repo`, `workflow`) |
| **Python** | **AVAILABLE** | `Python 3.11.15` (`pip 26.2.1` on Python 3.12) |
| **Google Cloud CLI (`gcloud`)** | **UNAVAILABLE** | Not in PATH and not found in standard Windows SDK install paths |
| **Google Cloud Project / Billing / Cloud Run** | **UNVERIFIED / BLOCKED** | Cannot verify `gcloud config`, active project, billing status, or Cloud Run access without `gcloud` CLI |
| **Firebase CLI (`firebase`)** | **UNAVAILABLE** | Not in PATH (`npx firebase-tools` can be used if needed, or Firebase MCP/skills) |
| **Gemini API (`GOOGLE_API_KEY`)** | **AVAILABLE** | `GOOGLE_API_KEY` is set in environment (length 39; value redacted) |
| **Gemini API (`GEMINI_API_KEY`)** | **NOT_SET** | `GEMINI_API_KEY` not set (use `GOOGLE_API_KEY` or set `GEMINI_API_KEY` in `.env.local`) |
| **Chrome Browser** | **AVAILABLE** | `C:\Program Files\Google\Chrome\Application\chrome.exe` |
| **Playwright CLI & MCP** | **AVAILABLE** | `playwright` CLI in PATH + `playwright` MCP server configured |
| **Chrome DevTools MCP** | **AVAILABLE** | `chrome_devtools` MCP server configured |
| **Testing Frameworks** | **AVAILABLE (via npm)** | Node.js `v26.4.0` (built-in `node:test`), Playwright, Vitest/Jest installable per project |

## Plugin Account Status
- **Google Workspace plugins** (`gcalendar`, `gdocs`, `gdrive`, `gmail`, `gsheets`, `gslides`): Installed, OAuth2 **not connected**.
- **Netlify / Notion / Vercel plugins**: Installed, waiting on user sign-in (not required for Cloud Run hackathon target).
