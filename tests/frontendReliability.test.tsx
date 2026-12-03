import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  acceptAcknowledgedMemory,
  apiFetch,
  getAcknowledgedMemory,
  getErrorMessage,
  isApiError,
  resetClientMemoryCoordinator,
  resetMemory,
  saveMemory,
  toSafeErrorMessage,
} from '../src/lib/api';
import { createEmptyMemory, StudentMemory } from '../src/shared/types';
import { DiscoverPage } from '../src/pages/DiscoverPage';
import { fetchLearningQuiz, LearningPage, toggleLearningTask } from '../src/pages/LearningPage';
import { toggleRoadmapMilestone } from '../src/pages/RoadmapPage';
import { saveProjectGithubUrl, updateProjectStatus } from '../src/pages/ProjectsPage';
import {
  analyzeOpportunitySubmission,
  OpportunitiesPage,
  toggleOpportunityBookmark,
} from '../src/pages/OpportunitiesPage';
import { requestMockInterview, requestResumeReview, saveResumeDraft } from '../src/pages/ProfilePage';
import { analyzeJobDescription, JobsPage, updateJobApplicationStatus } from '../src/pages/JobsPage';
import { applyCopilotProposal } from '../src/pages/CopilotPage';

function makeMemory(overrides: Partial<StudentMemory> = {}): StudentMemory {
  const base = createEmptyMemory('sess-test-1');
  return {
    ...base,
    revision: 3,
    profile: {
      ...base.profile,
      name: 'Aarav',
      selectedCareer: 'Full-Stack Engineer',
      currentSkills: ['TypeScript'],
    },
    targetSkills: ['TypeScript', 'System Design'],
    roadmap: [
      {
        id: 'rm-1',
        title: 'Build REST API',
        horizon: 'Short-Term',
        description: 'Design and test endpoints',
        prerequisites: [],
        skillsGained: ['Node.js'],
        completed: false,
      },
    ],
    learningTasks: [
      {
        id: 'lt-1',
        title: 'Practice System Design',
        skill: 'System Design',
        estimatedMinutes: 30,
        resourceTitle: 'Guide',
        resourceUrl: 'https://example.com/guide',
        completed: false,
      },
    ],
    projects: [
      {
        id: 'proj-1',
        title: 'Career Tracker',
        difficulty: 'Intermediate',
        techStack: ['React', 'TypeScript'],
        objectives: ['Track applications'],
        milestones: [],
        estimatedHours: 12,
        status: 'Suggested',
      },
    ],
    applications: [
      {
        id: 'app-1',
        role: 'Frontend Intern',
        company: 'Acme',
        matchingSkills: ['TypeScript'],
        missingSkills: ['GraphQL'],
        prepSteps: ['Review React hooks'],
        status: 'Preparing',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

function mockJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

describe('API typed errors & coordinator', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('classifies revision conflict, rate limit, service unavailable, and connection errors', async () => {
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      mockJsonResponse(409, {
        error: 'REVISION_CONFLICT',
        message: 'Student memory was updated elsewhere.',
        currentRevision: 5,
      })
    );
    await expect(apiFetch('/api/memory', { method: 'PUT', body: '{}' })).rejects.toMatchObject({
      name: 'ApiError',
      status: 409,
      code: 'REVISION_CONFLICT',
      currentRevision: 5,
    });

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      mockJsonResponse(
        429,
        { error: 'Too many AI requests.' },
        { 'Retry-After': '15' }
      )
    );
    await expect(apiFetch('/api/learning/quiz', { method: 'POST', body: '{}' })).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSeconds: 15,
    });

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response('<html><body>502 Bad Gateway</body></html>', { status: 502 })
    );
    await expect(apiFetch('/api/profile/ai', { method: 'POST', body: '{}' })).rejects.toMatchObject({
      status: 502,
      code: 'SERVICE_UNAVAILABLE',
      message: 'Service is temporarily unavailable. Please try again.',
    });

    globalThis.fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(apiFetch('/api/memory')).rejects.toMatchObject({
      status: 0,
      code: 'CONNECTION_ERROR',
    });
  });

  it('bounds and sanitizes error messages', () => {
    const longMsg = 'A'.repeat(300);
    const safe = toSafeErrorMessage(longMsg, 'Fallback');
    expect(safe.length).toBeLessThanOrEqual(220);
    expect(safe.endsWith('...')).toBe(true);

    expect(toSafeErrorMessage('<!DOCTYPE html><html>err</html>', 'Fallback')).toBe('Fallback');
    expect(getErrorMessage(new ApiError('Rate limited', { status: 429, code: 'RATE_LIMITED' }), 'Fallback')).toBe(
      'Rate limited'
    );
  });

  it('preserves revision/reset coordinator ordering', async () => {
    const initial = makeMemory({ sessionId: 'sess-1', revision: 2 });
    expect(acceptAcknowledgedMemory(initial)).toEqual(initial);

    const stale = makeMemory({ sessionId: 'sess-1', revision: 1 });
    expect(acceptAcknowledgedMemory(stale)).toBeNull();
    expect(getAcknowledgedMemory()?.revision).toBe(2);

    const fresh = { ...createEmptyMemory('sess-1'), revision: 3 };
    globalThis.fetch = vi.fn().mockResolvedValueOnce(mockJsonResponse(200, fresh));
    const resetResult = await resetMemory();
    expect(resetResult.sessionId).toBe('sess-1');
    expect(resetResult.revision).toBe(3);
    expect(resetResult.profile.selectedCareer).toBe('');
    expect(resetResult.roadmap).toEqual([]);
    expect(getAcknowledgedMemory()?.sessionId).toBe('sess-1');
    expect(getAcknowledgedMemory()?.revision).toBe(3);
    expect(getAcknowledgedMemory()?.profile.selectedCareer).toBe('');
    expect(getAcknowledgedMemory()?.roadmap).toEqual([]);
  });
});

