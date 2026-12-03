import { describe, it, expect } from 'vitest';
import { createEmptyMemory } from '../src/shared/types';
import { calculateReadiness } from '../src/lib/readiness';

describe('calculateReadiness', () => {
  it('returns 0 for an empty student memory', () => {
    const mem = createEmptyMemory('test-guest');
    const res = calculateReadiness(mem);
    expect(res.total).toBe(0);
  });

  it('increases readiness as milestones, tasks, projects, and profile are completed', () => {
    const mem = createEmptyMemory('test-guest');
    mem.profile.selectedCareer = 'AI Engineer';
    mem.profile.currentSkills = ['Python', 'TypeScript'];
    mem.resumeDraft = 'Built CareerOS with React, TypeScript, Express, and Gemini API.';
    mem.roadmap = [
      { id: '1', title: 'M1', horizon: 'Short-Term', description: '', prerequisites: [], skillsGained: [], completed: true },
      { id: '2', title: 'M2', horizon: 'Medium-Term', description: '', prerequisites: [], skillsGained: [], completed: false },
    ];
    mem.learningTasks = [
      { id: 't1', title: 'T1', skill: 'Python', estimatedMinutes: 30, resourceTitle: 'Docs', resourceUrl: 'https://python.org', completed: true },
    ];
    const res = calculateReadiness(mem);
    expect(res.total).toBeGreaterThan(40);
    expect(res.profileScore).toBe(15);
  });

  it('caps projectScore at 25, applicationScore at 10, and total at 100', () => {
    const mem = createEmptyMemory('test-cap');
    mem.profile.selectedCareer = 'AI Engineer';
    mem.profile.currentSkills = ['Python'];
    mem.resumeDraft = 'A'.repeat(50);
    mem.roadmap = [
      { id: '1', title: 'M1', horizon: 'Short-Term', description: '', prerequisites: [], skillsGained: [], completed: true },
    ];
    mem.learningTasks = [
      { id: 't1', title: 'T1', skill: 'Python', estimatedMinutes: 30, resourceTitle: 'Docs', resourceUrl: 'https://python.org', completed: true },
    ];
    mem.projects = [
      { id: 'p1', title: 'P1', difficulty: 'Intermediate', techStack: ['TS'], objectives: [], milestones: [], estimatedHours: 10, status: 'Completed' },
      { id: 'p2', title: 'P2', difficulty: 'Intermediate', techStack: ['TS'], objectives: [], milestones: [], estimatedHours: 10, status: 'Completed' },
      { id: 'p3', title: 'P3', difficulty: 'Intermediate', techStack: ['TS'], objectives: [], milestones: [], estimatedHours: 10, status: 'In Progress' },
    ];
    mem.applications = [
      { id: 'a1', role: 'SWE', company: 'Acme', matchScore: 80, missingSkills: [], tailoredResumeBullets: [], status: 'Applied' },
      { id: 'a2', role: 'ML', company: 'Beta', matchScore: 85, missingSkills: [], tailoredResumeBullets: [], status: 'Saved' },
      { id: 'a3', role: 'AI', company: 'Gamma', matchScore: 90, missingSkills: [], tailoredResumeBullets: [], status: 'Interviewing' },
    ];

    const res = calculateReadiness(mem);
    expect(res.roadmapScore).toBe(25);
    expect(res.learningScore).toBe(25);
    expect(res.projectScore).toBe(25);
    expect(res.profileScore).toBe(15);
    expect(res.applicationScore).toBe(10);
    expect(res.total).toBe(100);
  });
});
