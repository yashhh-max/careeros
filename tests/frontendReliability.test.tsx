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
import { AppHeader } from '../src/App';
import { DiscoverPage } from '../src/pages/DiscoverPage';
import { fetchLearningQuiz, LearningPage, toggleLearningTask } from '../src/pages/LearningPage';
import { RoadmapPage, toggleRoadmapMilestone } from '../src/pages/RoadmapPage';
import { ProjectsPage, saveProjectGithubUrl, updateProjectStatus } from '../src/pages/ProjectsPage';
import {
  analyzeOpportunitySubmission,
  OpportunitiesPage,
  toggleOpportunityBookmark,
} from '../src/pages/OpportunitiesPage';
import { requestMockInterview, requestResumeReview, saveResumeDraft } from '../src/pages/ProfilePage';
import { analyzeJobDescription, JobsPage, updateJobApplicationStatus } from '../src/pages/JobsPage';
import {
  applyCopilotProposal,
  CopilotPage,
  getGuardedLocalCopilotFallback,
  getLocalCopilotFallback,
  ProposalPreviewCard,
} from '../src/pages/CopilotPage';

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

describe('Completed-work preservation across Roadmap, Projects, and Copilot', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('preserves existing completed roadmap milestones when toggling another milestone without mutating input', async () => {
    const committed = makeMemory({
      revision: 3,
      roadmap: [
        {
          id: 'rm-1',
          title: 'Build REST API',
          horizon: 'Short-Term',
          description: 'Design and test endpoints',
          prerequisites: [],
          skillsGained: ['Node.js'],
          completed: true,
        },
        {
          id: 'rm-2',
          title: 'Deploy Service',
          horizon: 'Medium-Term',
          description: 'Containerize and deploy API',
          prerequisites: ['rm-1'],
          skillsGained: ['Docker'],
          completed: false,
        },
      ],
    });
    acceptAcknowledgedMemory(committed);

    const serverUpdated = makeMemory({
      revision: 4,
      roadmap: [
        { ...committed.roadmap[0], completed: true },
        { ...committed.roadmap[1], completed: true },
      ],
    });
    const fetchMock = vi.fn().mockResolvedValueOnce(mockJsonResponse(200, serverUpdated));
    globalThis.fetch = fetchMock;

    const result = await toggleRoadmapMilestone(committed, 'rm-2');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(committed.roadmap[0].completed).toBe(true);
    expect(committed.roadmap[1].completed).toBe(false);
    expect(result.revision).toBe(4);
    expect(result.roadmap.find((m) => m.id === 'rm-1')?.completed).toBe(true);
    expect(result.roadmap.find((m) => m.id === 'rm-2')?.completed).toBe(true);
    expect(getAcknowledgedMemory()?.roadmap.every((m) => m.completed)).toBe(true);
  });

  it('preserves completed projects, trims GitHub URLs, and skips blank URL saves', async () => {
    const committed = makeMemory({
      revision: 3,
      projects: [
        {
          id: 'proj-done',
          title: 'Portfolio Tracker',
          difficulty: 'Advanced',
          techStack: ['React', 'Node.js'],
          objectives: ['Ship live demo'],
          milestones: [],
          estimatedHours: 20,
          status: 'Completed',
          githubUrl: 'https://github.com/acme/portfolio',
        },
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
    });
    acceptAcknowledgedMemory(committed);

    const blankFetchMock = vi.fn();
    globalThis.fetch = blankFetchMock;
    const blankResult = await saveProjectGithubUrl(committed, 'proj-1', '   \t\n  ');
    expect(blankResult).toBeNull();
    expect(blankFetchMock).not.toHaveBeenCalled();
    expect(getAcknowledgedMemory()).toEqual(committed);

    const statusUpdated = makeMemory({
      revision: 4,
      projects: [
        committed.projects[0],
        { ...committed.projects[1], status: 'In Progress' },
      ],
    });
    globalThis.fetch = vi.fn().mockResolvedValueOnce(mockJsonResponse(200, statusUpdated));
    const afterStatus = await updateProjectStatus(committed, 'proj-1', 'In Progress');
    expect(committed.projects[1].status).toBe('Suggested');
    expect(afterStatus.projects[0].status).toBe('Completed');
    expect(afterStatus.projects[0].githubUrl).toBe('https://github.com/acme/portfolio');
    expect(afterStatus.projects[1].status).toBe('In Progress');

    const urlUpdated = makeMemory({
      revision: 5,
      projects: [
        { ...afterStatus.projects[0], githubUrl: 'https://github.com/acme/portfolio-v2' },
        afterStatus.projects[1],
      ],
    });
    globalThis.fetch = vi.fn().mockResolvedValueOnce(mockJsonResponse(200, urlUpdated));
    const afterUrl = await saveProjectGithubUrl(afterStatus, 'proj-done', '  https://github.com/acme/portfolio-v2  ');
    expect(afterUrl?.projects[0].status).toBe('Completed');
    expect(afterUrl?.projects[0].githubUrl).toBe('https://github.com/acme/portfolio-v2');
    expect(getAcknowledgedMemory()?.projects[0].githubUrl).toBe('https://github.com/acme/portfolio-v2');
  });

  it('preserves completed roadmap and learning progress and rejects stale revision overwrite in coordinator', () => {
    const committed = makeMemory({
      revision: 4,
      roadmap: [{ ...makeMemory().roadmap[0], completed: true }],
      learningTasks: [{ ...makeMemory().learningTasks[0], completed: true }],
    });
    expect(acceptAcknowledgedMemory(committed)).toEqual(committed);

    const staleAttempt = makeMemory({
      revision: 3,
      roadmap: [{ ...makeMemory().roadmap[0], completed: false }],
      learningTasks: [{ ...makeMemory().learningTasks[0], completed: false }],
    });
    expect(acceptAcknowledgedMemory(staleAttempt)).toBeNull();
    expect(getAcknowledgedMemory()?.revision).toBe(4);
    expect(getAcknowledgedMemory()?.roadmap[0].completed).toBe(true);
    expect(getAcknowledgedMemory()?.learningTasks[0].completed).toBe(true);
  });
});