describe('AI workflows & seven save paths failure handling', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('throws typed ApiError on all four AI workflows without mutating acknowledged memory', async () => {
    const committed = makeMemory({ revision: 3 });
    acceptAcknowledgedMemory(committed);

    globalThis.fetch = vi.fn().mockResolvedValue(
      mockJsonResponse(502, { error: 'Provider temporarily unavailable.' })
    );

    await expect(fetchLearningQuiz('System Design')).rejects.toBeInstanceOf(ApiError);
    await expect(analyzeOpportunitySubmission('Hackathon details', 'https://example.com')).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(analyzeJobDescription('Frontend Intern', 'Acme', 'React & TS')).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(requestResumeReview('My resume draft')).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });
    await expect(requestMockInterview('My resume draft')).rejects.toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
    });

    expect(getAcknowledgedMemory()).toEqual(committed);
  });

  it('preserves committed state on stale/failing save across all seven save paths', async () => {
    const committed = makeMemory({ revision: 3 });
    acceptAcknowledgedMemory(committed);

    const conflictResponse = () =>
      mockJsonResponse(409, {
        error: 'REVISION_CONFLICT',
        message: 'Student memory was updated elsewhere. Refresh and retry.',
        currentRevision: 4,
      });

    globalThis.fetch = vi.fn().mockImplementation(async () => conflictResponse());

    const paths: Array<() => Promise<unknown>> = [
      () => toggleRoadmapMilestone(committed, 'rm-1'),
      () => toggleLearningTask(committed, 'lt-1'),
      () => updateProjectStatus(committed, 'proj-1', 'In Progress'),
      () => saveProjectGithubUrl(committed, 'proj-1', 'https://github.com/acme/repo'),
      () => saveResumeDraft(committed, 'Updated resume draft'),
      () => toggleOpportunityBookmark(committed, 'opp-gsoc'),
      () => updateJobApplicationStatus(committed, 'app-1', 'Applied'),
    ];

    for (const runPath of paths) {
      let caught: unknown;
      try {
        await runPath();
      } catch (err) {
        caught = err;
      }
      expect(isApiError(caught)).toBe(true);
      expect((caught as ApiError).code).toBe('REVISION_CONFLICT');
      expect((caught as ApiError).currentRevision).toBe(4);
      expect(getAcknowledgedMemory()).toEqual(committed);
    }
  });

  it('supports successful save and Copilot failed apply retry', async () => {
    const committed = makeMemory({ revision: 3 });
    acceptAcknowledgedMemory(committed);

    const updated = makeMemory({
      revision: 4,
      profile: { ...committed.profile, dailyMinutes: 30 },
    });

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse(503, { error: 'Temporary outage' }))
      .mockResolvedValueOnce(mockJsonResponse(200, { memory: updated }));

    await expect(applyCopilotProposal('prop-1', 3)).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(getAcknowledgedMemory()?.revision).toBe(3);

    const retried = await applyCopilotProposal('prop-1', 3);
    expect(retried.memory.revision).toBe(4);
    expect(getAcknowledgedMemory()?.profile.dailyMinutes).toBe(30);

    const savedRoadmap = makeMemory({
      revision: 5,
      roadmap: [{ ...committed.roadmap[0], completed: true }],
    });
    globalThis.fetch = vi.fn().mockResolvedValueOnce(mockJsonResponse(200, savedRoadmap));
    const result = await saveMemory({ roadmap: savedRoadmap.roadmap }, 4);
    expect(result.revision).toBe(5);
    expect(getAcknowledgedMemory()?.roadmap[0].completed).toBe(true);
  });
});

describe('Accessible labels on verified controls', () => {
  it('associates Discover labels with controls and labels Learning, Opportunities, and Jobs controls', () => {
    const memory = makeMemory();
    const noop = () => {};

    const discoverHtml = renderToStaticMarkup(
      <DiscoverPage memory={memory} onUpdate={noop} onGoRoadmap={noop} />
    );
    expect(discoverHtml).toContain('for="discover-stage"');
    expect(discoverHtml).toContain('id="discover-stage"');
    expect(discoverHtml).toContain('for="discover-daily-minutes"');
    expect(discoverHtml).toContain('id="discover-daily-minutes"');

    const learningHtml = renderToStaticMarkup(<LearningPage memory={memory} onUpdate={noop} />);
    expect(learningHtml).toContain('aria-label="Mark complete: Practice System Design"');
    expect(learningHtml).toContain('aria-pressed="false"');

    const oppsHtml = renderToStaticMarkup(<OpportunitiesPage memory={memory} onUpdate={noop} />);
    expect(oppsHtml).toContain('for="opportunity-url"');
    expect(oppsHtml).toContain('id="opportunity-url"');
    expect(oppsHtml).toContain('for="opportunity-description"');
    expect(oppsHtml).toContain('id="opportunity-description"');

    const jobsHtml = renderToStaticMarkup(<JobsPage memory={memory} onUpdate={noop} />);
    expect(jobsHtml).toContain('aria-label="Application status for Frontend Intern at Acme"');
  });
});
