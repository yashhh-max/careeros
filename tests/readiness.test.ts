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
});
