# CareerOS — Render Free Web Service Deployment Guide (`docs/DEPLOYMENT.md`)

CareerOS is configured for **₹0 / Free Tier** deployment on **Render** using a single Docker container (`Dockerfile` + `render.yaml`) that serves both the Express API and the built Vite SPA on `0.0.0.0:$PORT` (`8080`).

## Prerequisites
- A GitHub repository containing this project
- A free [Render](https://render.com) account (no credit card required for Free Web Services)
- A Gemini API key (`GOOGLE_API_KEY`)
- A stable `SESSION_SIGNING_KEY` generated from at least 32 random bytes:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```

## 1. Deploy via Render Blueprint (`render.yaml`)
`render.yaml` defines the web service with:
- `plan: free` (₹0/month)
- `env: docker` (builds from `Dockerfile`)
- `healthCheckPath: /api/health`
- `PORT=8080`, `NODE_ENV=production`, `TRUST_PROXY=1`, `GEMINI_MODEL=gemini-2.5-flash`
- `GOOGLE_API_KEY` (`sync: false`, set securely in Render Dashboard)
- `SESSION_SIGNING_KEY` (`sync: false`, set securely in Render Dashboard; server fails fast at startup in production if missing or under 32 random bytes)
- `APP_ORIGIN` (`sync: false`, set to your exact public HTTPS origin, e.g. `https://careeros.onrender.com`)

Steps:
1. Push your code to GitHub.
2. Open the Render Dashboard and click **New + → Blueprint**.
3. Connect your GitHub repository; Render will detect `render.yaml`.
4. When prompted, enter:
   - `GOOGLE_API_KEY`
   - `SESSION_SIGNING_KEY` (64 hex chars / >= 32 random bytes)
   - `APP_ORIGIN` (your exact `https://<service>.onrender.com` URL without a trailing slash)
5. Click **Apply** to start the build and deploy.

> **Operational Notes & Limitations:**
> - **Proxy Trust:** `TRUST_PROXY=1` trusts exactly 1 reverse-proxy hop (Render's load balancer) so `req.ip` reflects the client IP without blindly trusting arbitrary `X-Forwarded-For` hops. Set `TRUST_PROXY=0` when running directly without a reverse proxy.
> - **Origin Enforcement:** Mutations and AI endpoints reject untrusted browser `Origin` headers with `403`. In local Vite development use `APP_ORIGIN=http://localhost:5173`; in production set `APP_ORIGIN` to the exact deployed HTTPS origin.
> - **Ephemeral Disk & Cold Starts:** Render Free Web Services spin down after 15 minutes of inactivity (~30–60s cold start) and reset `.data/sessions/` local disk on redeploy/restart. Rate-limit counters and 15-minute AI proposals are stored in single-instance memory.

## 2. Local Docker Verification
```bash
docker build -t careeros .
docker run -p 8080:8080 \
  -e GOOGLE_API_KEY=your_key \
  -e SESSION_SIGNING_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")" \
  -e APP_ORIGIN=http://localhost:8080 \
  -e TRUST_PROXY=0 \
  careeros
```

## 3. Post-Deploy Verification
1. Check `GET /api/health` on your `https://<service>.onrender.com` URL and confirm `{ "status": "ok" }`.
2. Open the root URL in a browser and verify the CareerOS SPA loads, receives an `HttpOnly` `careeros_sid` cookie from `/api/memory`, and can perform a mutation matching `APP_ORIGIN`.
