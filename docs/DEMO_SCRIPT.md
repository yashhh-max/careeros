# CareerOS — 3-Minute Demo Script (`docs/DEMO_SCRIPT.md`)

1. **Hook & Problem (0:00 – 0:30)**
   - Students juggle disconnected tools for career discovery, roadmaps, skill practice, projects, and job prep.
   - CareerOS unifies all 8 modules around a single persistent `StudentMemory` and a Central AI Supervisor.

2. **Career Discovery & Roadmap Seeding (0:30 – 1:15)**
   - Open CareerOS (`/`), complete the quick profile in **Career Discovery**, and generate AI-ranked career recommendations.
   - Select a target career to automatically seed the **Roadmap**, **Target Skills**, **Learning Tasks**, **Projects**, and **Weekly Plan**.

3. **Active Learning & Execution (1:15 – 2:00)**
   - Open **Learning & Practice** to generate an AI practice quiz for a target skill.
   - Review **Projects** and **Weekly Plan** to show how progress updates the shared `StudentMemory`.

4. **Central AI Supervisor & Health Check (2:00 – 2:45)**
   - Ask the **AI Supervisor** a cross-module question (e.g., *"What should I focus on this week?"*) and show context-aware guidance.
   - Show `/api/health` returning live Gemini & server status.

5. **Wrap-Up (2:45 – 3:00)**
   - Summarize single-container Cloud Run readiness (`Dockerfile`, `0.0.0.0:$PORT`, `.gitignore` hygiene).
