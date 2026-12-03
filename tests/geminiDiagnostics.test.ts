import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createEmptyMemory } from '../src/shared/types';
import {
  generateStructuredJSON,
  generateValidatedJSON,
  logSchemaValidationFailure,
  runWithAiDiagnostics,
  type GeminiFailureLog,
  type GeminiSchemaRecoveredLog,
} from '../server/services/gemini';
import { generateCareerRecommendations, runSupervisor } from '../server/services/supervisor';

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

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseSingleFailureLog(spy: ReturnType<typeof vi.spyOn>): GeminiFailureLog {
  expect(spy).toHaveBeenCalledTimes(1);
  const raw = spy.mock.calls[0]?.[0];
  expect(typeof raw).toBe('string');
  return JSON.parse(raw as string) as GeminiFailureLog;
}

describe('Gemini privacy-safe diagnostics', () => {
  const origGoogleKey = process.env.GOOGLE_API_KEY;
  const origGeminiKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    process.env.GOOGLE_API_KEY = 'secret-google-api-key-value';
    delete process.env.GEMINI_API_KEY;
    mockGenerateContent.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (origGoogleKey === undefined) {
      delete process.env.GOOGLE_API_KEY;
    } else {
      process.env.GOOGLE_API_KEY = origGoogleKey;
    }
    if (origGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = origGeminiKey;
    }
  });

  it('classifies configuration errors without calling the model', async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      runWithAiDiagnostics('/api/learning/quiz', () => generateStructuredJSON('sys', 'prompt'))
    ).rejects.toThrow('AI generation failed: Gemini API key is not configured.');

    const log = parseSingleFailureLog(errorSpy);
    expect(log.event).toBe('gemini_request_failed');
    expect(log.correlationId).toMatch(UUID_REGEX);
    expect(log.endpoint).toBe('/api/learning/quiz');
    expect(log.category).toBe('configuration');
    expect(log.attemptCount).toBe(0);
    expect(log.timeout).toBe(false);
    expect(log.providerStatus).toBeNull();
    expect(log.issueCodes).toEqual([]);
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('classifies provider_http, network, empty_response, json_parse, cancelled, timeout, and unknown', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. provider_http (400, no retry)
    mockGenerateContent.mockRejectedValueOnce(
      Object.assign(new Error('SECRET_PROVIDER_MSG'), { status: 400 })
    );
    await expect(
      runWithAiDiagnostics('/api/jobs/analyze', () => generateStructuredJSON('sys', 'prompt'))
    ).rejects.toThrow('AI generation failed: request rejected by provider.');
    let log = parseSingleFailureLog(errorSpy);
    expect(log.category).toBe('provider_http');
    expect(log.providerStatus).toBe(400);
    expect(log.attemptCount).toBe(1);
    expect(log.timeout).toBe(false);

    // 2. network (ECONNRESET, retried once)
    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent.mockRejectedValue(
      Object.assign(new Error('socket hang up SECRET_NET'), { code: 'ECONNRESET' })
    );
    await expect(
      runWithAiDiagnostics('/api/profile/ai', () => generateStructuredJSON('sys', 'prompt'))
    ).rejects.toThrow('AI generation failed: upstream service unavailable.');
    log = parseSingleFailureLog(errorSpy);
    expect(log.category).toBe('network');
    expect(log.providerStatus).toBeNull();
    expect(log.attemptCount).toBe(2);
    expect(log.timeout).toBe(false);

    // 3. empty_response
    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent.mockResolvedValueOnce({ text: '   ' });
    await expect(
      runWithAiDiagnostics('/api/opportunities/analyze', () => generateStructuredJSON('sys', 'prompt'))
    ).rejects.toThrow('AI generation failed: invalid model response.');
    log = parseSingleFailureLog(errorSpy);
    expect(log.category).toBe('empty_response');
    expect(log.attemptCount).toBe(1);

    // 4. json_parse
    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent.mockResolvedValueOnce({ text: '{"broken": ' });
    await expect(
      runWithAiDiagnostics('/api/opportunities/analyze', () => generateStructuredJSON('sys', 'prompt'))
    ).rejects.toThrow('AI generation failed: invalid model response.');
    log = parseSingleFailureLog(errorSpy);
    expect(log.category).toBe('json_parse');
    expect(log.attemptCount).toBe(1);

    // 5. cancelled
    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    const ac = new AbortController();
    ac.abort();
    await expect(
      runWithAiDiagnostics('/api/discover', () => generateStructuredJSON('sys', 'prompt', 5000, ac.signal))
    ).rejects.toThrow('AI generation failed: request cancelled.');
    log = parseSingleFailureLog(errorSpy);
    expect(log.category).toBe('cancelled');
    expect(log.attemptCount).toBe(0);
    expect(log.timeout).toBe(false);

    // 6. timeout
    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    vi.useFakeTimers();
    mockGenerateContent.mockImplementation(() => new Promise(() => {}));
    const timeoutPromise = runWithAiDiagnostics('/api/select-career', () =>
      generateStructuredJSON('sys', 'prompt', 40)
    );
    const timeoutAssertion = expect(timeoutPromise).rejects.toThrow('AI generation failed: request timed out.');
    await vi.advanceTimersByTimeAsync(80);
    await timeoutAssertion;
    vi.useRealTimers();
    log = parseSingleFailureLog(errorSpy);
    expect(log.category).toBe('timeout');
    expect(log.timeout).toBe(true);
    expect(log.attemptCount).toBe(2);

    // 7. unknown
    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent.mockRejectedValueOnce(new Error('opaque_unclassified_failure'));
    await expect(
      runWithAiDiagnostics('/api/discover', () => generateStructuredJSON('sys', 'prompt'))
    ).rejects.toThrow('AI generation failed: request rejected.');
    log = parseSingleFailureLog(errorSpy);
    expect(log.category).toBe('unknown');
    expect(log.attemptCount).toBe(1);
    expect(log.providerStatus).toBeNull();
  });

  it('validates schema and logs once at both generateValidatedJSON and supervisor service', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const schema = z.object({ count: z.number().int().min(1) });

    mockGenerateContent.mockResolvedValue({ text: '{"count": "not-a-number"}' });
    await expect(
      runWithAiDiagnostics('/api/learning/quiz', () => generateValidatedJSON('sys', 'prompt', schema))
    ).rejects.toThrow('AI returned an invalid response structure. Please try again.');

    const validatedLog = parseSingleFailureLog(errorSpy);
    expect(validatedLog.category).toBe('schema_validation');
    expect(validatedLog.endpoint).toBe('/api/learning/quiz');
    expect(validatedLog.attemptCount).toBe(2);
    expect(validatedLog.issueCodes).toEqual(['invalid_type']);

    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({ reply: '', routedRole: 123 }),
    });
    const mem = createEmptyMemory('diag-sup');
    await expect(
      runWithAiDiagnostics('/api/supervisor', () => runSupervisor(mem, 'Help me plan'))
    ).rejects.toThrow('AI Supervisor returned an invalid response structure. Please try again.');

    const supLog = parseSingleFailureLog(errorSpy);
    expect(supLog.category).toBe('schema_validation');
    expect(supLog.endpoint).toBe('/api/supervisor');
    expect(supLog.attemptCount).toBe(2);
    expect(supLog.issueCodes.length).toBeGreaterThan(0);
    expect(supLog.fields).toContain('reply');
    expect(supLog.fields).toContain('routedRole');

    errorSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent.mockResolvedValue({ text: '{"recommendations": []}' });
    await expect(generateCareerRecommendations(mem)).rejects.toThrow(
      'AI returned an invalid career recommendations structure.'
    );
    const recLog = parseSingleFailureLog(errorSpy);
    expect(recLog.category).toBe('schema_validation');
    expect(recLog.endpoint).toBe('/api/discover');
    expect(recLog.attemptCount).toBe(2);
    expect(recLog.fields).toEqual(['recommendations']);
  });

  it('does not log when a transient retry succeeds, and logs once when retries fail', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    mockGenerateContent
      .mockRejectedValueOnce(Object.assign(new Error('503'), { status: 503 }))
      .mockResolvedValueOnce({ text: '{"ok": true}' });

    const res = await runWithAiDiagnostics('/api/discover', () =>
      generateStructuredJSON<{ ok: boolean }>('sys', 'prompt')
    );
    expect(res.ok).toBe(true);
    expect(errorSpy).not.toHaveBeenCalled();

    mockGenerateContent.mockReset();
    mockGenerateContent.mockRejectedValue(Object.assign(new Error('429'), { status: 429 }));

    await expect(
      runWithAiDiagnostics('/api/discover', () => generateStructuredJSON('sys', 'prompt'))
    ).rejects.toThrow('AI generation failed: provider rate limit exceeded.');

    const log = parseSingleFailureLog(errorSpy);
    expect(log.category).toBe('provider_http');
    expect(log.providerStatus).toBe(429);
    expect(log.attemptCount).toBe(2);
  });

  it('bounds provider status, issue codes, and endpoints, and redacts sensitive fields', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Out-of-bounds status and unknown endpoint
    mockGenerateContent.mockRejectedValueOnce(
      Object.assign(new Error('SENSITIVE_ERROR_TEXT_LEAK'), {
        status: 9999,
        code: 'ARBITRARY_SECRET_CODE',
      })
    );

    await expect(
      runWithAiDiagnostics('https://untrusted.example/custom', () =>
        generateStructuredJSON('SECRET_SYSTEM_PROMPT', 'SECRET_USER_PROMPT')
      )
    ).rejects.toThrow('AI generation failed: request rejected.');

    const rawLog = errorSpy.mock.calls[0]?.[0] as string;
    const log = JSON.parse(rawLog) as GeminiFailureLog;
    expect(log.endpoint).toBe('internal');
    expect(log.providerStatus).toBeNull();
    expect(rawLog).not.toContain('SENSITIVE_ERROR_TEXT_LEAK');
    expect(rawLog).not.toContain('ARBITRARY_SECRET_CODE');
    expect(rawLog).not.toContain('SECRET_SYSTEM_PROMPT');
    expect(rawLog).not.toContain('SECRET_USER_PROMPT');
    expect(rawLog).not.toContain('secret-google-api-key-value');
    expect(rawLog).not.toContain('untrusted.example');

    // Bounded issue codes, sanitized issue descriptors, and arbitrary issue sanitization
    errorSpy.mockClear();
    const manyIssues = Array.from({ length: 25 }, (_, idx) => ({
      code: idx === 0 ? 'custom_secret_code_from_error' : idx === 2 ? 'too_small' : 'invalid_type',
      path: idx === 2 ? ['proposedChanges', 'dailyMinutes'] : ['secretField', idx],
      expected: idx === 0 ? 'SECRET_EXPECTED_TYPE' : 'number',
      minimum: idx === 2 ? 10 : idx === 0 ? Infinity : undefined,
      maximum: idx === 0 ? 'NOT_A_NUMBER' : undefined,
      message: 'SECRET_ZOD_MESSAGE',
      received: 'SECRET_RECEIVED_VALUE',
      input: 'SECRET_RAW_INPUT',
    }));
    logSchemaValidationFailure(manyIssues);

    const schemaRaw = errorSpy.mock.calls[0]?.[0] as string;
    const schemaLog = JSON.parse(schemaRaw) as GeminiFailureLog;
    expect(schemaLog.issueCodes).toHaveLength(10);
    expect(schemaLog.issueCodes[0]).toBe('unknown_issue');
    expect(schemaLog.issueCodes[1]).toBe('invalid_type');
    expect(schemaLog.issues).toHaveLength(10);
    expect(schemaLog.issues?.[0]).toEqual({
      field: 'unknown_field',
      code: 'unknown_issue',
    });
    expect(schemaLog.issues?.[2]).toEqual({
      field: 'proposedChanges.dailyMinutes',
      code: 'too_small',
      expected: 'number',
      min: 10,
    });
    expect(schemaRaw).not.toContain('custom_secret_code_from_error');
    expect(schemaRaw).not.toContain('SECRET_EXPECTED_TYPE');
    expect(schemaRaw).not.toContain('NOT_A_NUMBER');
    expect(schemaRaw).not.toContain('secretField');
    expect(schemaRaw).not.toContain('SECRET_ZOD_MESSAGE');
    expect(schemaRaw).not.toContain('SECRET_RECEIVED_VALUE');
    expect(schemaRaw).not.toContain('SECRET_RAW_INPUT');
  });

  it('isolates parallel requests with distinct correlation IDs and contexts', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    mockGenerateContent
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            setTimeout(() => reject(Object.assign(new Error('rate limit'), { status: 429 })), 20);
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            setTimeout(() => resolve({ text: 'not-json' }), 5);
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            setTimeout(() => reject(Object.assign(new Error('rate limit'), { status: 429 })), 10);
          })
      );

    const reqA = runWithAiDiagnostics('/api/discover', () =>
      generateStructuredJSON('sysA', 'promptA')
    ).catch((e: Error) => e);
    const reqB = runWithAiDiagnostics('/api/supervisor', () =>
      generateStructuredJSON('sysB', 'promptB')
    ).catch((e: Error) => e);

    await Promise.all([reqA, reqB]);

    expect(errorSpy).toHaveBeenCalledTimes(2);
    const logs = errorSpy.mock.calls.map((c) => JSON.parse(c[0] as string) as GeminiFailureLog);
    const logA = logs.find((l) => l.endpoint === '/api/discover');
    const logB = logs.find((l) => l.endpoint === '/api/supervisor');

    expect(logA).toBeDefined();
    expect(logB).toBeDefined();
    expect(logA!.correlationId).toMatch(UUID_REGEX);
    expect(logB!.correlationId).toMatch(UUID_REGEX);
    expect(logA!.correlationId).not.toBe(logB!.correlationId);
    expect(logA!.category).toBe('provider_http');
    expect(logA!.providerStatus).toBe(429);
    expect(logA!.attemptCount).toBe(2);
    expect(logB!.category).toBe('json_parse');
    expect(logB!.providerStatus).toBeNull();
    expect(logB!.attemptCount).toBe(1);
  });

  it('logs sanitized constraint descriptors (field, code, expected, min, max) in both failure and recovered logs without leaking user values', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mem = createEmptyMemory('diag-constraints');

    // Failure case: Zod-defined min/max and expected type constraints on allowlisted supervisor fields
    mockGenerateContent.mockResolvedValue({
      text: JSON.stringify({
        reply: '',
        routedRole: 'Weekly Planning',
        nextBestAction: 'Focus',
        proposedChanges: {
          dailyMinutes: 9999,
        },
      }),
    });

    await expect(
      runWithAiDiagnostics('/api/supervisor', () => runSupervisor(mem, 'SECRET_STUDENT_PROMPT'))
    ).rejects.toThrow('AI Supervisor returned an invalid response structure. Please try again.');

    const failRaw = errorSpy.mock.calls[0]?.[0] as string;
    const failLog = parseSingleFailureLog(errorSpy);
    expect(failLog.category).toBe('schema_validation');
    expect(failLog.issues).toEqual([
      { field: 'reply', code: 'too_small', min: 1 },
      { field: 'proposedChanges.dailyMinutes', code: 'too_big', max: 600 },
    ]);
    expect(failRaw).not.toContain('9999');
    expect(failRaw).not.toContain('SECRET_STUDENT_PROMPT');

    // Recovered case: attempt 1 has schema constraint issue (min: 10), attempt 2 succeeds
    errorSpy.mockClear();
    warnSpy.mockClear();
    mockGenerateContent.mockReset();
    mockGenerateContent
      .mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Adjusted',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Study',
          proposedChanges: {
            dailyMinutes: 5,
          },
        }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({
          reply: 'Adjusted to 30m',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Study',
          proposedChanges: {
            dailyMinutes: 30,
          },
        }),
      });

    const recovered = await runWithAiDiagnostics('/api/supervisor', () =>
      runSupervisor(mem, 'SECRET_RECOVER_PROMPT')
    );
    expect(recovered.proposedChanges?.dailyMinutes).toBe(30);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);

    const warnRaw = warnSpy.mock.calls[0]?.[0] as string;
    const warnLog = JSON.parse(warnRaw) as GeminiSchemaRecoveredLog;
    expect(warnLog.event).toBe('gemini_schema_recovered');
    expect(warnLog.endpoint).toBe('/api/supervisor');
    expect(warnLog.attemptCount).toBe(2);
    expect(warnLog.issueCodes).toEqual(['too_small']);
    expect(warnLog.fields).toEqual(['proposedChanges.dailyMinutes']);
    expect(warnLog.issues).toEqual([
      { field: 'proposedChanges.dailyMinutes', code: 'too_small', min: 10 },
    ]);
    expect(warnRaw).not.toContain('SECRET_RECOVER_PROMPT');
  });

  it('includes first failure safe descriptors when schema issue is followed by a provider error on retry', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mem = createEmptyMemory('diag-schema-then-provider');

    mockGenerateContent
      .mockResolvedValueOnce({
        text: JSON.stringify({
          reply: '',
          routedRole: 'Weekly Planning',
          nextBestAction: 'Focus',
          proposedChanges: {
            dailyMinutes: 5,
          },
        }),
      })
      .mockRejectedValueOnce(Object.assign(new Error('SECRET_UPSTREAM_FAILURE'), { status: 400 }));

    await expect(
      runWithAiDiagnostics('/api/supervisor', () => runSupervisor(mem, 'SECRET_USER_INPUT'))
    ).rejects.toThrow('AI generation failed: request rejected by provider.');

    expect(warnSpy).not.toHaveBeenCalled();
    const raw = errorSpy.mock.calls[0]?.[0] as string;
    const log = parseSingleFailureLog(errorSpy);
    expect(log.category).toBe('provider_http');
    expect(log.providerStatus).toBe(400);
    expect(log.attemptCount).toBe(2);
    expect(log.issueCodes).toEqual(['too_small', 'too_small']);
    expect(log.fields).toEqual(['reply', 'proposedChanges.dailyMinutes']);
    expect(log.issues).toEqual([
      { field: 'reply', code: 'too_small', min: 1 },
      { field: 'proposedChanges.dailyMinutes', code: 'too_small', min: 10 },
    ]);
    expect(raw).not.toContain('SECRET_UPSTREAM_FAILURE');
    expect(raw).not.toContain('SECRET_USER_INPUT');
  });
});
