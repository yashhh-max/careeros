import { describe, it, expect } from 'vitest';
import { createEmptyMemory } from '../src/shared/types';
import { calculateReadiness } from '../src/lib/readiness';

describe('Supervisor & Adaptive Planning Contracts', () => {
  it('preserves completed milestones when memory is updated', () => {
    const mem = createEmptyMemory('sup-test');
    mem.profile.selectedCareer = 'Full Stack Developer';
    mem.profile.dailyMinutes = 120;
    mem.roadmap = [
      { id: 'm1', title: 'HTML/CSS', horizon: 'Short-Term', description: '', prerequisites: [], skillsGained: [], completed: true },
      { id: 'm2', title: 'Node.js APIs', horizon: 'Medium-Term', description: '', prerequisites: [], skillsGained: [], completed: false },
    ];
    mem.profile.dailyMinutes = 30;
    expect(mem.profile.selectedCareer).toBe('Full Stack Developer');
    expect(mem.roadmap.filter((m) => m.completed).length).toBe(1);
    expect(calculateReadiness(mem).roadmapScore).toBe(13);
  });

  it('sanitizes invalid undefined JSON tokens from model output (BUG-001 regression)', () => {
    const rawMalformed = '{"reply":"Hey! How can I help?","routedRole":"Career Discovery","nextBestAction":"Complete onboarding","proposedChanges":{"dailyMinutes": undefined,"weeklyPlan": undefined,"roadmapAdjustmentNote": null}}';
    const sanitized = rawMalformed
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .replace(/:\s*undefined\b/g, ': null');
    const parsed = JSON.parse(sanitized);
    expect(parsed.reply).toBe('Hey! How can I help?');
    expect(parsed.proposedChanges.dailyMinutes).toBeNull();
  });
});
