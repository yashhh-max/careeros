import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAcknowledgedMemory,
  getMemory,
  recoverMemory,
  resetClientMemoryCoordinator,
} from '../src/lib/api';
import {
  createStartupController,
  INITIAL_STARTUP_STATE,
  StartupAction,
  StartupState,
  startupReducer,
} from '../src/lib/sessionStartup';
import { SessionRecoveryScreen } from '../src/components/SessionRecoveryScreen';
import { createEmptyMemory, StudentMemory } from '../src/shared/types';

function makeMemory(sessionId = 'sess-1', revision = 1): StudentMemory {
  return {
    ...createEmptyMemory(sessionId),
    revision,
  };
}

function mockJsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
  });
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createHarness(
  initialState: StartupState = INITIAL_STARTUP_STATE,
  onRecovered?: (memory: StudentMemory) => void
) {
  let state = initialState;
  const actions: StartupAction[] = [];
  const dispatch = (action: StartupAction) => {
    actions.push(action);
    state = startupReducer(state, action);
  };
  const controller = createStartupController({
    getState: () => state,
    dispatch,
    onRecovered,
  });
  return {
    controller,
    getState: () => state,
    actions,
  };
}

function extractButtons(html: string): string[] {
  return html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? [];
}

describe('Startup controller: corrupted vs I/O and unavailable errors', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('transitions to corrupted (not unavailable) on 503 MEMORY_STORAGE_CORRUPTED with recoverySupported=true without calling recover', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      mockJsonResponse(503, {
        code: 'MEMORY_STORAGE_CORRUPTED',
        recoverySupported: true,
        message: 'Saved session JSON is malformed.',
      })
    );
    globalThis.fetch = fetchMock;

    const { controller, getState, actions } = createHarness();
    const loaded = await controller.loadSession();

    expect(loaded).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/memory',
      expect.objectContaining({ credentials: 'same-origin' })
    );
    expect(actions.map((a) => a.type)).toEqual(['LOAD_START', 'LOAD_CORRUPTED']);
    expect(getState()).toMatchObject({
      phase: 'corrupted',
      memory: null,
      pendingAction: null,
      confirmStep: 'prompt',
      statusMessage: '',
      errorMessage: '',
    });
  });

  it('transitions to unavailable (not corrupted) on I/O, rate-limit, connection, and unsupported-recovery errors', async () => {
    const cases: Array<{
      name: string;
      setup: () => ReturnType<typeof vi.fn>;
      expectedError: string;
    }> = [
      {
        name: 'MEMORY_STORAGE_READ_ERROR',
        setup: () =>
          vi.fn().mockResolvedValueOnce(
            mockJsonResponse(503, {
              code: 'MEMORY_STORAGE_READ_ERROR',
              message: 'EACCES /var/data/session.json',
            })
          ),
        expectedError:
          'Session storage could not be read and was not overwritten. Please check storage availability or try again later.',
      },
      {
        name: 'SERVICE_UNAVAILABLE',
        setup: () =>
          vi.fn().mockResolvedValueOnce(
            mockJsonResponse(503, {
              code: 'SERVICE_UNAVAILABLE',
              message: 'Backend restarting',
            })
          ),
        expectedError: 'CareerOS service is temporarily unavailable. Please try again in a moment.',
      },
      {
        name: 'RATE_LIMITED',
        setup: () =>
          vi.fn().mockResolvedValueOnce(
            mockJsonResponse(429, { error: 'Rate limit exceeded' }, { 'Retry-After': '12' })
          ),
        expectedError: 'Too many requests. Please wait 12 seconds and try again.',
      },
      {
        name: 'CONNECTION_ERROR',
        setup: () => vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')),
        expectedError: 'Unable to reach CareerOS server. Check your connection and try again.',
      },
      {
        name: 'MEMORY_STORAGE_CORRUPTED without recoverySupported',
        setup: () =>
          vi.fn().mockResolvedValueOnce(
            mockJsonResponse(503, {
              code: 'MEMORY_STORAGE_CORRUPTED',
              recoverySupported: false,
              message: 'Corrupted without recovery endpoint.',
            })
          ),
        expectedError: 'Corrupted without recovery endpoint.',
      },
    ];

    for (const testCase of cases) {
      const fetchMock = testCase.setup();
      globalThis.fetch = fetchMock;

      const { controller, getState, actions } = createHarness();
      const loaded = await controller.loadSession();

      expect(loaded, testCase.name).toBeNull();
      expect(fetchMock, testCase.name).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0]?.[0], testCase.name).toBe('/api/memory');
      expect(actions.map((a) => a.type), testCase.name).toEqual([
        'LOAD_START',
        'LOAD_UNAVAILABLE',
      ]);
      expect(getState().phase, testCase.name).toBe('unavailable');
      expect(getState().memory, testCase.name).toBeNull();
      expect(getState().pendingAction, testCase.name).toBeNull();
      expect(getState().errorMessage, testCase.name).toBe(testCase.expectedError);
    }
  });

  it('retrying loadSession from corrupted preserves untouched notice when still damaged and recovers to ready when readable', async () => {
    const fresh = makeMemory('sess-restored', 4);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        mockJsonResponse(503, {
          code: 'MEMORY_STORAGE_CORRUPTED',
          recoverySupported: true,
        })
      )
      .mockResolvedValueOnce(mockJsonResponse(200, fresh));
    globalThis.fetch = fetchMock;

    const { controller, getState } = createHarness({
      ...INITIAL_STARTUP_STATE,
      phase: 'corrupted',
      confirmStep: 'prompt',
    });

    await controller.loadSession();
    expect(getState()).toMatchObject({
      phase: 'corrupted',
      statusMessage: 'Saved session is still damaged and was preserved untouched.',
      errorMessage: '',
    });

    const loaded = await controller.loadSession();
    expect(loaded).toEqual(fresh);
    expect(getState()).toMatchObject({
      phase: 'ready',
      memory: fresh,
      pendingAction: null,
      confirmStep: 'prompt',
      statusMessage: '',
      errorMessage: '',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.every(([url]) => url === '/api/memory')).toBe(true);
  });
});

