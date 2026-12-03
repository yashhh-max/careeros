# Blockers & Owner Actions (`BLOCKERS.md`)

**Audit Date:** 2026-12-03  
**Deadline:** 2026-12-03 22:00 IST (approx. 11.5 hours remaining)

---

## Critical Blockers for Final Deployment (Not Blocking Phase 1 Spec/Build)

| ID | Blocker | Impact | Owner Action Required |
|---|---|---|---|
| **BLK-01** | **Google Cloud CLI (`gcloud`) is not installed** | Blocks Cloud Run deployment, GCP project verification, and billing status check. | Install Google Cloud SDK (`gcloud`) on Windows and run `gcloud auth login` + `gcloud config set project <PROJECT_ID>`. |
| **BLK-02** | **GCP Project & Billing Status Unverified** | Cloud Run requires an active GCP project with billing enabled. | Confirm or create a GCP project with billing enabled for Cloud Run (`us-central1` or `asia-south1`). |
| **BLK-03** | **Firebase CLI (`firebase`) not installed** | Only needed if Firebase Hosting/Firestore/Auth is chosen. Note: Hackathon requires **no mandatory login**, so Firestore/Auth are optional. | Optional: `npm i -g firebase-tools` or use `npx firebase-tools` if Firestore is used. |

## Non-Blocking Observations
- **GitHub (`gh`)**: Ready (`yashhh-max` authenticated with `repo` scope). Can create public repo anytime.
- **Gemini API**: `GOOGLE_API_KEY` is already set in environment.
- **Node.js & Playwright**: Ready for immediate full-stack development and E2E browser verification.
