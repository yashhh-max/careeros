import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyMemory, StudentMemory } from '../src/shared/types';
import {
  acceptAcknowledgedMemory,
  apiFetch,
  getAcknowledgedMemory,
  getMemory,
  OBSOLETE_BACKUP_KEY,
  resetClientMemoryCoordinator,
  resetMemory,
  saveMemory,
} from '../src/lib/api';
import { CopilotPage } from '../src/pages/CopilotPage';
import { SettingsPage } from '../src/pages/SettingsPage';

function createMockStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: vi.fn((k: string) => store.get(k) ?? null),
    setItem: vi.fn((k: string, v: string) => {
      store.set(k, v);
    }),
    removeItem: vi.fn((k: string) => {
      store.delete(k);
    }),
    clear: vi.fn(() => store.clear()),
    key: vi.fn((idx: number) => Array.from(store.keys())[idx] ?? null),
    get length() {
      return store.size;
    },
    _store: store,
  };
}

describe('Client Sync, LocalStorage Removal, Reset Ordering & UI Accessibility', () => {
  const origFetch = globalThis.fetch;
  const origLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;

  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    if (origLocalStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      Object.defineProperty(globalThis, 'localStorage', { value: origLocalStorage, configurable: true });
    }
    vi.restoreAllMocks();
  });

  it('removes obsolete backup key without reading its contents and never persists StudentMemory in localStorage', async () => {
    const storage = createMockStorage({
      [OBSOLETE_BACKUP_KEY]: JSON.stringify({
        sessionId: 'old-guest',
        profile: { selectedCareer: 'Old Career' },
        resumeDraft: 'Old sensitive draft',
      }),
    });
    Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });

    const freshGuest = createEmptyMemory('guest-fresh-1');
    freshGuest.revision = 1;

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(freshGuest), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );

    const loaded = await getMemory();
    expect(loaded.sessionId).toBe('guest-fresh-1');
    expect(loaded.profile.selectedCareer).toBe('');
    expect(loaded.resumeDraft).toBe('');

    // Must remove obsolete key without ever calling getItem or setItem on localStorage
    expect(storage.removeItem).toHaveBeenCalledWith(OBSOLETE_BACKUP_KEY);
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage._store.has(OBSOLETE_BACKUP_KEY)).toBe(false);

    // saveMemory and apiFetch also never write StudentMemory to localStorage
    const savedMem = { ...freshGuest, revision: 2, resumeDraft: 'Updated' };
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(savedMem), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    await saveMemory({ resumeDraft: 'Updated' }, 1);
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('rejects delayed pre-reset response from any page, decreasing revisions, and mismatched sessions', async () => {
    const s1Init: StudentMemory = { ...createEmptyMemory('guest-s1'), revision: 1 };
    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify(s1Init), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    await getMemory();
    expect(getAcknowledgedMemory()?.revision).toBe(1);

    // Start a slow request on another page (e.g. DiscoverPage) BEFORE reset
    let resolveSlowPage!: (res: Response) => void;
    const slowPromise = new Promise<Response>((resolve) => {
      resolveSlowPage = resolve;
    });

    const resetResult: StudentMemory = { ...createEmptyMemory('guest-s1'), revision: 3 };
    globalThis.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url === '/api/discover') return slowPromise;
      if (url === '/api/memory' && init?.method === 'DELETE') {
        return Promise.resolve(
          new Response(JSON.stringify(resetResult), { status: 200, headers: { 'Content-Type': 'application/json' } })
        );
      }
      throw new Error(`Unexpected fetch ${url}`);
    });

    const lateDiscoverRequest = apiFetch<{ memory: StudentMemory }>('/api/discover', {
      method: 'POST',
      body: JSON.stringify({ name: 'Pre-Reset' }),
    });

    // Reset succeeds while Discover is still in-flight
    const cleared = await resetMemory();
    expect(cleared.revision).toBe(3);
    expect(cleared.profile.selectedCareer).toBe('');
    expect(getAcknowledgedMemory()?.revision).toBe(3);

    // Now delayed pre-reset response arrives (even with a high revision!)
    const preResetMem: StudentMemory = {
      ...createEmptyMemory('guest-s1'),
      revision: 99,
      profile: { ...createEmptyMemory('guest-s1').profile, selectedCareer: 'Stale Career' },
    };
    resolveSlowPage(
      new Response(JSON.stringify({ memory: preResetMem }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    );
    const latePayload = await lateDiscoverRequest;

    // Centralized acceptance MUST reject the late pre-reset memory object
    expect(acceptAcknowledgedMemory(latePayload.memory)).toBeNull();
    expect(getAcknowledgedMemory()?.profile.selectedCareer).toBe('');
    expect(getAcknowledgedMemory()?.revision).toBe(3);

    // Decreasing revision and cross-session memory are also rejected
    expect(acceptAcknowledgedMemory({ ...createEmptyMemory('guest-s1'), revision: 2 })).toBeNull();
    expect(acceptAcknowledgedMemory({ ...createEmptyMemory('guest-other'), revision: 10 })).toBeNull();
  });

  it('failed reset preserves acknowledged state and does not advance reset ordering', async () => {
    const populated: StudentMemory = {
      ...createEmptyMemory('guest-keep'),
      revision: 4,
      resumeDraft: 'Preserved work',
    };
    globalThis.fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(populated), { status: 200, headers: { 'Content-Type': 'application/json' } })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Server error during reset' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })
      );

    await getMemory();
    await expect(resetMemory()).rejects.toThrow('Server error during reset');
    expect(getAcknowledgedMemory()?.revision).toBe(4);
    expect(getAcknowledgedMemory()?.resumeDraft).toBe('Preserved work');
  });

  it('renders named controls and live status/alert regions in CopilotPage and SettingsPage', () => {
    const mem = createEmptyMemory('guest-ui');
    mem.revision = 1;
    const copilotHtml = renderToStaticMarkup(React.createElement(CopilotPage, { memory: mem, onUpdate: () => {} }));
    expect(copilotHtml).toContain('aria-label="Message to AI Career Copilot"');
    expect(copilotHtml).toContain('aria-label="Send message to AI Career Copilot"');
    expect(copilotHtml).toContain('role="status"');
    expect(copilotHtml).toContain('aria-live="polite"');

    const settingsHtml = renderToStaticMarkup(React.createElement(SettingsPage, { memory: mem, onUpdate: () => {} }));
    expect(settingsHtml).toContain('Reset All CareerOS Data');
    expect(settingsHtml).toContain('guest-ui');
  });
});
