# CareerOS — Cloud Run Deployment Guide (`docs/DEPLOYMENT.md`)

1. Install Google Cloud SDK (`gcloud`) and authenticate:
   ```bash
   gcloud auth login
   gcloud config set project YOUR_GCP_PROJECT_ID
   ```
2. Deploy to Google Cloud Run (single container, port 8080, public access without mandatory login):
   ```bash
   gcloud run deploy careeros \
     --source . \
     --region asia-south1 \
     --allow-unauthenticated \
     --set-env-vars "NODE_ENV=production,GEMINI_MODEL=gemini-2.5-flash" \
     --set-secrets "GOOGLE_API_KEY=GOOGLE_API_KEY:latest"
   ```
3. Verify `/api/health` and the public `*.run.app` URL.
