import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acceptAcknowledgedMemory,
  apiFetch,
  getAcknowledgedMemory,
  getMemory,
  recoverMemory,
  resetClientMemoryCoordinator,
  resetMemory,
  saveMemory,
} from '../src/lib/api';
import { createEmptyMemory, StudentMemory } from '../src/shared/types';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function getHeadersObject(init?: RequestInit): Record<string, string> {
  if (!init?.headers) return {};
  if (init.headers instanceof Headers) {
    return Object.fromEntries(init.headers.entries());
  }
  if (Array.isArray(init.headers)) {
    return Object.fromEntries(init.headers);
  }
  return init.headers;
}

function makeMemory(sessionId: string, generation: string, revision: number): StudentMemory {
  return {
    ...createEmptyMemory(sessionId, generation),
    revision,
  };
}

describe('Client memory generation capture semantics', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    resetClientMemoryCoordinator();
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetClientMemoryCoordinator();
  });

  it('sends captured generation A (not global acknowledged generation B) from a delayed AI POST callback', async () => {
    const memoryA = makeMemory('sess-1', 'gen-A', 1);
    acceptAcknowledgedMemory(memoryA);
    const capturedGenA = memoryA.generation;

    // Simulate a delayed callback (e.g. from an older render/closure) that captured generation A
    const delayedAiPostCallback = () =>
      apiFetch<{ memory: StudentMemory }>(
        '/api/discover',
        {
          method: 'POST',
          body: JSON.stringify({
            name: 'Aarav',
            stage: 'UG 2nd Year',
            interests: ['Systems'],
            strengths: ['Debugging'],
            currentSkills: ['TypeScript'],
            aspirations: 'Backend Engineer',
            dailyMinutes: 60,
          }),
        },
        capturedGenA
      );

    // Before the delayed callback runs, global acknowledged memory advances to generation B
    const memoryB = makeMemory('sess-1', 'gen-B', 2);
    acceptAcknowledgedMemory(memoryB, { opResetOrder: 1, isReset: true });
    expect(getAcknowledgedMemory()?.generation).toBe('gen-B');

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: 'REVISION_CONFLICT',
          message: 'Session generation mismatch',
          currentRevision: 2,
        },
        409
      )
    );

    await expect(delayedAiPostCallback()).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
      status: 409,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/discover');
    expect(init?.method).toBe('POST');
    const headers = getHeadersObject(init);
    expect(headers['X-Memory-Generation']).toBe('gen-A');
    expect(headers['X-Memory-Generation']).not.toBe('gen-B');
    expect(getAcknowledgedMemory()?.generation).toBe('gen-B');
  });

  it('does not silently fall back to global acknowledged generation when explicit generation is omitted', async () => {
    acceptAcknowledgedMemory(makeMemory('sess-1', 'gen-B', 4));
    expect(getAcknowledgedMemory()?.generation).toBe('gen-B');

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
      .mockResolvedValueOnce(jsonResponse(makeMemory('sess-1', 'gen-B', 5)))
      .mockResolvedValueOnce(jsonResponse(makeMemory('sess-1', 'gen-C', 0)));

    await apiFetch('/api/discover', {
      method: 'POST',
      body: JSON.stringify({ name: 'Aarav' }),
    });
    const postHeaders = getHeadersObject(fetchMock.mock.calls[0][1]);
    expect('X-Memory-Generation' in postHeaders).toBe(false);
    expect(postHeaders['X-Memory-Generation']).toBeUndefined();

    await apiFetch(
      '/api/select-career',
      {
        method: 'POST',
        body: JSON.stringify({ careerTitle: 'Backend Engineer' }),
      },
      ''
    );
    const emptyGenHeaders = getHeadersObject(fetchMock.mock.calls[1][1]);
    expect('X-Memory-Generation' in emptyGenHeaders).toBe(false);
    expect(emptyGenHeaders['X-Memory-Generation']).toBeUndefined();

    await saveMemory({ resumeDraft: 'Draft without explicit generation' }, 4);
    const [, saveInit] = fetchMock.mock.calls[2];
    const saveHeaders = getHeadersObject(saveInit);
    expect('X-Memory-Generation' in saveHeaders).toBe(false);
    const saveBody = JSON.parse(String(saveInit?.body)) as Record<string, unknown>;
    expect(saveBody.expectedRevision).toBe(4);
    expect('expectedGeneration' in saveBody).toBe(false);
    expect(saveBody.expectedGeneration).toBeUndefined();

    await resetMemory();
    const resetHeaders = getHeadersObject(fetchMock.mock.calls[3][1]);
    expect('X-Memory-Generation' in resetHeaders).toBe(false);
    expect(resetHeaders['X-Memory-Generation']).toBeUndefined();
  });

  it('includes X-Memory-Generation on state-writing requests when explicit generation is provided', async () => {
    const current = makeMemory('sess-1', 'gen-current', 3);
    acceptAcknowledgedMemory(current);

    const updated: StudentMemory = {
      ...current,
      revision: 4,
      profile: { ...current.profile, selectedCareer: 'Systems Engineer' },
    };
    fetchMock.mockResolvedValueOnce(jsonResponse({ memory: updated }));

    const res = await apiFetch<{ memory: StudentMemory }>(
      '/api/select-career',
      {
        method: 'POST',
        body: JSON.stringify({ careerTitle: 'Systems Engineer' }),
      },
      current.generation
    );

    expect(res.memory.revision).toBe(4);
    expect(getAcknowledgedMemory()?.revision).toBe(4);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/select-career');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('same-origin');
    const headers = getHeadersObject(init);
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-Memory-Generation']).toBe('gen-current');
  });

  it('keeps GET /api/memory and POST /api/memory/recover behavior unchanged without generation headers', async () => {
    const initial = makeMemory('sess-1', 'gen-B', 4);
    acceptAcknowledgedMemory(initial);

    const fetched = makeMemory('sess-1', 'gen-B', 5);
    fetchMock.mockResolvedValueOnce(jsonResponse(fetched));

    const getResult = await getMemory();
    expect(getResult).toEqual(fetched);
    expect(getAcknowledgedMemory()).toEqual(fetched);

    const [getUrl, getInit] = fetchMock.mock.calls[0];
    expect(getUrl).toBe('/api/memory');
    expect(getInit?.method).toBeUndefined();
    expect(getInit?.credentials).toBe('same-origin');
    const getHeaders = getHeadersObject(getInit);
    expect('X-Memory-Generation' in getHeaders).toBe(false);

    const recoveredMem = makeMemory('sess-1', 'gen-C', 0);
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        memory: recoveredMem,
        quarantined: true,
      })
    );

    const recoverResult = await recoverMemory();
    expect(recoverResult).toEqual({
      memory: recoveredMem,
      quarantined: true,
    });
    expect(getAcknowledgedMemory()).toEqual(recoveredMem);

    const [recoverUrl, recoverInit] = fetchMock.mock.calls[1];
    expect(recoverUrl).toBe('/api/memory/recover');
    expect(recoverInit?.method).toBe('POST');
    expect(recoverInit?.credentials).toBe('same-origin');
    expect(JSON.parse(String(recoverInit?.body))).toEqual({ confirmRecover: true });
    const recoverHeaders = getHeadersObject(recoverInit);
    expect('X-Memory-Generation' in recoverHeaders).toBe(false);
  });

  it('passes explicit captured generation to DELETE /api/memory in resetMemory', async () => {
    const memoryA = makeMemory('sess-1', 'gen-A', 1);
    acceptAcknowledgedMemory(memoryA);
    const capturedGenA = memoryA.generation;

    const memoryB = makeMemory('sess-1', 'gen-B', 5);
    acceptAcknowledgedMemory(memoryB, { opResetOrder: 1, isReset: true });
    expect(getAcknowledgedMemory()?.generation).toBe('gen-B');

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: 'REVISION_CONFLICT',
          message: 'Generation mismatch on reset',
        },
        409
      )
    );

    await expect(resetMemory(capturedGenA)).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
      status: 409,
    });

    const [staleUrl, staleInit] = fetchMock.mock.calls[0];
    expect(staleUrl).toBe('/api/memory');
    expect(staleInit?.method).toBe('DELETE');
    expect(getHeadersObject(staleInit)['X-Memory-Generation']).toBe('gen-A');
    expect(getAcknowledgedMemory()?.generation).toBe('gen-B');

    const freshAfterReset = makeMemory('sess-1', 'gen-C', 0);
    fetchMock.mockResolvedValueOnce(jsonResponse(freshAfterReset));

    const resetResult = await resetMemory('gen-B');
    expect(resetResult).toEqual(freshAfterReset);
    expect(getAcknowledgedMemory()).toEqual(freshAfterReset);

    const [validUrl, validInit] = fetchMock.mock.calls[1];
    expect(validUrl).toBe('/api/memory');
    expect(validInit?.method).toBe('DELETE');
    expect(getHeadersObject(validInit)['X-Memory-Generation']).toBe('gen-B');
  });

  it('uses explicit generation and expectedRevision in saveMemory instead of global acknowledged state', async () => {
    const memoryA = makeMemory('sess-1', 'gen-A', 2);
    acceptAcknowledgedMemory(memoryA);
    const capturedRevisionA = memoryA.revision;
    const capturedGenA = memoryA.generation;

    const memoryB = makeMemory('sess-1', 'gen-B', 5);
    acceptAcknowledgedMemory(memoryB, { opResetOrder: 1, isReset: true });
    expect(getAcknowledgedMemory()?.generation).toBe('gen-B');
    expect(getAcknowledgedMemory()?.revision).toBe(5);

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: 'REVISION_CONFLICT',
          message: 'Revision or generation mismatch',
          currentRevision: 5,
        },
        409
      )
    );

    await expect(
      saveMemory({ resumeDraft: 'Stale edit from A' }, capturedRevisionA, capturedGenA)
    ).rejects.toMatchObject({
      code: 'REVISION_CONFLICT',
      status: 409,
      currentRevision: 5,
    });

    const [staleUrl, staleInit] = fetchMock.mock.calls[0];
    expect(staleUrl).toBe('/api/memory');
    expect(staleInit?.method).toBe('PUT');
    expect('X-Memory-Generation' in getHeadersObject(staleInit)).toBe(false);
    expect(JSON.parse(String(staleInit?.body))).toEqual({
      resumeDraft: 'Stale edit from A',
      expectedRevision: 2,
      expectedGeneration: 'gen-A',
    });
    expect(getAcknowledgedMemory()?.revision).toBe(5);
    expect(getAcknowledgedMemory()?.generation).toBe('gen-B');

    const savedB: StudentMemory = {
      ...memoryB,
      revision: 6,
      targetSkills: ['TypeScript'],
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(savedB));

    const savedResult = await saveMemory({ targetSkills: ['TypeScript'] }, 5, 'gen-B');
    expect(savedResult).toEqual(savedB);
    expect(getAcknowledgedMemory()).toEqual(savedB);

    const [validUrl, validInit] = fetchMock.mock.calls[1];
    expect(validUrl).toBe('/api/memory');
    expect(validInit?.method).toBe('PUT');
    expect(JSON.parse(String(validInit?.body))).toEqual({
      targetSkills: ['TypeScript'],
      expectedRevision: 5,
      expectedGeneration: 'gen-B',
    });
  });
});
