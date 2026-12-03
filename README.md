# CareerOS — One Student. One AI Companion. Every Career Milestone.

**Live App:** https://careeros-1-ebek.onrender.com  
**Repository:** https://github.com/yashhh-max/careeros  

An original, AI-powered Career Operating System built for **PromptWars x InTheLoop**.

## Features (All 8 Building Blocks)
1. **Career Discovery** — Stage-aware onboarding (Class 10 to Graduate) & Gemini-powered career recommendations.
2. **Dynamic Career Roadmap** — Short/medium/long-term milestones that adapt while preserving completed progress.
3. **Learn & Upskill** — Skill-gap analysis, actionable tasks, and AI practice quizzes.
4. **Build & Showcase** — Skill-matched portfolio projects with GitHub repo linking.
5. **Opportunity Radar** — Curated verified sources + AI opportunity URL/text analyzer.
6. **Professional Identity** — Grounded resume review and mock interview generator.
7. **Internships & Jobs** — Job description skill-matching and application tracker.
8. **Personal AI Career Agent** — Central Gemini Supervisor with shared student memory and adaptive weekly planning.

## Local Setup
```bash
npm install
cp .env.example .env   # Add your GOOGLE_API_KEY
npm run dev            # Runs Express (8080) + Vite (5173)
```

## Production Build
```bash
npm run build
npm start
```

## Deploy for Free on Render (₹0)
CareerOS includes a `render.yaml` Blueprint configured for a **Render Free Web Service** (`plan: free`, `env: docker`, `healthCheckPath: /api/health`, `PORT=8080`):
1. Push this repository to GitHub.
2. In the Render Dashboard, select **New + → Blueprint** and connect the repository.
3. Set the `GOOGLE_API_KEY` environment variable when prompted (`sync: false` in `render.yaml`).
4. Deploy — Render builds the `Dockerfile` and serves both the Express API and Vite SPA on port `8080`.

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for full deployment and verification details.