describe('Startup controller: explicit confirmation, cancel, and duplicate submission guards', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('never sends POST /api/memory/recover before explicit two-step confirmation', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock;

    for (const phase of ['loading', 'unavailable', 'ready'] as const) {
      const { controller, getState, actions } = createHarness({
        ...INITIAL_STARTUP_STATE,
        phase,
        memory: phase === 'ready' ? makeMemory() : null,
      });
      const result = await controller.confirmRecover();
      expect(result).toBeNull();
      expect(actions).toEqual([]);
      expect(getState().phase).toBe(phase);
    }

    const corruptedHarness = createHarness({
      ...INITIAL_STARTUP_STATE,
      phase: 'corrupted',
      confirmStep: 'prompt',
    });
    const prematureResult = await corruptedHarness.controller.confirmRecover();
    expect(prematureResult).toBeNull();
    expect(corruptedHarness.actions).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    corruptedHarness.controller.requestConfirm();
    expect(corruptedHarness.getState()).toMatchObject({
      phase: 'corrupted',
      confirmStep: 'confirm',
      pendingAction: null,
      statusMessage:
        'Please confirm that you want to quarantine the damaged session and start fresh.',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // Reducer also refuses RECOVER_START unless phase === 'corrupted' && confirmStep === 'confirm'
    const promptState: StartupState = {
      ...INITIAL_STARTUP_STATE,
      phase: 'corrupted',
      confirmStep: 'prompt',
    };
    expect(startupReducer(promptState, { type: 'RECOVER_START' })).toBe(promptState);
  });

  it('cancels confirmation back to prompt without POSTing and keeps confirmRecover blocked until re-confirmed', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock;

    const { controller, getState } = createHarness({
      ...INITIAL_STARTUP_STATE,
      phase: 'corrupted',
      confirmStep: 'prompt',
    });

    controller.requestConfirm();
    expect(getState().confirmStep).toBe('confirm');

    controller.cancelConfirm();
    expect(getState()).toMatchObject({
      phase: 'corrupted',
      confirmStep: 'prompt',
      pendingAction: null,
      errorMessage: '',
      statusMessage: 'Recovery confirmation cancelled. Your damaged session remains untouched.',
    });
    expect(fetchMock).not.toHaveBeenCalled();

    const afterCancel = await controller.confirmRecover();
    expect(afterCancel).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('prevents duplicate confirmRecover submissions and blocks concurrent actions while recovery is in flight', async () => {
    const deferred = createDeferred<Response>();
    const fetchMock = vi.fn().mockReturnValueOnce(deferred.promise);
    globalThis.fetch = fetchMock;

    const recoveredMemory = makeMemory('sess-fresh', 1);
    const onRecovered = vi.fn();
    const { controller, getState } = createHarness(
      {
        ...INITIAL_STARTUP_STATE,
        phase: 'corrupted',
        confirmStep: 'confirm',
      },
      onRecovered
    );

    const firstAttempt = controller.confirmRecover();
    const duplicateAttempt = controller.confirmRecover();

    expect(getState().pendingAction).toBe('recover');
    expect(getState().statusMessage).toBe(
      'Quarantining damaged session and starting a fresh session...'
    );

    // Concurrent UI triggers are ignored while recovery is in flight
    controller.cancelConfirm();
    controller.requestConfirm();
    const concurrentLoad = await controller.loadSession();

    expect(concurrentLoad).toBeNull();
    expect(await duplicateAttempt).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/memory/recover',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: JSON.stringify({ confirmRecover: true }),
      })
    );
    expect(getState().confirmStep).toBe('confirm');

    deferred.resolve(mockJsonResponse(200, { memory: recoveredMemory, quarantined: true }));
    expect(await firstAttempt).toEqual(recoveredMemory);
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(getState().phase).toBe('ready');

    // Subsequent confirmRecover after completion is also a no-op
    expect(await controller.confirmRecover()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('Startup controller: recovery success and failure handling', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('completes recovery on success, updates acknowledged memory, calls onRecovered, and bumps stateGeneration', async () => {
    const recoveredA = makeMemory('sess-recovered-a', 1);
    const recoveredB = makeMemory('sess-recovered-b', 1);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse(200, { memory: recoveredA, quarantined: true }))
      .mockResolvedValueOnce(mockJsonResponse(200, { memory: recoveredB, quarantined: false }));
    globalThis.fetch = fetchMock;

    const onRecoveredA = vi.fn();
    const harnessA = createHarness(
      {
        ...INITIAL_STARTUP_STATE,
        phase: 'corrupted',
        confirmStep: 'confirm',
        stateGeneration: 2,
      },
      onRecoveredA
    );

    const resA = await harnessA.controller.confirmRecover();
    expect(resA).toEqual(recoveredA);
    expect(onRecoveredA).toHaveBeenCalledWith(recoveredA);
    expect(getAcknowledgedMemory()).toEqual(recoveredA);
    expect(harnessA.getState()).toEqual({
      phase: 'ready',
      memory: recoveredA,
      pendingAction: null,
      confirmStep: 'prompt',
      statusMessage: 'Damaged session quarantined. Fresh session is ready.',
      errorMessage: '',
      stateGeneration: 3,
    });

    const onRecoveredB = vi.fn();
    const harnessB = createHarness(
      {
        ...INITIAL_STARTUP_STATE,
        phase: 'corrupted',
        confirmStep: 'confirm',
        stateGeneration: 0,
      },
      onRecoveredB
    );
    const resB = await harnessB.controller.confirmRecover();
    expect(resB).toEqual(recoveredB);
    expect(onRecoveredB).toHaveBeenCalledWith(recoveredB);
    expect(harnessB.getState().statusMessage).toBe('Fresh session is ready.');
    expect(harnessB.getState().stateGeneration).toBe(1);
  });

  it('handles recovery failures safely without leaving corrupted phase or calling onRecovered', async () => {
    const failureCases: Array<{
      name: string;
      setup: () => ReturnType<typeof vi.fn>;
      expectedError: string;
    }> = [
      {
        name: '409 SESSION_NOT_CORRUPTED',
        setup: () =>
          vi.fn().mockResolvedValueOnce(
            mockJsonResponse(409, {
              code: 'SESSION_NOT_CORRUPTED',
              error: 'C:/secret/path/session.json is valid',
            })
          ),
        expectedError:
          'Your saved session is readable now or was updated elsewhere. Retry loading your session to continue.',
      },
      {
        name: '429 RATE_LIMITED',
        setup: () =>
          vi.fn().mockResolvedValueOnce(
            mockJsonResponse(429, { error: 'Too many requests' }, { 'Retry-After': '30' })
          ),
        expectedError: 'Too many recovery attempts. Please wait 30 seconds before trying again.',
      },
      {
        name: '503 MEMORY_STORAGE_READ_ERROR',
        setup: () =>
          vi.fn().mockResolvedValueOnce(
            mockJsonResponse(503, {
              code: 'MEMORY_STORAGE_READ_ERROR',
              message: 'EIO /srv/sessions/foo.json',
            })
          ),
        expectedError:
          'Session storage is temporarily unavailable, so recovery could not finish. Your saved session was preserved. Please try again shortly.',
      },
      {
        name: '403 Forbidden',
        setup: () =>
          vi.fn().mockResolvedValueOnce(mockJsonResponse(403, { error: 'Origin rejected' })),
        expectedError:
          'Your browser session could not be verified. Retry loading your session to continue.',
      },
      {
        name: 'Network connection failure',
        setup: () => vi.fn().mockRejectedValueOnce(new TypeError('NetworkError')),
        expectedError: 'Unable to reach CareerOS server. Check your connection and try again.',
      },
      {
        name: 'Malformed 200 recovery response',
        setup: () =>
          vi.fn().mockResolvedValueOnce(mockJsonResponse(200, { quarantined: true })),
        expectedError:
          'Session recovery could not be completed right now. Please try again or retry loading your session.',
      },
    ];

    for (const testCase of failureCases) {
      globalThis.fetch = testCase.setup();
      const onRecovered = vi.fn();
      const { controller, getState, actions } = createHarness(
        {
          ...INITIAL_STARTUP_STATE,
          phase: 'corrupted',
          confirmStep: 'confirm',
        },
        onRecovered
      );

      const result = await controller.confirmRecover();
      expect(result, testCase.name).toBeNull();
      expect(onRecovered, testCase.name).not.toHaveBeenCalled();
      expect(actions.map((a) => a.type), testCase.name).toEqual([
        'RECOVER_START',
        'RECOVER_FAILURE',
      ]);
      expect(getState(), testCase.name).toMatchObject({
        phase: 'corrupted',
        memory: null,
        pendingAction: null,
        confirmStep: 'confirm',
        statusMessage: '',
        errorMessage: testCase.expectedError,
      });
    }
  });
});

describe('Startup controller: stale asynchronous results', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetClientMemoryCoordinator();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('ignores stale loadSession resolution and rejection after cancelPending without clobbering newer requests', async () => {
    const staleDeferred = createDeferred<Response>();
    const freshDeferred = createDeferred<Response>();
    const staleMemory = makeMemory('sess-1', 1);
    const freshMemory = makeMemory('sess-1', 2);

    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(staleDeferred.promise)
      .mockReturnValueOnce(freshDeferred.promise);
    globalThis.fetch = fetchMock;

    const { controller, getState, actions } = createHarness();
    const staleLoad = controller.loadSession();
    controller.cancelPending();

    // A second load starts before the stale one resolves
    const freshLoad = controller.loadSession();

    // Resolving the stale request must return null, dispatch nothing, and leave the newer load in flight
    staleDeferred.resolve(mockJsonResponse(200, staleMemory));
    expect(await staleLoad).toBeNull();
    expect(getState().pendingAction).toBe('load');

    // Duplicate load while freshLoad is still in flight remains blocked (proves stale finally did not clear inFlightAction)
    expect(await controller.loadSession()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    freshDeferred.resolve(mockJsonResponse(200, freshMemory));
    expect(await freshLoad).toEqual(freshMemory);
    expect(getState()).toMatchObject({
      phase: 'ready',
      memory: freshMemory,
      pendingAction: null,
    });
    expect(actions.map((a) => a.type)).toEqual(['LOAD_START', 'LOAD_START', 'LOAD_SUCCESS']);

    // Also verify stale rejected loadSession after cancelPending is ignored
    const rejectedDeferred = createDeferred<Response>();
    globalThis.fetch = vi.fn().mockReturnValueOnce(rejectedDeferred.promise);
    const harness2 = createHarness();
    const cancelledLoad = harness2.controller.loadSession();
    harness2.controller.cancelPending();
    rejectedDeferred.reject(new TypeError('Aborted late failure'));
    expect(await cancelledLoad).toBeNull();
    expect(harness2.actions.map((a) => a.type)).toEqual(['LOAD_START']);
  });

  it('ignores stale confirmRecover resolution and rejection after cancelPending', async () => {
    const staleRecoverDeferred = createDeferred<Response>();
    const freshRecoverDeferred = createDeferred<Response>();
    const freshMemory = makeMemory('sess-fresh-2', 1);

    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(staleRecoverDeferred.promise)
      .mockReturnValueOnce(freshRecoverDeferred.promise);
    globalThis.fetch = fetchMock;

    const onRecovered = vi.fn();
    const { controller, getState, actions } = createHarness(
      {
        ...INITIAL_STARTUP_STATE,
        phase: 'corrupted',
        confirmStep: 'confirm',
      },
      onRecovered
    );

    const staleRecover = controller.confirmRecover();
    controller.cancelPending();

    const freshRecover = controller.confirmRecover();
    staleRecoverDeferred.resolve(
      mockJsonResponse(200, { memory: makeMemory('sess-stale-rec', 1), quarantined: true })
    );
    expect(await staleRecover).toBeNull();
    expect(onRecovered).not.toHaveBeenCalled();
    expect(getState().pendingAction).toBe('recover');

    // Duplicate confirmRecover while freshRecover is still in flight is still blocked
    expect(await controller.confirmRecover()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    freshRecoverDeferred.resolve(mockJsonResponse(200, { memory: freshMemory, quarantined: true }));
    expect(await freshRecover).toEqual(freshMemory);
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(onRecovered).toHaveBeenCalledWith(freshMemory);
    expect(getState().phase).toBe('ready');
    expect(actions.map((a) => a.type)).toEqual(['RECOVER_START', 'RECOVER_START', 'RECOVER_SUCCESS']);

    // Stale rejection after cancelPending does not dispatch RECOVER_FAILURE
    const staleFailDeferred = createDeferred<Response>();
    globalThis.fetch = vi.fn().mockReturnValueOnce(staleFailDeferred.promise);
    const harness2 = createHarness({
      ...INITIAL_STARTUP_STATE,
      phase: 'corrupted',
      confirmStep: 'confirm',
    });
    const cancelledRecover = harness2.controller.confirmRecover();
    harness2.controller.cancelPending();
    staleFailDeferred.reject(new Error('Late network error'));
    expect(await cancelledRecover).toBeNull();
    expect(harness2.actions.map((a) => a.type)).toEqual(['RECOVER_START']);
  });

  it('rejects pre-recovery getMemory responses once recoverMemory advances client reset ordering', async () => {
    const preRecoverDeferred = createDeferred<Response>();
    const preRecoverMemory = makeMemory('sess-same', 5);
    const postRecoverMemory = makeMemory('sess-same', 1);

    globalThis.fetch = vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/memory' && (!init?.method || init.method === 'GET')) {
        return preRecoverDeferred.promise;
      }
      if (url === '/api/memory/recover' && init?.method === 'POST') {
        return Promise.resolve(
          mockJsonResponse(200, { memory: postRecoverMemory, quarantined: true })
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const lateGet = getMemory();
    const recovery = await recoverMemory();
    expect(recovery.memory).toEqual(postRecoverMemory);
    expect(getAcknowledgedMemory()).toEqual(postRecoverMemory);

    // Late pre-recovery response arrives with higher revision but older reset order
    preRecoverDeferred.resolve(mockJsonResponse(200, preRecoverMemory));
    const lateResult = await lateGet;
    expect(lateResult).toEqual(postRecoverMemory);
    expect(getAcknowledgedMemory()).toEqual(postRecoverMemory);

    // Also verify loadSession ignores invalid/unaccepted memory when no memory is acknowledged yet
    resetClientMemoryCoordinator();
    globalThis.fetch = vi.fn().mockResolvedValueOnce(mockJsonResponse(200, { revision: 1 }));
    const { controller, actions } = createHarness({
      ...INITIAL_STARTUP_STATE,
      phase: 'corrupted',
    });
    expect(await controller.loadSession()).toBeNull();
    expect(actions.map((a) => a.type)).toEqual(['LOAD_START']);
    expect(getAcknowledgedMemory()).toBeNull();
  });
});

describe('SessionRecoveryScreen recovery UI', () => {
  const noop = () => {};

  it('renders prompt state with preservation details, Render ephemeral storage notice, and no confirm region or error alert', () => {
    const html = renderToStaticMarkup(
      <SessionRecoveryScreen
        confirmStep="prompt"
        pendingAction={null}
        statusMessage="Saved session is still damaged and was preserved untouched."
        errorMessage=""
        onRequestConfirm={noop}
        onCancelConfirm={noop}
        onConfirmRecover={noop}
        onRetryRead={noop}
      />
    );

    expect(html).toContain('id="main-content"');
    expect(html).toContain('aria-labelledby="recovery-heading"');
    expect(html).toContain('Saved Session Damaged');
    expect(html).toContain('preserved and has not been automatically reset');
    expect(html).toContain('Render ephemeral storage notice:');
    expect(html).toContain('will not survive container restarts, sleeps, or redeploys');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Saved session is still damaged and was preserved untouched.');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('Confirm Fresh Session &amp; Server-Side Quarantine');

    const buttons = extractButtons(html);
    expect(buttons).toHaveLength(2);
    expect(buttons[0]).toContain('Recover Damaged Session');
    expect(buttons[0]).not.toContain('disabled=""');
    expect(buttons[1]).toContain('Retry Loading Session');
    expect(buttons[1]).toContain('aria-busy="false"');
    expect(buttons[1]).not.toContain('disabled=""');
  });

  it('renders explicit confirm region with Quarantine warning, Confirm, Cancel, and Retry actions', () => {
    const html = renderToStaticMarkup(
      <SessionRecoveryScreen
        confirmStep="confirm"
        pendingAction={null}
        statusMessage="Please confirm that you want to quarantine the damaged session and start fresh."
        errorMessage=""
        onRequestConfirm={noop}
        onCancelConfirm={noop}
        onConfirmRecover={noop}
        onRetryRead={noop}
      />
    );

    expect(html).toContain('role="region"');
    expect(html).toContain('aria-labelledby="recovery-confirm-heading"');
    expect(html).toContain('aria-describedby="recovery-confirm-description"');
    expect(html).toContain('Confirm Fresh Session &amp; Server-Side Quarantine');
    expect(html).toContain('quarantines the damaged session file server-side');

    const buttons = extractButtons(html);
    expect(buttons).toHaveLength(3);
    expect(buttons.some((b) => b.includes('Recover Damaged Session'))).toBe(false);
    expect(buttons[0]).toContain('Confirm Fresh Session');
    expect(buttons[0]).toContain('aria-busy="false"');
    expect(buttons[1]).toContain('Cancel');
    expect(buttons[2]).toContain('Retry Loading Session');
    expect(buttons.every((b) => !b.includes('disabled=""'))).toBe(true);
  });

  it('renders busy states and assertive error alert accurately during retry load and recovery', () => {
    const retryingHtml = renderToStaticMarkup(
      <SessionRecoveryScreen
        confirmStep="prompt"
        pendingAction="load"
        statusMessage="Checking saved session..."
        errorMessage=""
        onRequestConfirm={noop}
        onCancelConfirm={noop}
        onConfirmRecover={noop}
        onRetryRead={noop}
      />
    );

    const retryButtons = extractButtons(retryingHtml);
    expect(retryButtons).toHaveLength(2);
    expect(retryButtons[0]).toContain('disabled=""');
    expect(retryButtons[1]).toContain('disabled=""');
    expect(retryButtons[1]).toContain('aria-busy="true"');
    expect(retryButtons[1]).toContain('Retrying...');

    const recoveringHtml = renderToStaticMarkup(
      <SessionRecoveryScreen
        confirmStep="confirm"
        pendingAction="recover"
        statusMessage="Quarantining damaged session and starting a fresh session..."
        errorMessage="Session storage is temporarily unavailable, so recovery could not finish."
        onRequestConfirm={noop}
        onCancelConfirm={noop}
        onConfirmRecover={noop}
        onRetryRead={noop}
      />
    );

    expect(recoveringHtml).toContain('role="alert"');
    expect(recoveringHtml).toContain('aria-live="assertive"');
    expect(recoveringHtml).toContain(
      'Session storage is temporarily unavailable, so recovery could not finish.'
    );

    const recoverButtons = extractButtons(recoveringHtml);
    expect(recoverButtons).toHaveLength(3);
    expect(recoverButtons[0]).toContain('Recovering Session...');
    expect(recoverButtons[0]).toContain('aria-busy="true"');
    expect(recoverButtons.every((b) => b.includes('disabled=""'))).toBe(true);
  });
});
