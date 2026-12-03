# CareerOS — Cloud Run Deployment Guide (`docs/DEPLOYMENT.md`)

## Prerequisites
- Google Cloud SDK (`gcloud`) installed and authenticated
- A GCP project with Cloud Run and Cloud Build APIs enabled
- A Gemini API key (`GOOGLE_API_KEY`)

## 1. Authenticate & Select Project
```bash
gcloud auth login
gcloud config set project YOUR_GCP_PROJECT_ID
```

## 2. Deploy to Google Cloud Run
Single-container deployment (serves both the Express API and built Vite SPA on `0.0.0.0:$PORT`, defaulting to `8080`, with public access):
```bash
gcloud run deploy careeros \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --set-env-vars "NODE_ENV=production,GEMINI_MODEL=gemini-2.5-flash" \
  --set-secrets "GOOGLE_API_KEY=GOOGLE_API_KEY:latest"
```

## 3. Local Docker Verification
```bash
docker build -t careeros .
docker run -p 8080:8080 -e GOOGLE_API_KEY=your_key careeros
```

## 4. Post-Deploy Verification
1. Check `GET /api/health` on the public `*.run.app` URL and confirm `{ "status": "ok" }`.
2. Open the root URL in a browser and verify the CareerOS SPA loads and connects to `/api/memory`.