describe('Copilot proposal budget rejection, duplicate apply guard, and error feedback', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('rejects over-budget proposal apply without mutating acknowledged memory', async () => {
    const committed = makeMemory({
      revision: 3,
      profile: {
        ...makeMemory().profile,
        dailyMinutes: 45,
      },
    });
    acceptAcknowledgedMemory(committed);

    const fetchMock = vi.fn().mockResolvedValueOnce(
      mockJsonResponse(422, {
        error: 'Proposed schedule exceeds daily budget of 30 minutes.',
      })
    );
    globalThis.fetch = fetchMock;

    let caught: unknown;
    try {
      await applyCopilotProposal('prop-over-budget', 3);
    } catch (err) {
      caught = err;
    }

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isApiError(caught)).toBe(true);
    expect((caught as ApiError).status).toBe(422);
    expect(getErrorMessage(caught, 'Failed to apply proposal')).toBe(
      'Proposed schedule exceeds daily budget of 30 minutes.'
    );
    expect(getAcknowledgedMemory()?.revision).toBe(3);
    expect(getAcknowledgedMemory()?.profile.dailyMinutes).toBe(45);
  });

  it('supports idempotent alreadyApplied responses and blocks stale duplicate apply replays', async () => {
    const committed = makeMemory({ revision: 3 });
    acceptAcknowledgedMemory(committed);

    const appliedMemory = makeMemory({
      revision: 4,
      profile: { ...committed.profile, dailyMinutes: 30 },
    });

    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse(200, { memory: appliedMemory, alreadyApplied: true }))
      .mockResolvedValueOnce(
        mockJsonResponse(409, {
          error: 'REVISION_CONFLICT',
          message: 'Proposal was already applied at a newer revision.',
          currentRevision: 4,
        })
      );

    const first = await applyCopilotProposal('prop-1', 3);
    expect(first.alreadyApplied).toBe(true);
    expect(first.memory.revision).toBe(4);
    expect(getAcknowledgedMemory()?.revision).toBe(4);
    expect(getAcknowledgedMemory()?.profile.dailyMinutes).toBe(30);

    await expect(applyCopilotProposal('prop-1', 3)).rejects.toMatchObject({
      status: 409,
      code: 'REVISION_CONFLICT',
      currentRevision: 4,
    });
    expect(getAcknowledgedMemory()?.revision).toBe(4);
    expect(getAcknowledgedMemory()?.profile.dailyMinutes).toBe(30);
  });

  it('produces safe error feedback and preserves committed state on connection, rate-limit, and 503 HTML errors', async () => {
    const committed = makeMemory({ revision: 3 });
    acceptAcknowledgedMemory(committed);

    globalThis.fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    let roadmapErr: unknown;
    try {
      await toggleRoadmapMilestone(committed, 'rm-1');
    } catch (err) {
      roadmapErr = err;
    }
    expect(isApiError(roadmapErr)).toBe(true);
    expect((roadmapErr as ApiError).status).toBe(0);
    expect((roadmapErr as ApiError).code).toBe('CONNECTION_ERROR');
    expect(getAcknowledgedMemory()).toEqual(committed);

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      mockJsonResponse(429, { error: 'Too many save requests.' }, { 'Retry-After': '20' })
    );
    let projectStatusErr: unknown;
    try {
      await updateProjectStatus(committed, 'proj-1', 'Completed');
    } catch (err) {
      projectStatusErr = err;
    }
    expect(isApiError(projectStatusErr)).toBe(true);
    expect((projectStatusErr as ApiError).status).toBe(429);
    expect((projectStatusErr as ApiError).code).toBe('RATE_LIMITED');
    expect((projectStatusErr as ApiError).retryAfterSeconds).toBe(20);
    expect(getErrorMessage(projectStatusErr, 'Failed to update project status.')).toBe('Too many save requests.');
    expect(getAcknowledgedMemory()).toEqual(committed);

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response('<html><body>503 Service Unavailable</body></html>', { status: 503 })
    );
    let projectUrlErr: unknown;
    try {
      await saveProjectGithubUrl(committed, 'proj-1', 'https://github.com/acme/repo');
    } catch (err) {
      projectUrlErr = err;
    }
    expect(isApiError(projectUrlErr)).toBe(true);
    expect((projectUrlErr as ApiError).status).toBe(503);
    expect((projectUrlErr as ApiError).code).toBe('SERVICE_UNAVAILABLE');
    const safeUrlMsg = getErrorMessage(projectUrlErr, 'Failed to save repository link.');
    expect(safeUrlMsg.includes('<html>')).toBe(false);
    expect(getAcknowledgedMemory()).toEqual(committed);

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response('<html><body>502 Bad Gateway</body></html>', { status: 502 })
    );
    let copilotErr: unknown;
    try {
      await applyCopilotProposal('prop-1', 3);
    } catch (err) {
      copilotErr = err;
    }
    expect(isApiError(copilotErr)).toBe(true);
    expect((copilotErr as ApiError).code).toBe('SERVICE_UNAVAILABLE');
    expect(getErrorMessage(copilotErr, 'Failed to apply proposal')).toBe(
      'Service is temporarily unavailable. Please try again.'
    );
    expect(getAcknowledgedMemory()).toEqual(committed);
  });
});

