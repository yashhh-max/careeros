import { describe, expect, it } from 'vitest';
import { createEmptyMemory } from '../src/shared/types';
import { GeneratedWeeklyPlanItemSchema, SavedWeeklyPlanItemSchema } from '../server/services/adaptivePlan';
import {
  applyMemoryPatch,
  hasUniqueIds,
  JobApplicationSchema,
  LearningTaskSchema,
  MemoryPatchSchema,
  mergePreservingCompleted,
  OpportunityItemSchema,
  ProjectItemSchema,
} from '../server/services/memoryPatch';

describe('memoryPatch pure validation, merging & weekly constraints', () => {
  it('shares weekly item constraints with explicit completed:false (generated) vs boolean (saved) and preserves valid weekday strings', () => {
    expect(
      GeneratedWeeklyPlanItemSchema.safeParse({
        id: 'w-gen',
        day: 'Monday',
        focus: 'Study',
        minutes: 30,
        module: 'Learning',
        completed: true,
      }).success
    ).toBe(false);

    const saved = SavedWeeklyPlanItemSchema.safeParse({
      id: 'w-saved',
      day: '  Monday  ',
      focus: '  Study  ',
      minutes: 30,
      module: 'Learning',
      completed: true,
    });
    expect(saved.success).toBe(true);
    if (saved.success) {
      expect(saved.data.day).toBe('Monday');
      expect(saved.data.focus).toBe('Study');
      expect(saved.data.completed).toBe(true);
    }

    expect(
      SavedWeeklyPlanItemSchema.safeParse({
        id: 'w-bad-day',
        day: 'Funday',
        focus: 'Study',
        minutes: 30,
        module: 'Learning',
        completed: false,
      }).success
    ).toBe(false);
  });

  it('rejects unknown fields, invalid minutes, and missing expectedRevision in MemoryPatchSchema', () => {
    expect(MemoryPatchSchema.safeParse({ expectedRevision: 0, extraField: true }).success).toBe(false);
    expect(
      MemoryPatchSchema.safeParse({
        expectedRevision: 0,
        weeklyPlan: [{ id: 'w1', day: 'Mon', focus: 'X', minutes: 0, module: 'Learning', completed: false }],
      }).success
    ).toBe(false);
    expect(
      MemoryPatchSchema.safeParse({
        expectedRevision: 0,
        weeklyPlan: [{ id: 'w1', day: 'Mon', focus: 'X', minutes: 15.5, module: 'Learning', completed: false }],
      }).success
    ).toBe(false);
  });

  it('returns 409 REVISION_CONFLICT when expectedRevision does not match current revision', () => {
    const current = createEmptyMemory('patch-rev');
    current.revision = 3;
    const patch = MemoryPatchSchema.parse({ expectedRevision: 2, resumeDraft: 'Updated' });
    const result = applyMemoryPatch(current, patch);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(409);
      expect(result.body).toEqual({
        error: 'REVISION_CONFLICT',
        message: 'Student memory was updated elsewhere. Refresh and retry.',
        currentRevision: 3,
      });
    }
  });

  it('rejects duplicate ids across roadmap, learningTasks, projects, and weeklyPlan', () => {
    const current = createEmptyMemory('patch-dup');

    expect(hasUniqueIds([{ id: 'a' }, { id: 'b' }])).toBe(true);
    expect(hasUniqueIds([{ id: 'a' }, { id: 'a' }])).toBe(false);

    const dupRoadmap = applyMemoryPatch(
      current,
      MemoryPatchSchema.parse({
        expectedRevision: 0,
        roadmap: [
          { id: 'r1', title: 'A', horizon: 'Short-Term', description: '', prerequisites: [], skillsGained: [], completed: false },
          { id: 'r1', title: 'B', horizon: 'Short-Term', description: '', prerequisites: [], skillsGained: [], completed: false },
        ],
      })
    );
    expect(dupRoadmap).toEqual({
      ok: false,
      status: 400,
      body: { error: 'Duplicate roadmap item ids are not allowed.' },
    });

    const dupTasks = applyMemoryPatch(
      current,
      MemoryPatchSchema.parse({
        expectedRevision: 0,
        learningTasks: [
          { id: 't1', title: 'A', skill: 'JS', estimatedMinutes: 10, resourceTitle: 'MDN', resourceUrl: 'https://mdn.dev', completed: false },
          { id: 't1', title: 'B', skill: 'TS', estimatedMinutes: 10, resourceTitle: 'TS', resourceUrl: 'https://typescriptlang.org', completed: false },
        ],
      })
    );
    expect(dupTasks).toEqual({
      ok: false,
      status: 400,
      body: { error: 'Duplicate learning task ids are not allowed.' },
    });

    const dupProjects = applyMemoryPatch(
      current,
      MemoryPatchSchema.parse({
        expectedRevision: 0,
        projects: [
          { id: 'p1', title: 'A', difficulty: 'Beginner', techStack: [], objectives: [], milestones: [], estimatedHours: 1, status: 'Suggested' },
          { id: 'p1', title: 'B', difficulty: 'Beginner', techStack: [], objectives: [], milestones: [], estimatedHours: 1, status: 'Suggested' },
        ],
      })
    );
    expect(dupProjects).toEqual({
      ok: false,
      status: 400,
      body: { error: 'Duplicate project ids are not allowed.' },
    });

    const dupWeekly = applyMemoryPatch(
      current,
      MemoryPatchSchema.parse({
        expectedRevision: 0,
        weeklyPlan: [
          { id: 'w1', day: 'Mon', focus: 'A', minutes: 15, module: 'Learning', completed: false },
          { id: 'w1', day: 'Tue', focus: 'B', minutes: 15, module: 'Learning', completed: false },
        ],
      })
    );
    expect(dupWeekly).toEqual({
      ok: false,
      status: 400,
      body: { error: 'Duplicate weeklyPlan ids are not allowed.' },
    });
  });

  it('preserves omitted completed items across all tracked collections and allows explicit uncompletion', () => {
    const current = createEmptyMemory('patch-preserve');
    current.roadmap = [
      { id: 'rm-done', title: 'Done M', horizon: 'Short-Term', description: '', prerequisites: [], skillsGained: [], completed: true },
      { id: 'rm-old', title: 'Old M', horizon: 'Short-Term', description: '', prerequisites: [], skillsGained: [], completed: false },
    ];
    current.learningTasks = [
      { id: 'lt-done', title: 'Done T', skill: 'JS', estimatedMinutes: 20, resourceTitle: 'MDN', resourceUrl: 'https://mdn.dev', completed: true },
    ];
    current.projects = [
      { id: 'pr-done', title: 'Done P', difficulty: 'Beginner', techStack: [], objectives: [], milestones: [], estimatedHours: 2, status: 'Completed' },
    ];
    current.weeklyPlan = [
      { id: 'wp-done', day: 'Mon', focus: 'Done W', minutes: 60, module: 'Learning', completed: true },
    ];

    const merged = mergePreservingCompleted(
      current.roadmap,
      [{ id: 'rm-new', title: 'New M', horizon: 'Medium-Term', description: '', prerequisites: [], skillsGained: [], completed: false }],
      (m) => m.completed
    );
    expect(merged.map((m) => m.id)).toEqual(['rm-done', 'rm-new']);

    const patch = MemoryPatchSchema.parse({
      expectedRevision: 0,
      profile: { dailyMinutes: 30 },
      roadmap: [{ id: 'rm-new', title: 'New M', horizon: 'Medium-Term', description: '', prerequisites: [], skillsGained: [], completed: false }],
      learningTasks: [{ id: 'lt-new', title: 'New T', skill: 'TS', estimatedMinutes: 15, resourceTitle: 'TS', resourceUrl: 'https://typescriptlang.org', completed: false }],
      projects: [{ id: 'pr-new', title: 'New P', difficulty: 'Beginner', techStack: [], objectives: [], milestones: [], estimatedHours: 3, status: 'In Progress' }],
      weeklyPlan: [{ id: 'wp-new', day: 'Monday', focus: 'New W', minutes: 30, module: 'Projects', completed: false }],
    });

    // Completed wp-done (60m) + pending wp-new (30m) succeeds under dailyMinutes=30 because completed work does not consume pending budget
    const applied = applyMemoryPatch(current, patch);
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.updated.roadmap.map((m) => m.id)).toEqual(['rm-done', 'rm-new']);
      expect(applied.updated.learningTasks.map((t) => t.id)).toEqual(['lt-done', 'lt-new']);
      expect(applied.updated.projects.map((p) => p.id)).toEqual(['pr-done', 'pr-new']);
      expect(applied.updated.weeklyPlan.map((w) => w.id)).toEqual(['wp-done', 'wp-new']);
      expect(applied.updated.weeklyPlan[1].day).toBe('Monday');

      // Explicit toggle of completed -> false is honored when included
      const uncomplete = applyMemoryPatch(
        applied.updated,
        MemoryPatchSchema.parse({
          expectedRevision: applied.updated.revision,
          roadmap: applied.updated.roadmap.map((m) => (m.id === 'rm-done' ? { ...m, completed: false } : m)),
        })
      );
      expect(uncomplete.ok).toBe(true);
      if (uncomplete.ok) {
        expect(uncomplete.updated.roadmap.find((m) => m.id === 'rm-done')?.completed).toBe(false);
      }
    }
  });

  it('enforces dailyMinutes budget bounds for pending weekly items and profile budget reductions', () => {
    const current = createEmptyMemory('patch-budget');
    current.profile.dailyMinutes = 60;
    current.weeklyPlan = [
      { id: 'wp-pend', day: 'Tue', focus: 'Pending', minutes: 45, module: 'Projects', completed: false },
    ];

    const lowerBudget = applyMemoryPatch(
      current,
      MemoryPatchSchema.parse({
        expectedRevision: 0,
        profile: { dailyMinutes: 30 },
      })
    );
    expect(lowerBudget.ok).toBe(false);
    if (!lowerBudget.ok) {
      expect(lowerBudget.status).toBe(400);
      expect(String(lowerBudget.body.error)).toContain('exceeds daily budget');
    }

    const overDayAggregate = applyMemoryPatch(
      current,
      MemoryPatchSchema.parse({
        expectedRevision: 0,
        weeklyPlan: [
          { id: 'w1', day: 'Mon', focus: 'A', minutes: 35, module: 'Learning', completed: false },
          { id: 'w2', day: 'Monday', focus: 'B', minutes: 30, module: 'Projects', completed: false },
        ],
      })
    );
    expect(overDayAggregate.ok).toBe(false);
    if (!overDayAggregate.ok) {
      expect(overDayAggregate.status).toBe(400);
      expect(String(overDayAggregate.body.error)).toContain('exceeds daily budget');
    }
  });

  it('allows valid http/https URLs (including mixed-case and surrounding whitespace) across all URL fields', () => {
    const validUrls = [
      'https://example.com/path?query=1#hash',
      'http://localhost:3000/callback',
      '  HTTPS://Example.COM/MixedCase  ',
      'HtTp://docs.example.org/guide',
    ];

    for (const rawUrl of validUrls) {
      const parsed = MemoryPatchSchema.safeParse({
        expectedRevision: 0,
        learningTasks: [
          {
            id: 't1',
            title: 'Task',
            skill: 'TS',
            estimatedMinutes: 20,
            resourceTitle: 'Docs',
            resourceUrl: rawUrl,
            completed: false,
          },
        ],
        projects: [
          {
            id: 'p1',
            title: 'Proj',
            difficulty: 'Beginner',
            techStack: ['TS'],
            objectives: ['Build'],
            milestones: [],
            estimatedHours: 5,
            status: 'Suggested',
            githubUrl: rawUrl,
          },
        ],
        opportunities: [
          {
            id: 'o1',
            title: 'Hackathon',
            category: 'Hackathon',
            organizer: 'Org',
            deadline: '2026-12-31',
            eligibility: 'Students',
            relevanceReason: 'Match',
            sourceUrl: rawUrl,
            verifiedStatus: 'User-Submitted Analysis',
            bookmarked: true,
          },
        ],
        applications: [
          {
            id: 'a1',
            role: 'Intern',
            company: 'Acme',
            url: rawUrl,
            matchingSkills: ['TS'],
            missingSkills: [],
            prepSteps: ['Apply'],
            status: 'Saved',
            updatedAt: '2026-12-01T00:00:00Z',
          },
        ],
      });

      expect(parsed.success).toBe(true);
      if (parsed.success) {
        const expected = rawUrl.trim();
        expect(parsed.data.learningTasks?.[0].resourceUrl).toBe(expected);
        expect(parsed.data.projects?.[0].githubUrl).toBe(expected);
        expect(parsed.data.opportunities?.[0].sourceUrl).toBe(expected);
        expect(parsed.data.applications?.[0].url).toBe(expected);
      }
    }
  });

  it('preserves legacy empty-string compatibility and undefined optional URL fields', () => {
    const emptyPatch = MemoryPatchSchema.safeParse({
      expectedRevision: 0,
      learningTasks: [
        {
          id: 't-empty',
          title: 'Task',
          skill: 'JS',
          estimatedMinutes: 15,
          resourceTitle: 'None',
          resourceUrl: '',
          completed: false,
        },
      ],
      projects: [
        {
          id: 'p-empty',
          title: 'Proj',
          difficulty: 'Beginner',
          techStack: [],
          objectives: [],
          milestones: [],
          estimatedHours: 2,
          status: 'Suggested',
          githubUrl: '',
        },
      ],
      opportunities: [
        {
          id: 'o-empty',
          title: 'Opp',
          category: 'Workshop',
          organizer: 'Org',
          deadline: 'TBD',
          eligibility: 'All',
          relevanceReason: 'Relevant',
          sourceUrl: '',
          verifiedStatus: 'User-Submitted Analysis',
          bookmarked: false,
        },
      ],
      applications: [
        {
          id: 'a-empty',
          role: 'Engineer',
          company: 'Acme',
          url: '',
          matchingSkills: [],
          missingSkills: [],
          prepSteps: [],
          status: 'Saved',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      ],
    });
    expect(emptyPatch.success).toBe(true);
    if (emptyPatch.success) {
      expect(emptyPatch.data.learningTasks?.[0].resourceUrl).toBe('');
      expect(emptyPatch.data.projects?.[0].githubUrl).toBe('');
      expect(emptyPatch.data.opportunities?.[0].sourceUrl).toBe('');
      expect(emptyPatch.data.applications?.[0].url).toBe('');
    }

    const projectUndefined = ProjectItemSchema.safeParse({
      id: 'p-undef',
      title: 'Proj',
      difficulty: 'Beginner',
      techStack: [],
      objectives: [],
      milestones: [],
      estimatedHours: 2,
      status: 'Suggested',
      githubUrl: undefined,
    });
    expect(projectUndefined.success).toBe(true);
    if (projectUndefined.success) {
      expect(projectUndefined.data.githubUrl).toBeUndefined();
    }

    const appOmitted = JobApplicationSchema.safeParse({
      id: 'a-omit',
      role: 'Engineer',
      company: 'Acme',
      matchingSkills: [],
      missingSkills: [],
      prepSteps: [],
      status: 'Saved',
      updatedAt: '2026-12-01T00:00:00Z',
    });
    expect(appOmitted.success).toBe(true);
    if (appOmitted.success) {
      expect(appOmitted.data.url).toBeUndefined();
    }

    expect(
      LearningTaskSchema.safeParse({
        id: 't-undef',
        title: 'Task',
        skill: 'JS',
        estimatedMinutes: 15,
        resourceTitle: 'Docs',
        resourceUrl: undefined,
        completed: false,
      }).success
    ).toBe(false);

    expect(
      OpportunityItemSchema.safeParse({
        id: 'o-undef',
        title: 'Opp',
        category: 'Workshop',
        organizer: 'Org',
        deadline: 'TBD',
        eligibility: 'All',
        relevanceReason: 'Relevant',
        sourceUrl: undefined,
        verifiedStatus: 'User-Submitted Analysis',
        bookmarked: false,
      }).success
    ).toBe(false);
  });

  it('rejects javascript:, data:, other unsafe protocols, obfuscated variants, and malformed nonempty URLs across all 4 fields', () => {
    const unsafeOrMalformedUrls = [
      'javascript:alert(1)',
      'JaVaScRiPt:alert(document.cookie)',
      '  javascript:alert(1)  ',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      '\u0000javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'DaTa:text/plain;base64,SGVsbG8=',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'not a valid url',
      '/relative/path',
      '//evil.example.com/path',
      'https://',
      `https://example.com/${'a'.repeat(1000)}`,
    ];

    for (const badUrl of unsafeOrMalformedUrls) {
      expect(
        LearningTaskSchema.safeParse({
          id: 't-bad',
          title: 'Task',
          skill: 'JS',
          estimatedMinutes: 15,
          resourceTitle: 'Bad',
          resourceUrl: badUrl,
          completed: false,
        }).success
      ).toBe(false);

      expect(
        ProjectItemSchema.safeParse({
          id: 'p-bad',
          title: 'Proj',
          difficulty: 'Beginner',
          techStack: [],
          objectives: [],
          milestones: [],
          estimatedHours: 2,
          status: 'Suggested',
          githubUrl: badUrl,
        }).success
      ).toBe(false);

      expect(
        OpportunityItemSchema.safeParse({
          id: 'o-bad',
          title: 'Opp',
          category: 'Hackathon',
          organizer: 'Org',
          deadline: 'TBD',
          eligibility: 'All',
          relevanceReason: 'Match',
          sourceUrl: badUrl,
          verifiedStatus: 'User-Submitted Analysis',
          bookmarked: false,
        }).success
      ).toBe(false);

      expect(
        JobApplicationSchema.safeParse({
          id: 'a-bad',
          role: 'Intern',
          company: 'Acme',
          url: badUrl,
          matchingSkills: [],
          missingSkills: [],
          prepSteps: [],
          status: 'Saved',
          updatedAt: '2026-12-01T00:00:00Z',
        }).success
      ).toBe(false);

      expect(
        MemoryPatchSchema.safeParse({
          expectedRevision: 0,
          opportunities: [
            {
              id: 'o-bad-patch',
              title: 'Opp',
              category: 'Hackathon',
              organizer: 'Org',
              deadline: 'TBD',
              eligibility: 'All',
              relevanceReason: 'Match',
              sourceUrl: badUrl,
              verifiedStatus: 'User-Submitted Analysis',
              bookmarked: false,
            },
          ],
        }).success
      ).toBe(false);
    }
  });
});
