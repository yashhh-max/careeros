import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory, StudentMemory } from '../src/shared/types';
import { RoadmapPage, toggleRoadmapMilestone } from '../src/pages/RoadmapPage';
import { ProjectsPage } from '../src/pages/ProjectsPage';

const mockSaveMemory = vi.fn();

vi.mock('../src/lib/api', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
  return {
    ...actual,
    saveMemory: (...args: unknown[]) => mockSaveMemory(...args),
  };
});

function buildSampleMemory(): StudentMemory {
  const mem = createEmptyMemory('guest-roadmap-test');
  mem.revision = 3;
  mem.profile.selectedCareer = 'AI Engineer';
  mem.roadmap = [
    {
      id: 'rm-1',
      title: 'Learn TypeScript',
      horizon: 'Short-Term',
      description: 'Master strict types and interfaces',
      prerequisites: [],
      skillsGained: ['TypeScript'],
      completed: false,
    },
    {
      id: 'rm-2',
      title: 'Build API Service',
      horizon: 'Medium-Term',
      description: 'Create REST endpoints with validation',
      prerequisites: ['rm-1'],
      skillsGained: ['Express', 'Zod'],
      completed: true,
    },
  ];
  return mem;
}

describe('RoadmapPage keyboard & semantic accessibility', () => {
  beforeEach(() => {
    mockSaveMemory.mockReset();
  });

  it('renders milestones as native focus-visible buttons deriving accessible name from visible content with completion state', () => {
    const memory = buildSampleMemory();
    const html = renderToStaticMarkup(<RoadmapPage memory={memory} onUpdate={() => {}} />);

    expect(html).not.toMatch(/<div[^>]*cursor-pointer/);

    const buttons = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(2);

    const incompleteButton = buttons.find((b) => b.includes('Learn TypeScript'));
    expect(incompleteButton).toBeDefined();
    expect(incompleteButton).toContain('type="button"');
    expect(incompleteButton).not.toContain('aria-label=');
    expect(incompleteButton).toContain('aria-pressed="false"');
    expect(incompleteButton).toContain('Learn TypeScript');
    expect(incompleteButton).toContain('Master strict types and interfaces');
    expect(incompleteButton).toContain('TypeScript');
    expect(incompleteButton).toContain('focus-visible:ring-2');
    expect(incompleteButton).toContain('focus-visible:outline-none');

    const completedButton = buttons.find((b) => b.includes('Build API Service'));
    expect(completedButton).toBeDefined();
    expect(completedButton).toContain('type="button"');
    expect(completedButton).not.toContain('aria-label=');
    expect(completedButton).toContain('aria-pressed="true"');
    expect(completedButton).toContain('Build API Service');
    expect(completedButton).toContain('Create REST endpoints with validation');
    expect(completedButton).toContain('Express');
    expect(completedButton).toContain('Zod');
    expect(completedButton).toContain('focus-visible:ring-2');
  });

  it('toggles milestone completion state and updates rendered aria-pressed while preserving visible accessible name', async () => {
    const memory = buildSampleMemory();
    const expectedNextRoadmap = memory.roadmap.map((m) =>
      m.id === 'rm-1' ? { ...m, completed: true } : m
    );
    const savedMemory: StudentMemory = {
      ...memory,
      revision: memory.revision + 1,
      roadmap: expectedNextRoadmap,
    };
    mockSaveMemory.mockResolvedValueOnce(savedMemory);

    const updated = await toggleRoadmapMilestone(memory, 'rm-1');
    expect(mockSaveMemory).toHaveBeenCalledTimes(1);
    expect(mockSaveMemory).toHaveBeenCalledWith({ roadmap: expectedNextRoadmap }, 3);
    expect(updated.roadmap.find((m) => m.id === 'rm-1')?.completed).toBe(true);
    expect(updated.roadmap.find((m) => m.id === 'rm-2')?.completed).toBe(true);

    const updatedHtml = renderToStaticMarkup(<RoadmapPage memory={updated} onUpdate={() => {}} />);
    const updatedButtons = updatedHtml.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    const toggledButton = updatedButtons.find((b) => b.includes('Learn TypeScript'));
    expect(toggledButton).toBeDefined();
    expect(toggledButton).not.toContain('aria-label=');
    expect(toggledButton).toContain('aria-pressed="true"');
    expect(toggledButton).toContain('Master strict types and interfaces');

    // Toggle back to incomplete (true -> false)
    const revertedRoadmap = updated.roadmap.map((m) =>
      m.id === 'rm-1' ? { ...m, completed: false } : m
    );
    mockSaveMemory.mockResolvedValueOnce({
      ...updated,
      revision: updated.revision + 1,
      roadmap: revertedRoadmap,
    });
    const reverted = await toggleRoadmapMilestone(updated, 'rm-1');
    expect(reverted.roadmap.find((m) => m.id === 'rm-1')?.completed).toBe(false);

    const revertedHtml = renderToStaticMarkup(<RoadmapPage memory={reverted} onUpdate={() => {}} />);
    const revertedButtons = revertedHtml.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
    const revertedButton = revertedButtons.find((b) => b.includes('Learn TypeScript'));
    expect(revertedButton).toBeDefined();
    expect(revertedButton).not.toContain('aria-label=');
    expect(revertedButton).toContain('aria-pressed="false"');
  });

  it('renders an accessible name with the project title on the GitHub repository link', () => {
    const memory = createEmptyMemory('guest-projects-test');
    memory.projects = [
      {
        id: 'proj-1',
        title: 'Portfolio Tracker',
        difficulty: 'Intermediate',
        techStack: ['React', 'TypeScript'],
        objectives: ['Track portfolio holdings'],
        milestones: [],
        estimatedHours: 12,
        status: 'In Progress',
        githubUrl: 'https://github.com/student/portfolio-tracker',
      },
    ];

    const html = renderToStaticMarkup(<ProjectsPage memory={memory} onUpdate={() => {}} />);
    const linkMatch = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/);
    expect(linkMatch).not.toBeNull();

    const anchorHtml = linkMatch![0];
    expect(anchorHtml).toContain('href="https://github.com/student/portfolio-tracker"');
    expect(anchorHtml).toContain('aria-label="Open GitHub repository for Portfolio Tracker"');
    expect(anchorHtml).toContain('aria-hidden="true"');
  });
});
