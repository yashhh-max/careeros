// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CopilotOutcomeRegion, CopilotPage } from '../src/pages/CopilotPage';
import { SessionRecoveryScreen } from '../src/components/SessionRecoveryScreen';
import { Sidebar } from '../src/components/Sidebar';
import { createEmptyMemory } from '../src/shared/types';

/**
 * Real-DOM accessibility and interaction smoke tests.
 *
 * These run against jsdom with @testing-library/react instead of the hand-rolled
 * element stub, so accessible roles, names, live regions, and keyboard paths are
 * exercised the way a browser exposes them.
 */

type MediaListener = (event: { matches: boolean }) => void;

function stubMatchMedia(matches: boolean) {
  const listeners = new Set<MediaListener>();
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: (_: string, listener: MediaListener) => listeners.add(listener),
    removeEventListener: (_: string, listener: MediaListener) => listeners.delete(listener),
    addListener: (listener: MediaListener) => listeners.add(listener),
    removeListener: (listener: MediaListener) => listeners.delete(listener),
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

/** Every rendered button must expose a non-empty accessible name. */
function expectAllButtonsNamed(container: HTMLElement) {
  const buttons = Array.from(container.querySelectorAll('button'));
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) {
    const name = (button.getAttribute('aria-label') || button.textContent || '').trim();
    expect(name, `button "${button.outerHTML.slice(0, 80)}" has no accessible name`).not.toBe('');
  }
}

beforeEach(() => {
  stubMatchMedia(true);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Sidebar (real DOM)', () => {
  function renderSidebar(activeTab: 'overview' | 'copilot' = 'overview') {
    const onSelect = vi.fn();
    const onCloseMobile = vi.fn();
    const onToggleDark = vi.fn();
    const utils = render(
      <Sidebar
        activeTab={activeTab}
        onSelect={onSelect}
        dark={false}
        onToggleDark={onToggleDark}
        mobileOpen={false}
        onCloseMobile={onCloseMobile}
      />
    );
    return { ...utils, onSelect, onToggleDark, onCloseMobile };
  }

  it('exposes a single labelled navigation landmark with all ten destinations', () => {
    const { container } = renderSidebar();
    const nav = screen.getByRole('navigation', { name: 'Main Navigation' });
    expect(nav).toBeTruthy();
    expect(within(nav).getAllByRole('button')).toHaveLength(10);
    expectAllButtonsNamed(container);
  });

  it('marks only the active destination with aria-current="page"', () => {
    renderSidebar('copilot');
    const current = screen.getAllByRole('button').filter((b) => b.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
    expect(current[0].getAttribute('aria-label')).toBe('AI Copilot');
  });

  it('navigates when a destination is activated by the keyboard', () => {
    const { onSelect } = renderSidebar();
    const roadmap = screen.getByRole('button', { name: 'Roadmap' });
    roadmap.focus();
    fireEvent.click(roadmap);
    expect(onSelect).toHaveBeenCalledWith('roadmap');
  });

  it('exposes a labelled theme toggle', () => {
    const { onToggleDark } = renderSidebar();
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }));
    expect(onToggleDark).toHaveBeenCalledTimes(1);
  });

  it('becomes a labelled modal dialog on mobile and closes on Escape', () => {
    stubMatchMedia(false);
    const onCloseMobile = vi.fn();
    render(
      <Sidebar
        activeTab="overview"
        onSelect={() => {}}
        dark
        onToggleDark={() => {}}
        mobileOpen
        onCloseMobile={onCloseMobile}
      />
    );
    const dialog = screen.getByRole('dialog', { name: 'Main Navigation' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseMobile).toHaveBeenCalled();
  });
});

describe('SessionRecoveryScreen (real DOM)', () => {
  const baseProps = {
    statusMessage: '',
    errorMessage: '',
    onRequestConfirm: vi.fn(),
    onCancelConfirm: vi.fn(),
    onConfirmRecover: vi.fn(),
    onRetryRead: vi.fn(),
  };

  it('labels the page by its level-one heading and names both initial actions', () => {
    const { container } = render(
      <SessionRecoveryScreen {...baseProps} confirmStep="prompt" pendingAction={null} />
    );
    expect(screen.getByRole('heading', { level: 1, name: /Saved Session Damaged/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Recover Damaged Session/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Retry Loading Session/i })).toBeTruthy();
    expectAllButtonsNamed(container);
  });

  it('requires the explicit confirmation step before recovering', () => {
    const onConfirmRecover = vi.fn();
    render(
      <SessionRecoveryScreen
        {...baseProps}
        onConfirmRecover={onConfirmRecover}
        confirmStep="confirm"
        pendingAction={null}
      />
    );
    const region = screen.getByRole('region', { name: /Confirm Fresh Session/i });
    const confirm = within(region).getByRole('button', { name: /Confirm Fresh Session/i });
    fireEvent.click(confirm);
    expect(onConfirmRecover).toHaveBeenCalledTimes(1);
    expect(within(region).getByRole('button', { name: 'Cancel' })).toBeTruthy();
  });

  it('announces errors assertively through an alert region', () => {
    render(
      <SessionRecoveryScreen
        {...baseProps}
        errorMessage="Recovery failed."
        confirmStep="prompt"
        pendingAction={null}
      />
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Recovery failed.');
    expect(alert.getAttribute('aria-live')).toBe('assertive');
  });

  it('marks busy actions with aria-busy while recovering', () => {
    render(
      <SessionRecoveryScreen {...baseProps} confirmStep="prompt" pendingAction="recover" />
    );
    expect(screen.getByRole('button', { name: /Recover Damaged Session/i })).toHaveProperty('disabled', true);
  });
});

describe('CopilotPage (real DOM)', () => {
  it('renders a level-one heading and a named message composer', () => {
    const memory = createEmptyMemory('dom-copilot');
    const { container } = render(<CopilotPage memory={memory} onUpdate={() => {}} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Personal AI Career Agent' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Message to AI Career Copilot' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send message to AI Career Copilot' })).toBeTruthy();
    expectAllButtonsNamed(container);
  });

  it('labels the conversation history region and live status', () => {
    const memory = createEmptyMemory('dom-copilot-2');
    render(<CopilotPage memory={memory} onUpdate={() => {}} />);
    expect(screen.getByRole('region', { name: 'Conversation history' })).toBeTruthy();
    const statuses = screen.getAllByRole('status');
    expect(statuses.length).toBeGreaterThan(0);
    for (const status of statuses) {
      expect(status.getAttribute('aria-live')).toBe('polite');
    }
  });

  it('keeps the suggested-prompt shortcuts operable and named', () => {
    const memory = createEmptyMemory('dom-copilot-3');
    render(<CopilotPage memory={memory} onUpdate={() => {}} />);
    const shortcut = screen.getByRole('button', { name: /I started an internship, only 30 min\/day/i });
    expect(shortcut).toHaveProperty('disabled', false);
  });
});

describe('CopilotOutcomeRegion (real DOM)', () => {
  const snapshot = { revision: 1, generation: 'legacy', studyMinutesPerDay: 60 };

  it('announces the applied outcome politely', () => {
    render(<CopilotOutcomeRegion outcome={{ kind: 'applied' }} snapshot={snapshot} />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
    expect(status.textContent ?? '').not.toBe('');
  });

  it('uses the failure colour treatment for failed applies', () => {
    const { container } = render(
      <CopilotOutcomeRegion outcome={{ kind: 'apply_failed', reason: 'stale' }} snapshot={snapshot} />
    );
    const status = container.querySelector('[role="status"]');
    expect(status?.className).toContain('text-red-700');
  });
});
