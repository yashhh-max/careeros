import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory } from '../src/shared/types';
import {
  generateValidatedJSON,
  runWithAiDiagnostics,
  type GeminiFailureLog,
  type GeminiSchemaRecoveredLog,
} from '../server/services/gemini';
import {
  DiscoverResponseSchema,
  JobAnalyzeResponseSchema,
  LearningQuizResponseSchema,
  OpportunityAnalyzeResponseSchema,
  ResumeReviewResponseSchema,
  sanitizeSchemaIssues,
} from '../server/services/aiContracts';
import {
  generateCareerRecommendations,
  generateRoadmapAndPlan,
  runSupervisor,
} from '../server/services/supervisor';
import { getMemory, saveMemory } from '../server/services/memoryStore';

const mockGenerateContent = vi.fn();

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(function () {
    return {
      models: {
        generateContent: mockGenerateContent,
      },
    };
  }),
}));

const TEMP_ROOT = path.join(os.tmpdir(), `careeros-aischema-${process.pid}-${Date.now()}`);
const origDataDir = process.env.CAREEROS_DATA_DIR;

describe('CareerOS AI Schema Reliability & Bounded Recovery', () => {
  const origKey = process.env.GOOGLE_API_KEY;

  beforeAll(() => {
    process.env.CAREEROS_DATA_DIR = path.join(TEMP_ROOT, 'sessions');
  });

  afterAll(() => {
    if (origDataDir === undefined) delete process.env.CAREEROS_DATA_DIR;
    else process.env.CAREEROS_DATA_DIR = origDataDir;
    fs.rmSync(TEMP_ROOT, { recursive: true, force: true });
  });

  beforeEach(() => {
    process.env.GOOGLE_API_KEY = 'secret-test-api-key-value';
    mockGenerateContent.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (origKey === undefined) {
      delete process.env.GOOGLE_API_KEY;
    } else {
      process.env.GOOGLE_API_KEY = origKey;
    }
  });

  it('succeeds on first-pass valid response with exactly one provider invocation and no schema logs', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    mockGenerateContent.mockResolvedValueOnce({
      text: JSON.stringify({
        questions: [
          { question: 'Q1', options: ['A', 'B'], answerIndex: 0, explanation: 'Because A' },
          { question: 'Q2', options: ['C', 'D'], answerIndex: 1, explanation: 'Because D' },
          { question: 'Q3', options: ['E', 'F'], answerIndex: 0, explanation: 'Because E' },
        ],
      }),
    });

    const result = await runWithAiDiagnostics('/api/learning/quiz', () =>
      generateValidatedJSON('sys', 'prompt', LearningQuizResponseSchema)
    );

    expect(result.questions).toHaveLength(3);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('enforces string and array minimums and recovers on corrective generation', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // Attempt 1: empty string title & empty prepSteps array (violates min(1))
    mockGenerateContent
      .mockResolvedValueOnce({
        text: JSON.stringify({
          matchingSkills: ['TypeScript'],
          missingSkills: ['Docker'],
          prepSteps: [],
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          matchingSkills: ['TypeScript'],
          missingSkills: ['Docker'],
          prepSteps: ['Build a containerized Node.js service'],
        }),
      });

    const result = await runWithAiDiagnostics('/api/jobs/analyze', () =>
      generateValidatedJSON('sys', 'prompt', JobAnalyzeResponseSchema)
    );

    expect(result.prepSteps).toEqual(['Build a containerized Node.js service']);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);

    const recovered = JSON.parse(warnSpy.mock.calls[0][0] as string) as GeminiSchemaRecoveredLog;
    expect(recovered.event).toBe('gemini_schema_recovered');
    expect(recovered.endpoint).toBe('/api/jobs/analyze');
    expect(recovered.attemptCount).toBe(2);
    expect(recovered.fields).toEqual(['prepSteps']);
    expect(recovered.issueCodes).toEqual(['too_small']);

    // Also test string min(1) violation on OpportunityAnalyzeResponseSchema
    warnSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent
      .mockResolvedValueOnce({
        text: JSON.stringify({
          title: '',
          category: 'Hackathon',
          organizer: 'Org',
          deadline: 'Check source',
          eligibility: 'Students',
          relevanceReason: 'Good fit',
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          title: 'Global AI Hackathon',
          category: 'Hackathon',
          organizer: 'Org',
          deadline: 'Check source',
          eligibility: 'Students',
          relevanceReason: 'Good fit',
        }),
      });

    const opp = await runWithAiDiagnostics('/api/opportunities/analyze', () =>
      generateValidatedJSON('sys', 'prompt', OpportunityAnalyzeResponseSchema)
    );
    expect(opp.title).toBe('Global AI Hackathon');
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    const oppRecovered = JSON.parse(warnSpy.mock.calls[0][0] as string) as GeminiSchemaRecoveredLog;
    expect(oppRecovered.fields).toEqual(['title']);
    expect(oppRecovered.issueCodes).toEqual(['too_small']);
  });

  it('fails safely after repeated invalid schema responses with max two provider calls', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const invalidPayload = {
      text: JSON.stringify({
        summary: '',
        strengths: ['TS'],
        improvements: ['Testing'],
        improvedBullets: ['Built API'],
      }),
    };

    mockGenerateContent.mockResolvedValueOnce(invalidPayload).mockResolvedValueOnce(invalidPayload);

    await expect(
      runWithAiDiagnostics('/api/profile/ai', () =>
        generateValidatedJSON('sys', 'prompt', ResumeReviewResponseSchema)
      )
    ).rejects.toThrow('AI returned an invalid response structure. Please try again.');

    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const log = JSON.parse(errorSpy.mock.calls[0][0] as string) as GeminiFailureLog;
    expect(log.category).toBe('schema_validation');
    expect(log.attemptCount).toBe(2);
    expect(log.fields).toEqual(['summary']);
    expect(log.issueCodes).toEqual(['too_small']);
  });

  it('never exceeds two total provider calls across transient retry + schema recovery, and never retries permanent errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Transient 503 on call 1, invalid schema on call 2 -> stops at 2 total calls (no 3rd corrective call)
    mockGenerateContent
      .mockRejectedValueOnce(Object.assign(new Error('Service unavailable'), { status: 503 }))
      .mockResolvedValueOnce({ text: JSON.stringify({ recommendations: [] }) });

    await expect(
      runWithAiDiagnostics('/api/discover', () =>
        generateValidatedJSON('sys', 'prompt', DiscoverResponseSchema)
      )
    ).rejects.toThrow('AI returned an invalid response structure. Please try again.');
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);

    // 2. Invalid schema on call 1, transient 503 on call 2 -> stops at 2 total calls (no 3rd transient retry)
    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent
      .mockResolvedValueOnce({ text: JSON.stringify({ recommendations: [] }) })
      .mockRejectedValueOnce(Object.assign(new Error('Service unavailable'), { status: 503 }));

    await expect(
      runWithAiDiagnostics('/api/discover', () =>
        generateValidatedJSON('sys', 'prompt', DiscoverResponseSchema)
      )
    ).rejects.toThrow('AI generation failed: upstream service unavailable.');
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);

    // 3. Permanent 400 on call 1 -> 1 call only, never retried
    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent.mockRejectedValueOnce(
      Object.assign(new Error('Bad request'), { status: 400 })
    );

    await expect(
      runWithAiDiagnostics('/api/discover', () =>
        generateValidatedJSON('sys', 'prompt', DiscoverResponseSchema)
      )
    ).rejects.toThrow('AI generation failed: request rejected by provider.');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('enforces a single overall 25s deadline across attempts without multiplying, and respects cancellation', async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Attempt 1 takes 15s and fails schema; Attempt 2 hangs -> must time out at 25s total (10s remaining), not 40s
    mockGenerateContent
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ text: JSON.stringify({ recommendations: [] }) }), 15000);
          })
      )
      .mockImplementationOnce(() => new Promise(() => {}));

    const promise = runWithAiDiagnostics('/api/discover', () =>
      generateValidatedJSON('sys', 'prompt', DiscoverResponseSchema, 25000)
    );
    const rejection = expect(promise).rejects.toThrow('AI generation failed: request timed out.');

    await vi.advanceTimersByTimeAsync(15000);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10000);
    await rejection;

    const log = JSON.parse(errorSpy.mock.calls[0][0] as string) as GeminiFailureLog;
    expect(log.category).toBe('timeout');
    expect(log.timeout).toBe(true);
    expect(log.attemptCount).toBe(2);

    // Attempt 1 consumes entire 25s deadline -> Attempt 2 must NOT be invoked
    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent.mockImplementationOnce(() => new Promise(() => {}));

    const fullTimeoutPromise = runWithAiDiagnostics('/api/discover', () =>
      generateValidatedJSON('sys', 'prompt', DiscoverResponseSchema, 25000)
    );
    const fullTimeoutAssertion = expect(fullTimeoutPromise).rejects.toThrow(
      'AI generation failed: request timed out.'
    );
    await vi.advanceTimersByTimeAsync(25000);
    await fullTimeoutAssertion;
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);

    // Cancellation aborts immediately without corrective retry
    mockGenerateContent.mockReset();
    const ac = new AbortController();
    mockGenerateContent.mockImplementationOnce(
      ({ config }: { config?: { abortSignal?: AbortSignal } }) =>
        new Promise((_resolve, reject) => {
          config?.abortSignal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        })
    );
    const cancelPromise = runWithAiDiagnostics('/api/discover', () =>
      generateValidatedJSON('sys', 'prompt', DiscoverResponseSchema, 25000, ac.signal)
    );
    ac.abort();
    await expect(cancelPromise).rejects.toThrow('AI generation failed: request cancelled.');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('does not mutate persisted student memory before validation succeeds and preserves completed work on recovery', async () => {
    const sid = `schema-mem-${Date.now()}`;
    const initial = saveMemory({
      ...createEmptyMemory(sid),
      roadmap: [
        {
          id: 'm-done',
          title: 'Completed Foundation',
          horizon: 'Short-Term',
          description: 'Done',
          prerequisites: [],
          skillsGained: ['JS'],
          completed: true,
        },
      ],
      learningTasks: [
        {
          id: 't-done',
          title: 'Completed Task',
          skill: 'JS',
          estimatedMinutes: 25,
          resourceTitle: 'MDN',
          resourceUrl: 'https://developer.mozilla.org',
          completed: true,
        },
      ],
    });
    const revBefore = initial.revision;

    // Repeated invalid schema on generateCareerRecommendations -> no memory mutation
    mockGenerateContent.mockResolvedValue({ text: JSON.stringify({ recommendations: [] }) });
    await expect(generateCareerRecommendations(initial)).rejects.toThrow(
      'AI returned an invalid career recommendations structure.'
    );
    const afterFail = getMemory(sid);
    expect(afterFail.revision).toBe(revBefore);
    expect(afterFail.recommendations).toEqual([]);

    // Corrective recovery on generateRoadmapAndPlan -> preserves completed items
    mockGenerateContent.mockReset();
    mockGenerateContent
      .mockResolvedValueOnce({
        text: JSON.stringify({
          roadmap: [],
          targetSkills: ['TypeScript'],
          learningTasks: [],
          projects: [],
          weeklyPlan: [],
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          roadmap: [
            {
              id: 'm-new',
              title: 'Build APIs',
              horizon: 'Medium-Term',
              description: 'New milestone',
              prerequisites: [],
              skillsGained: ['Node.js'],
              completed: false,
            },
          ],
          targetSkills: ['TypeScript', 'Node.js'],
          learningTasks: [
            {
              id: 't-new',
              title: 'Learn Express',
              skill: 'Node.js',
              estimatedMinutes: 30,
              resourceTitle: 'Express Docs',
              resourceUrl: 'https://expressjs.com',
              completed: false,
            },
          ],
          projects: [
            {
              id: 'p-new',
              title: 'REST Service',
              difficulty: 'Intermediate',
              techStack: ['Node.js'],
              objectives: ['Build REST API'],
              milestones: [],
              estimatedHours: 8,
              status: 'Suggested',
            },
          ],
          weeklyPlan: [
            { id: 'w-new', day: 'Mon', focus: 'Express', minutes: 30, module: 'Learning', completed: false },
          ],
        }),
      });

    const plan = await generateRoadmapAndPlan(afterFail);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(plan.roadmap.map((m) => m.id)).toEqual(['m-done', 'm-new']);
    expect(plan.roadmap[0].completed).toBe(true);
    expect(plan.learningTasks.map((t) => t.id)).toEqual(['t-done', 't-new']);
    expect(plan.learningTasks[0].completed).toBe(true);
  });

  it('keeps corrective feedback and diagnostics strictly privacy-safe with allowlisted fields only', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    // Verify unallowlisted paths are mapped to 'unknown_field' and raw messages/values are stripped
    const sanitized = sanitizeSchemaIssues([
      {
        code: 'too_small',
        path: ['secretUnallowlistedField', 0],
        minimum: 1,
      },
      {
        code: 'invalid_type',
        path: ['recommendations', 2, 'title'],
        expected: 'string',
      },
    ]);
    expect(sanitized).toEqual([
      { field: 'unknown_field', code: 'too_small', min: 1 },
      { field: 'recommendations[].title', code: 'invalid_type', expected: 'string' },
    ]);

    // End-to-end corrective feedback privacy check on SupervisorResponseSchema
    const secretStudentName = 'Aarav_Secret_Student_PII';
    const secretModelOutputValue = 'RAW_MODEL_OUTPUT_SECRET_VALUE_999';
    mockGenerateContent
      .mockResolvedValueOnce({
        text: JSON.stringify({
          reply: '',
          routedRole: secretModelOutputValue,
          nextBestAction: 12345,
          extraUnallowlistedKey: 'LEAKY_VALUE',
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Here is your plan.',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Start Monday task',
          proposedChanges: null,
        }),
      });

    const mem = createEmptyMemory('privacy-sup');
    mem.profile.name = secretStudentName;
    const res = await runWithAiDiagnostics('/api/supervisor', () =>
      runSupervisor(mem, 'Help me plan my week')
    );

    expect(res.reply).toBe('Here is your plan.');
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);

    // Inspect corrective prompt sent on Attempt 2
    const secondCallContents = (mockGenerateContent.mock.calls[1][0] as { contents: string }).contents;
    expect(secondCallContents).toContain('[SCHEMA CORRECTION REQUIRED]');
    expect(secondCallContents).toContain('field: reply, code: too_small, min: 1');
    expect(secondCallContents).toContain('field: nextBestAction, code: invalid_type, expected: string');
    expect(secondCallContents).not.toContain(secretModelOutputValue);
    expect(secondCallContents).not.toContain('LEAKY_VALUE');
    expect(secondCallContents).not.toContain('extraUnallowlistedKey');
    expect(secondCallContents).not.toContain(secretStudentName);
    expect(secondCallContents).not.toContain('secret-test-api-key-value');

    // Inspect diagnostic log emitted on recovery
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const rawWarn = warnSpy.mock.calls[0][0] as string;
    expect(rawWarn).not.toContain(secretModelOutputValue);
    expect(rawWarn).not.toContain('LEAKY_VALUE');
    expect(rawWarn).not.toContain(secretStudentName);
    expect(rawWarn).not.toContain('secret-test-api-key-value');
  });
});
