# CareerOS — Product Specification (`docs/PRODUCT_SPEC.md`)

**Vision:** One Student. One AI Companion. Every Career Milestone.  
**Target Users:** Students across 7 stages (Class 10, Class 12/Intermediate, UG 1st–4th Year, Graduate/Early-Career).  
**Access:** Immediate guest access without mandatory login; isolated per-session student memory.

## Eight Connected Building Blocks
1. **Career Discovery (`REQ-01`):** Onboarding (stage, interests, strengths, skills, aspirations, daily learning time, learning style) → Gemini-generated personalised career recommendations with suitability, prerequisites, challenges, first steps, and comparison → selecting a career updates shared memory & seeds Roadmap.
2. **Dynamic Career Roadmap (`REQ-02`):** Short/medium/long-term milestones with dependencies & progress tracking. Adapts to goal/time/skill changes while **preserving completed milestones**.
3. **Learn & Upskill (`REQ-03`):** Skill-gap analysis against target career, daily/weekly tasks, verifiable resource links, AI-generated practice quizzes, completion tracking.
4. **Build & Showcase (`REQ-04`):** Skill-matched project ideas, tech stack, milestones, effort estimate, progress tracking, GitHub repo linking, README/portfolio guidance.
5. **Opportunity Radar (`REQ-05`):** Hackathons, fellowships, scholarships, workshops, internships with search/filter, eligibility analysis, bookmarking, deadline tracking, and URL/description analyzer. Clearly labels curated/verified sources vs. user-pasted analysis.
6. **Professional Identity (`REQ-06`):** Student profile, resume content generation & review (grounded in actual student data—no fabrication), LinkedIn/portfolio tips, mock interview Q&A + feedback.
7. **Internships & Jobs (`REQ-07`):** Target role & JD analysis (matching vs. missing skills), prep plan, application tracker (`Saved`, `Preparing`, `Applied`, `Interview`, `Offer`, `Rejected`) updating shared context.
8. **Personal AI Career Agent (`REQ-08`):** Central Gemini-powered Supervisor routing across 8 specialized roles with typed tools, structured student memory, weekly action planning, and adaptive replanning (e.g., *"I started an internship, only 30 min/day"* → updates weekly plan & proposes milestone adjustments while preserving completed work).
