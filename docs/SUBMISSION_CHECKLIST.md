# CareerOS — Submission Checklist & Launch Kit (`docs/SUBMISSION_CHECKLIST.md`)

## 1. Pre-Submission Checklist
- [x] All 8 CareerOS building blocks implemented & connected via `StudentMemory`
- [x] Live Gemini integration verified (`gemini-3.5-flash-lite`)
- [x] Opens without mandatory login (signed guest session cookie)
- [x] `npm test` (33 files / 252 tests), `npm run lint`, `npm run typecheck`, and `npm run build` passing
- [ ] **Owner Action:** Approve public GitHub push:
  ```bash
  gh repo create careeros --public --source=. --push
  ```
- [ ] **Owner Action:** Install `gcloud` CLI, authenticate, and deploy to Cloud Run:
  ```bash
  gcloud run deploy careeros --source . --region asia-south1 --allow-unauthenticated --min-instances 0 --max-instances 2 --set-env-vars "NODE_ENV=production,GEMINI_MODEL=gemini-3.5-flash-lite" --set-secrets "GOOGLE_API_KEY=GOOGLE_API_KEY:latest"
  ```
- [ ] **Owner Action:** Publish LinkedIn post & submit on Hack2skill before 10:00 PM IST.

## 2. LinkedIn Post Draft
> Students don't struggle from a lack of resources—they struggle from fragmentation. Roadmaps in one tab, resumes in another, job boards in a third, and zero shared context.
>
> For **PromptWars x InTheLoop**, I built **CareerOS** using **Google Antigravity** and **Gemini (`gemini-3.5-flash-lite`)**—one unified AI Career Operating System with **8 connected modules** (Career Discovery, Dynamic Roadmap, Learn & Upskill, Build & Showcase, Opportunity Radar, Professional Identity, Internships & Jobs, and a Central AI Career Supervisor).
>
> My favorite part: **adaptive planning**. Tell CareerOS *"I started an internship and only have 30 minutes a day"* and it preserves your completed milestones while re-balancing your weekly plan across every module.
>
> 🔗 GitHub: https://github.com/yashhh-max/careeros  
> 🚀 Live App (Render Free Web Service): https://careeros-1-ebek.onrender.com  
>
> #PromptWars #InTheLoop #CareerOS #BuildWithAI
