# CareerOS — Render Free Web Service Deployment Guide (`docs/DEPLOYMENT.md`)

CareerOS is configured for **₹0 / Free Tier** deployment on **Render** using a single Docker container (`Dockerfile` + `render.yaml`) that serves both the Express API and the built Vite SPA on `0.0.0.0:$PORT` (`8080`).

## Prerequisites
- A GitHub repository containing this project
- A free [Render](https://render.com) account (no credit card required for Free Web Services)
- A Gemini API key (`GOOGLE_API_KEY`)

## 1. Deploy via Render Blueprint (`render.yaml`)
`render.yaml` defines the web service with:
- `plan: free` (₹0/month)
- `env: docker` (builds from `Dockerfile`)
- `healthCheckPath: /api/health`
- `PORT=8080`, `NODE_ENV=production`, `GEMINI_MODEL=gemini-2.5-flash`
- `GOOGLE_API_KEY` (`sync: false`, entered securely in the Render Dashboard)

Steps:
1. Push your code to GitHub.
2. Open the Render Dashboard and click **New + → Blueprint**.
3. Connect your GitHub repository; Render will detect `render.yaml`.
4. When prompted for `GOOGLE_API_KEY`, paste your Gemini API key.
5. Click **Apply** to start the build and deploy.

> **Note on Render Free Tier:** Free Web Services spin down after 15 minutes of inactivity and take ~30–60 seconds to cold-start on the next request.

## 2. Local Docker Verification
```bash
docker build -t careeros .
docker run -p 8080:8080 -e GOOGLE_API_KEY=your_key careeros
```

## 3. Post-Deploy Verification
1. Check `GET /api/health` on your `https://<service>.onrender.com` URL and confirm `{ "status": "ok" }`.
2. Open the root URL in a browser and verify the CareerOS SPA loads and connects to `/api/memory`.