describe('Renderable behavior for RoadmapPage, ProjectsPage, and CopilotPage', () => {
  it('renders RoadmapPage empty state and completed vs pending milestones across horizons', () => {
    const noop = () => {};
    const emptyMemory = makeMemory({
      profile: { ...makeMemory().profile, selectedCareer: '' },
      roadmap: [],
    });
    const emptyHtml = renderToStaticMarkup(<RoadmapPage memory={emptyMemory} onUpdate={noop} />);
    expect(emptyHtml).toContain('Select a career in Discover to generate your personalized roadmap.');
    expect(emptyHtml).toContain('No roadmap milestones yet.');

    const populatedMemory = makeMemory({
      roadmap: [
        {
          id: 'rm-1',
          title: 'Build REST API',
          horizon: 'Short-Term',
          description: 'Design and test endpoints',
          prerequisites: [],
          skillsGained: ['Node.js'],
          completed: true,
        },
        {
          id: 'rm-2',
          title: 'System Design Case Study',
          horizon: 'Medium-Term',
          description: 'Document tradeoffs',
          prerequisites: ['rm-1'],
          skillsGained: ['Architecture'],
          completed: false,
        },
      ],
    });
    const populatedHtml = renderToStaticMarkup(<RoadmapPage memory={populatedMemory} onUpdate={noop} />);
    expect(populatedHtml).toContain('Active path: Full-Stack Engineer. Completed milestones are preserved across plan updates.');
    expect(populatedHtml).toContain('Short-Term');
    expect(populatedHtml).toContain('Medium-Term');
    expect(populatedHtml).not.toContain('Long-Term');
    expect(populatedHtml).toContain('aria-pressed="true"');
    expect(populatedHtml).toContain('aria-pressed="false"');
    expect(populatedHtml).toContain('line-through');
    expect(populatedHtml).toContain('Build REST API');
    expect(populatedHtml).toContain('System Design Case Study');
  });

  it('renders ProjectsPage empty state, status buttons, and conditional GitHub repository links', () => {
    const noop = () => {};
    const emptyHtml = renderToStaticMarkup(<ProjectsPage memory={makeMemory({ projects: [] })} onUpdate={noop} />);
    expect(emptyHtml).toContain('Select a career in Discover to generate personalized project ideas.');

    const populatedMemory = makeMemory({
      projects: [
        {
          id: 'proj-done',
          title: 'Portfolio Tracker',
          difficulty: 'Advanced',
          techStack: ['React', 'Node.js'],
          objectives: ['Ship live demo'],
          milestones: [],
          estimatedHours: 20,
          status: 'Completed',
          githubUrl: 'https://github.com/acme/portfolio',
        },
        makeMemory().projects[0],
      ],
    });
    const html = renderToStaticMarkup(<ProjectsPage memory={populatedMemory} onUpdate={noop} />);
    expect(html).toContain('Portfolio Tracker');
    expect(html).toContain('Career Tracker');
    expect(html).toContain('aria-label="GitHub repository URL for Portfolio Tracker"');
    expect(html).toContain('aria-label="GitHub repository URL for Career Tracker"');
    expect(html).toContain('aria-label="Open GitHub repository for Portfolio Tracker"');
    expect(html).not.toContain('aria-label="Open GitHub repository for Career Tracker"');
    expect(html).toContain('https://github.com/acme/portfolio');
  });

  it('renders CopilotPage initial state with accessible controls, quick prompts, and no premature proposal section', () => {
    const noop = () => {};
    const html = renderToStaticMarkup(<CopilotPage memory={makeMemory()} onUpdate={noop} />);
    expect(html).toContain('Personal AI Career Agent');
    expect(html).toContain('I started an internship, only 30 min/day');
    expect(html).toContain('What is my next best action?');
    expect(html).toContain('Ask your CareerOS Supervisor anything about your roadmap, skills, projects, or schedule.');
    expect(html).toContain('for="copilot-message-input"');
    expect(html).toContain('id="copilot-message-input"');
    expect(html).toContain('aria-label="Message to AI Career Copilot"');
    expect(html).toContain('aria-label="Send message to AI Career Copilot"');
    expect(html).toContain('role="status"');
    expect(html).not.toContain('Proposed Plan Adaptation');
    expect(html).not.toContain('Local Non-AI Guidance');
  });

  it('renders ProposalPreviewCard with explicit pending user approval status and hides raw model notes', () => {
    const html = renderToStaticMarkup(
      <ProposalPreviewCard
        proposal={{
          proposalId: 'prop-ui-1',
          baseRevision: 3,
          sessionId: 'sess-test-1',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Review plan',
          dailyMinutes: 30,
          weeklyPlan: [
            { id: 'wp-1', day: 'Mon', focus: 'TS drill', minutes: 30, module: 'Learning', completed: false },
          ],
          roadmapAdjustmentNote: 'Your new 30-minute routine is in effect.',
        }}
        weeklyPlan={[]}
        defaultDailyMinutes={90}
        applying={false}
        onApply={() => {}}
      />
    );
    expect(html).toContain('Proposed Plan Adaptation (Weekly Planning)');
    expect(html).toContain('Pending user approval');
    expect(html).toContain('nothing has been applied yet');
    expect(html).toContain('Apply to Shared State');
    expect(html).toContain('30 min/day');
    expect(html).not.toContain('Your new 30-minute routine is in effect.');
  });

  it('uses accessible light and dark contrast classes on completed RoadmapPage and LearningPage titles while preserving strike-through', () => {
    const noop = () => {};
    const memory = makeMemory({
      roadmap: [
        {
          id: 'rm-done',
          title: 'Completed Milestone Title',
          horizon: 'Short-Term',
          description: 'Finished milestone',
          prerequisites: [],
          skillsGained: ['Node.js'],
          completed: true,
        },
        {
          id: 'rm-todo',
          title: 'Pending Milestone Title',
          horizon: 'Short-Term',
          description: 'Upcoming milestone',
          prerequisites: [],
          skillsGained: ['TypeScript'],
          completed: false,
        },
      ],
      learningTasks: [
        {
          id: 'lt-done',
          title: 'Completed Task Title',
          skill: 'TypeScript',
          estimatedMinutes: 20,
          resourceTitle: 'Docs',
          resourceUrl: 'https://example.com/docs',
          completed: true,
        },
        {
          id: 'lt-todo',
          title: 'Pending Task Title',
          skill: 'System Design',
          estimatedMinutes: 30,
          resourceTitle: 'Guide',
          resourceUrl: 'https://example.com/guide',
          completed: false,
        },
      ],
    });

    const roadmapHtml = renderToStaticMarkup(<RoadmapPage memory={memory} onUpdate={noop} />);
    const completedMilestoneMatch = roadmapHtml.match(/<span class="([^"]*)">Completed Milestone Title<\/span>/);
    expect(completedMilestoneMatch?.[1]).toContain('line-through');
    expect(completedMilestoneMatch?.[1]).toContain('text-slate-600');
    expect(completedMilestoneMatch?.[1]).toContain('dark:text-slate-400');
    expect(completedMilestoneMatch?.[1]).not.toMatch(/(^|\s)text-slate-400(\s|$)/);

    const pendingMilestoneMatch = roadmapHtml.match(/<span class="([^"]*)">Pending Milestone Title<\/span>/);
    expect(pendingMilestoneMatch?.[1]).toContain('text-slate-900');
    expect(pendingMilestoneMatch?.[1]).toContain('dark:text-white');
    expect(pendingMilestoneMatch?.[1]).not.toContain('line-through');

    const learningHtml = renderToStaticMarkup(<LearningPage memory={memory} onUpdate={noop} />);
    const completedTaskMatch = learningHtml.match(/<div class="([^"]*)">Completed Task Title<\/div>/);
    expect(completedTaskMatch?.[1]).toContain('line-through');
    expect(completedTaskMatch?.[1]).toContain('text-slate-600');
    expect(completedTaskMatch?.[1]).toContain('dark:text-slate-400');
    expect(completedTaskMatch?.[1]).not.toMatch(/(^|\s)text-slate-400(\s|$)/);

    const pendingTaskMatch = learningHtml.match(/<div class="([^"]*)">Pending Task Title<\/div>/);
    expect(pendingTaskMatch?.[1]).toContain('text-slate-900');
    expect(pendingTaskMatch?.[1]).toContain('dark:text-white');
    expect(pendingTaskMatch?.[1]).not.toContain('line-through');
  });

  it('uses accessible light and dark contrast classes in AppHeader daily budget, LearningPage metadata/empty skill state/resource link, and makes Copilot conversation container keyboard focusable', () => {
    const noop = () => {};

    const headerHtml = renderToStaticMarkup(
      <AppHeader
        selectedCareer="Full-Stack Engineer"
        dailyMinutes={30}
        readinessTotal={65}
        onOpenMobile={noop}
      />
    );
    const dailyMinutesMatch = headerHtml.match(/<span class="([^"]*)">30 min\/day<\/span>/);
    expect(dailyMinutesMatch?.[1]).toContain('text-slate-600');
    expect(dailyMinutesMatch?.[1]).toContain('dark:text-slate-300');
    expect(dailyMinutesMatch?.[1]).not.toContain('text-slate-500');

    const populatedLearningMemory = makeMemory({
      profile: {
        ...makeMemory().profile,
        currentSkills: ['TypeScript', 'System Design'],
      },
      targetSkills: ['TypeScript', 'System Design'],
    });
    const learningHtml = renderToStaticMarkup(
      <LearningPage memory={populatedLearningMemory} onUpdate={noop} />
    );
    const emptySkillMatch = learningHtml.match(
      /<span class="([^"]*)">Select a career in Discover to compute skill gaps\.<\/span>/
    );
    expect(emptySkillMatch?.[1]).toContain('text-slate-600');
    expect(emptySkillMatch?.[1]).toContain('dark:text-slate-400');
    expect(emptySkillMatch?.[1]).not.toContain('text-slate-500');

    const metadataMatch = learningHtml.match(
      /<div class="([^"]*)"><span class="font-mono">30 min<\/span><span>Skill: System Design<\/span>/
    );
    expect(metadataMatch?.[1]).toContain('text-slate-600');
    expect(metadataMatch?.[1]).toContain('dark:text-slate-400');
    expect(metadataMatch?.[1]).not.toContain('text-slate-500');

    const resourceLinkMatch = learningHtml.match(/<a[^>]*href="https:\/\/example\.com\/guide"[^>]*>/);
    expect(resourceLinkMatch?.[0]).toContain('text-indigo-600');
    expect(resourceLinkMatch?.[0]).toContain('dark:text-indigo-400');

    const copilotMemory = makeMemory({
      recentInteractions: [
        { role: 'user', text: 'How should I pace my week?' },
        { role: 'assistant', text: 'Focus on System Design for 30 min/day.' },
      ],
    });
    const copilotHtml = renderToStaticMarkup(
      <CopilotPage memory={copilotMemory} onUpdate={noop} />
    );
    const scrollContainerMatch = copilotHtml.match(/<div[^>]*overflow-y-auto[^>]*>/);
    expect(scrollContainerMatch).not.toBeNull();
    expect(scrollContainerMatch?.[0]).toContain('max-h-96');
    expect(scrollContainerMatch?.[0]).toContain('tabindex="0"');
    expect(scrollContainerMatch?.[0]).toContain('role="region"');
    expect(scrollContainerMatch?.[0]).toContain('aria-label="Conversation history"');
    expect(scrollContainerMatch?.[0]).toContain('focus-visible:outline-none');
    expect(scrollContainerMatch?.[0]).toContain('focus-visible:ring-2');
    expect(scrollContainerMatch?.[0]).toContain('focus-visible:ring-indigo-600');
    expect(scrollContainerMatch?.[0]).toContain('dark:focus-visible:ring-indigo-400');
  });
});

