// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../src/App';
import { calculateReadiness } from '../src/lib/readiness';
import { INITIAL_STARTUP_STATE, type StartupState } from '../src/lib/sessionStartup';
import { createEmptyMemory } from '../src/shared/types';

/**
 * App-shell tests in a real DOM. `App` accepts an explicit startup state, so
 * these render each phase without any network access and verify the shell's
 * landmarks, skip link, header summary, and tab routing.
 */

function readyState(): StartupState {
  return {
    ...INITIAL_STARTUP_STATE,
    phase: 'ready',
    memory: createEmptyMemory('app-dom'),
  };
}

function stubMatchMedia(matches: boolean) {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  stubMatchMedia(true);
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('App shell (real DOM)', () => {
  it('shows a polite loading status while the session is being fetched', () => {
    render(<App initialStartupState={INITIAL_STARTUP_STATE} />);
    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toContain('Loading CareerOS session');
  });

  it('explains an unavailable session store with an assertive alert and a named retry', () => {
    render(
      <App
        initialStartupState={{
          ...INITIAL_STARTUP_STATE,
          phase: 'unavailable',
          errorMessage: 'The session store is unreachable.',
        }}
      />
    );
    expect(
      screen.getByRole('heading', { level: 1, name: 'Session Storage Unavailable' })
    ).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('The session store is unreachable.');
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveProperty('disabled', false);
  });

  it('routes a corrupted session to the recovery screen', () => {
    render(
      <App
        initialStartupState={{
          ...INITIAL_STARTUP_STATE,
          phase: 'corrupted',
          statusMessage: 'The saved file could not be parsed.',
        }}
      />
    );
    expect(screen.getByRole('heading', { level: 1, name: /Saved Session Damaged/i })).toBeTruthy();
  });

  it('provides a skip link to a focusable main landmark', () => {
    render(<App initialStartupState={readyState()} />);
    const skip = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skip.getAttribute('href')).toBe('#main-content');
    const main = screen.getByRole('main');
    expect(main.id).toBe('main-content');
    expect(main.getAttribute('tabindex')).toBe('-1');
  });

  it('summarises the selected career, daily budget, and readiness in the header', () => {
    const state = readyState();
    const memory = state.memory!;
    memory.profile.selectedCareer = 'AI Engineer';
    memory.profile.dailyMinutes = 45;
    render(<App initialStartupState={state} />);
    const banner = screen.getByRole('banner');
    expect(banner.textContent).toContain('AI Engineer');
    expect(banner.textContent).toContain('45 min/day');
    expect(banner.textContent).toContain(`Readiness ${calculateReadiness(memory).total}%`);
  });

  it('renders every destination in the navigation landmark', () => {
    render(<App initialStartupState={readyState()} />);
    const nav = screen.getByRole('navigation', { name: 'Main Navigation' });
    expect(within(nav).getAllByRole('button')).toHaveLength(10);
  });

  it('loads the lazily imported page for the selected destination', async () => {
    render(<App initialStartupState={readyState()} />);
    const nav = screen.getByRole('navigation', { name: 'Main Navigation' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Settings' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
    });
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
  });
});
