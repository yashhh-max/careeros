# CareerOS — Render Free Web Service Deployment Guide (`docs/DEPLOYMENT.md`)

**Official Public URL:** https://careeros-1-ebek.onrender.com

CareerOS runs as a **₹0 / Free Tier** Docker Web Service on **Render** (`Dockerfile`), serving both the Express API (`/api/*`) and the built Vite SPA (`dist/`) on `0.0.0.0:$PORT` (`8080`).

---

## 1. Updating & Operating the Existing Render Service (Preferred)

CareerOS is already provisioned on Render at **https://careeros-1-ebek.onrender.com**. Prefer updating and redeploying the existing Render Web Service rather than creating a duplicate Blueprint service.

### Required Service Settings & Environment Variables
In the existing Render service's **Environment** tab, verify:
- `NODE_ENV=production`
- `PORT=8080`
- `TRUST_PROXY=1`
- `GEMINI_MODEL=gemini-3.5-flash-lite` — Preserve the deployed `gemini-3.5-flash-lite` value on the existing Render service (independently verified; also the server default if unset)
- `GOOGLE_API_KEY` — Server-side Gemini API key
- `SESSION_SIGNING_KEY` — Stable random secret from at least 32 random bytes (64 hex chars; server fails fast at startup in production if missing or weak):
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```
- `APP_ORIGIN=https://careeros-1-ebek.onrender.com` — Exact public HTTPS origin with no trailing slash

To deploy updates, push the target branch to GitHub (or trigger **Manual Deploy** in the Render Dashboard) so the existing service rebuilds from `Dockerfile`.

---

## 2. Fresh Provisioning via Render Blueprint (`render.yaml`, Secondary)

Only if you need to provision a brand-new Render service from scratch:
1. Push this repository to GitHub.
2. In the Render Dashboard, select **New + → Blueprint** and connect the repository; Render detects `render.yaml` (`plan: free`, `env: docker`, `healthCheckPath: /api/health`, `PORT=8080`, `TRUST_PROXY=1`, and Blueprint default `GEMINI_MODEL=gemini-3.5-flash-lite` for fresh provisioning only).
3. Supply the `sync: false` secrets (`GOOGLE_API_KEY`, `SESSION_SIGNING_KEY`, and `APP_ORIGIN` matching your service's exact `https://...` URL) and click **Apply**.

---

## 3. Operational Notes & Limitations
- **Proxy Trust:** `TRUST_PROXY=1` trusts exactly 1 reverse-proxy hop (Render's load balancer) so `req.ip` reflects the client IP without blindly trusting arbitrary `X-Forwarded-For` headers. Set `TRUST_PROXY=0` when running directly without a reverse proxy.
- **Origin Enforcement:** Mutations and AI endpoints reject untrusted browser `Origin` headers with `403`. In local Vite development use `APP_ORIGIN=http://localhost:5173`; in production set `APP_ORIGIN=https://careeros-1-ebek.onrender.com`.
- **Ephemeral Disk & Cold Starts:** Render Free Web Services spin down after ~15 minutes of inactivity (~30–60s cold start) and reset `.data/sessions/` local disk on redeploy or container restart. Rate-limit windows and 15-minute AI supervisor proposals (`proposalStore.ts`) live in single-instance Node memory.

---

## 4. Local Docker Verification
```bash
docker build -t careeros .
docker run -p 8080:8080 \
  -e GOOGLE_API_KEY=your_key \
  -e SESSION_SIGNING_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")" \
  -e APP_ORIGIN=http://localhost:8080 \
  -e TRUST_PROXY=0 \
  careeros
```

---

## 5. Post-Deploy Verification
1. Check `GET https://careeros-1-ebek.onrender.com/api/health` and confirm `{ "status": "ok", "timestamp": "..." }`.
2. Open `https://careeros-1-ebek.onrender.com` in a browser and verify the CareerOS SPA loads, receives an `HttpOnly` `careeros_sid` cookie from `GET /api/memory`, and can perform a mutation matching `APP_ORIGIN`.