describe('Copilot local non-AI fallback', () => {
  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  it('uses first pending weekly item, skips completed weekly items, falls back to learning task, and handles empty state', () => {
    const serviceUnavailable = new ApiError('Service is temporarily unavailable. Please try again.', {
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });

    const withPendingWeekly = makeMemory({
      weeklyPlan: [
        {
          id: 'wp-done',
          day: 'Mon',
          focus: 'Completed Setup',
          module: 'Roadmap',
          minutes: 20,
          completed: true,
        },
        {
          id: 'wp-next',
          day: 'Tuesday',
          focus: 'Build REST Endpoints',
          module: 'Projects',
          minutes: 45,
          completed: false,
        },
        {
          id: 'wp-later',
          day: 'Wed',
          focus: 'Write Unit Tests',
          module: 'Learning',
          minutes: 30,
          completed: false,
        },
      ],
    });
    const weeklyGuidance = getLocalCopilotFallback(withPendingWeekly, serviceUnavailable);
    expect(weeklyGuidance).toContain('Local non-AI guidance');
    expect(weeklyGuidance).toContain('Build REST Endpoints');
    expect(weeklyGuidance).toContain('Tue');
    expect(weeklyGuidance).toContain('45 min');
    expect(weeklyGuidance).not.toContain('Completed Setup');
    expect(weeklyGuidance).not.toContain('Write Unit Tests');

    const withLearningFallback = makeMemory({
      weeklyPlan: [
        {
          id: 'wp-done',
          day: 'Mon',
          focus: 'Completed Setup',
          module: 'Roadmap',
          minutes: 20,
          completed: true,
        },
      ],
      learningTasks: [
        {
          id: 'lt-done',
          title: 'Completed Intro Task',
          skill: 'TypeScript',
          estimatedMinutes: 15,
          resourceTitle: 'Docs',
          resourceUrl: 'https://example.com/docs',
          completed: true,
        },
        {
          id: 'lt-next',
          title: 'Practice System Design',
          skill: 'System Design',
          estimatedMinutes: 30,
          resourceTitle: 'Guide',
          resourceUrl: 'https://example.com/guide',
          completed: false,
        },
      ],
    });
    const learningGuidance = getLocalCopilotFallback(withLearningFallback, serviceUnavailable);
    expect(learningGuidance).toContain('Local non-AI guidance');
    expect(learningGuidance).toContain('Practice System Design');
    expect(learningGuidance).not.toContain('Completed Intro Task');

    const emptyWork = makeMemory({
      weeklyPlan: [],
      learningTasks: [
        {
          id: 'lt-done',
          title: 'Completed Intro Task',
          skill: 'TypeScript',
          estimatedMinutes: 15,
          resourceTitle: 'Docs',
          resourceUrl: 'https://example.com/docs',
          completed: true,
        },
      ],
    });
    const emptyGuidance = getLocalCopilotFallback(emptyWork, serviceUnavailable);
    expect(emptyGuidance).toContain('Local non-AI guidance');
    expect(emptyGuidance).toContain('No saved pending work is available');
  });

  it('leaves saved memory unchanged and returns null for non-service errors while preserving error messages', () => {
    const committed = makeMemory({
      revision: 3,
      weeklyPlan: [
        {
          id: 'wp-1',
          day: 'Mon',
          focus: 'Review TypeScript',
          module: 'Learning',
          minutes: 30,
          completed: false,
        },
      ],
    });
    const snapshot = structuredClone(committed);
    acceptAcknowledgedMemory(committed);

    const serviceUnavailable = new ApiError('Service is temporarily unavailable. Please try again.', {
      status: 502,
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(getLocalCopilotFallback(committed, serviceUnavailable)).toContain('Review TypeScript');
    expect(getErrorMessage(serviceUnavailable, 'Supervisor request failed')).toBe(
      'Service is temporarily unavailable. Please try again.'
    );
    expect(committed).toEqual(snapshot);
    expect(getAcknowledgedMemory()).toEqual(snapshot);

    const nonFallbackErrors: unknown[] = [
      new ApiError('Too many AI requests.', { status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 15 }),
      new ApiError('Student memory was updated elsewhere.', { status: 409, code: 'REVISION_CONFLICT', currentRevision: 4 }),
      new ApiError('Validation failed.', { status: 400, code: 'HTTP_ERROR' }),
      new Error('Unexpected failure'),
    ];

    for (const err of nonFallbackErrors) {
      expect(getLocalCopilotFallback(committed, err)).toBeNull();
    }
    expect(getErrorMessage(nonFallbackErrors[0], 'Supervisor request failed')).toBe('Too many AI requests.');
    expect(committed).toEqual(snapshot);
    expect(getAcknowledgedMemory()).toEqual(snapshot);
  });

  it('guards local fallback against stale pre-reset sessionId or revision after 502 while preserving generic error', () => {
    const preResetMemory = makeMemory({
      sessionId: 'sess-pre-reset',
      revision: 3,
      weeklyPlan: [
        {
          id: 'wp-stale',
          day: 'Mon',
          focus: 'Pre-reset private project plan',
          module: 'Projects',
          minutes: 45,
          completed: false,
        },
      ],
    });
    const snapshot = structuredClone(preResetMemory);
    const serviceUnavailable502 = new ApiError('Service is temporarily unavailable. Please try again.', {
      status: 502,
      code: 'SERVICE_UNAVAILABLE',
    });

    // Matching sessionId and revision allows local non-AI fallback
    expect(
      getGuardedLocalCopilotFallback(
        preResetMemory,
        { sessionId: 'sess-pre-reset', revision: 3 },
        serviceUnavailable502
      )
    ).toContain('Pre-reset private project plan');

    // Same sessionId with newer revision (e.g. after reset or state update) rejects stale fallback
    expect(
      getGuardedLocalCopilotFallback(
        preResetMemory,
        { sessionId: 'sess-pre-reset', revision: 4 },
        serviceUnavailable502
      )
    ).toBeNull();

    // Changed sessionId rejects stale fallback even if revision happens to match
    expect(
      getGuardedLocalCopilotFallback(
        preResetMemory,
        { sessionId: 'sess-post-reset', revision: 3 },
        serviceUnavailable502
      )
    ).toBeNull();

    // Generic error message remains preserved and captured memory is never mutated
    expect(getErrorMessage(serviceUnavailable502, 'Supervisor request failed')).toBe(
      'Service is temporarily unavailable. Please try again.'
    );
    expect(preResetMemory).toEqual(snapshot);
  });

  it('provides deterministic saved-memory fallback on CONNECTION_ERROR with pending data, no pending data, and unchanged memory', () => {
    const connectionError = new ApiError('Unable to reach CareerOS server. Check your connection and try again.', {
      status: 0,
      code: 'CONNECTION_ERROR',
    });

    const withPendingWeekly = makeMemory({
      revision: 4,
      weeklyPlan: [
        {
          id: 'wp-done',
          day: 'Mon',
          focus: 'Completed Kickoff',
          module: 'Roadmap',
          minutes: 20,
          completed: true,
        },
        {
          id: 'wp-next',
          day: 'Thursday',
          focus: 'Implement API Retry Logic',
          module: 'Projects',
          minutes: 50,
          completed: false,
        },
      ],
    });
    const weeklySnapshot = structuredClone(withPendingWeekly);
    acceptAcknowledgedMemory(withPendingWeekly);

    const weeklyGuidance = getLocalCopilotFallback(withPendingWeekly, connectionError);
    expect(weeklyGuidance).toBe(
      'Local non-AI guidance (from saved memory): Next pending weekly item — Implement API Retry Logic (Thu, 50 min).'
    );
    expect(getErrorMessage(connectionError, 'Supervisor request failed')).toBe(
      'Unable to reach CareerOS server. Check your connection and try again.'
    );
    expect(withPendingWeekly).toEqual(weeklySnapshot);
    expect(getAcknowledgedMemory()).toEqual(weeklySnapshot);

    const withPendingTaskOnly = makeMemory({
      revision: 5,
      weeklyPlan: [
        {
          id: 'wp-done',
          day: 'Mon',
          focus: 'Completed Kickoff',
          module: 'Roadmap',
          minutes: 20,
          completed: true,
        },
      ],
      learningTasks: [
        {
          id: 'lt-done',
          title: 'Completed Basics',
          skill: 'TypeScript',
          estimatedMinutes: 15,
          resourceTitle: 'Docs',
          resourceUrl: 'https://example.com/docs',
          completed: true,
        },
        {
          id: 'lt-next',
          title: 'Review Distributed Caching',
          skill: 'System Design',
          estimatedMinutes: 35,
          resourceTitle: 'Guide',
          resourceUrl: 'https://example.com/guide',
          completed: false,
        },
      ],
    });
    const taskSnapshot = structuredClone(withPendingTaskOnly);
    acceptAcknowledgedMemory(withPendingTaskOnly);

    expect(getLocalCopilotFallback(withPendingTaskOnly, connectionError)).toBe(
      'Local non-AI guidance (from saved memory): Next incomplete learning task — Review Distributed Caching.'
    );
    expect(withPendingTaskOnly).toEqual(taskSnapshot);
    expect(getAcknowledgedMemory()).toEqual(taskSnapshot);

    const noPendingWork = makeMemory({
      revision: 6,
      weeklyPlan: [],
      learningTasks: [
        {
          id: 'lt-done',
          title: 'Completed Basics',
          skill: 'TypeScript',
          estimatedMinutes: 15,
          resourceTitle: 'Docs',
          resourceUrl: 'https://example.com/docs',
          completed: true,
        },
      ],
    });
    const emptySnapshot = structuredClone(noPendingWork);
    acceptAcknowledgedMemory(noPendingWork);

    expect(getLocalCopilotFallback(noPendingWork, connectionError)).toBe(
      'Local non-AI guidance (from saved memory): No saved pending work is available.'
    );
    expect(noPendingWork).toEqual(emptySnapshot);
    expect(getAcknowledgedMemory()).toEqual(emptySnapshot);
  });

  it('guards CONNECTION_ERROR fallback against stale sessionId/revision and retains null for non-connection errors', () => {
    const preResetMemory = makeMemory({
      sessionId: 'sess-conn-pre-reset',
      revision: 2,
      weeklyPlan: [
        {
          id: 'wp-conn-stale',
          day: 'Fri',
          focus: 'Pre-reset connection task',
          module: 'Projects',
          minutes: 40,
          completed: false,
        },
      ],
    });
    const snapshot = structuredClone(preResetMemory);
    acceptAcknowledgedMemory(preResetMemory);

    const connectionError = new ApiError('Unable to reach CareerOS server. Check your connection and try again.', {
      status: 0,
      code: 'CONNECTION_ERROR',
    });

    expect(
      getGuardedLocalCopilotFallback(
        preResetMemory,
        { sessionId: 'sess-conn-pre-reset', revision: 2 },
        connectionError
      )
    ).toBe(
      'Local non-AI guidance (from saved memory): Next pending weekly item — Pre-reset connection task (Fri, 40 min).'
    );

    expect(
      getGuardedLocalCopilotFallback(
        preResetMemory,
        { sessionId: 'sess-conn-pre-reset', revision: 3 },
        connectionError
      )
    ).toBeNull();

    expect(
      getGuardedLocalCopilotFallback(
        preResetMemory,
        { sessionId: 'sess-conn-post-reset', revision: 2 },
        connectionError
      )
    ).toBeNull();

    const nonConnectionErrors: unknown[] = [
      new ApiError('Too many AI requests.', { status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 15 }),
      new ApiError('Student memory was updated elsewhere.', { status: 409, code: 'REVISION_CONFLICT', currentRevision: 3 }),
      new ApiError('Validation failed.', { status: 400, code: 'HTTP_ERROR' }),
      new Error('Unexpected failure'),
      'raw string error',
    ];

    for (const err of nonConnectionErrors) {
      expect(getLocalCopilotFallback(preResetMemory, err)).toBeNull();
      expect(
        getGuardedLocalCopilotFallback(
          preResetMemory,
          { sessionId: 'sess-conn-pre-reset', revision: 2 },
          err
        )
      ).toBeNull();
    }

    expect(getErrorMessage(connectionError, 'Supervisor request failed')).toBe(
      'Unable to reach CareerOS server. Check your connection and try again.'
    );
    expect(preResetMemory).toEqual(snapshot);
    expect(getAcknowledgedMemory()).toEqual(snapshot);
  });

  it('suppresses unsafe non-http(s) href links in LearningPage, ProjectsPage, and OpportunitiesPage while rendering safe links', () => {
    const noop = () => {};
    const mem = makeMemory({
      learningTasks: [
        {
          id: 'lt-unsafe',
          title: 'Unsafe Task',
          skill: 'Security',
          estimatedMinutes: 15,
          resourceTitle: 'Bad Link',
          resourceUrl: 'javascript:alert(1)',
          completed: false,
        },
        {
          id: 'lt-safe',
          title: 'Safe Task',
          skill: 'TypeScript',
          estimatedMinutes: 20,
          resourceTitle: 'TS Docs',
          resourceUrl: 'https://www.typescriptlang.org/',
          completed: false,
        },
      ],
      projects: [
        {
          id: 'proj-unsafe',
          title: 'Unsafe Repo Project',
          difficulty: 'Beginner',
          techStack: ['TS'],
          objectives: ['Build'],
          milestones: [],
          estimatedHours: 4,
          status: 'Suggested',
          githubUrl: 'data:text/html,<script>alert(1)</script>',
        },
        {
          id: 'proj-safe',
          title: 'Safe Repo Project',
          difficulty: 'Beginner',
          techStack: ['TS'],
          objectives: ['Build'],
          milestones: [],
          estimatedHours: 4,
          status: 'Suggested',
          githubUrl: 'https://github.com/example/careeros',
        },
      ],
      opportunities: [
        {
          id: 'opp-unsafe',
          title: 'Unsafe Opp',
          category: 'Hackathon',
          organizer: 'Org',
          deadline: 'TBD',
          eligibility: 'All',
          relevanceReason: 'Test',
          sourceUrl: 'javascript:alert(document.cookie)',
          verifiedStatus: 'User-Submitted Analysis',
          bookmarked: true,
        },
        {
          id: 'opp-safe',
          title: 'Safe Opp',
          category: 'Hackathon',
          organizer: 'Org',
          deadline: 'TBD',
          eligibility: 'All',
          relevanceReason: 'Test',
          sourceUrl: 'https://example.com/hackathon',
          verifiedStatus: 'User-Submitted Analysis',
          bookmarked: true,
        },
      ],
    });

    const learningHtml = renderToStaticMarkup(<LearningPage memory={mem} onUpdate={noop} />);
    expect(learningHtml).not.toContain('javascript:');
    expect(learningHtml).toContain('href="https://www.typescriptlang.org/"');
    expect(learningHtml).toContain('rel="noopener noreferrer"');

    const projectsHtml = renderToStaticMarkup(<ProjectsPage memory={mem} onUpdate={noop} />);
    expect(projectsHtml).not.toContain('href="data:');
    expect(projectsHtml).toContain('href="https://github.com/example/careeros"');

    const oppsHtml = renderToStaticMarkup(<OpportunitiesPage memory={mem} onUpdate={noop} />);
    expect(oppsHtml).not.toContain('javascript:');
    expect(oppsHtml).toContain('href="https://example.com/hackathon"');
  });
});
