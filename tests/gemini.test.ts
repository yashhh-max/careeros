import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { z } from 'zod';
import {
  sanitizeModelJSON,
  generateStructuredJSON,
  generateValidatedJSON,
  checkGeminiHealth,
} from '../server/services/gemini';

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

describe('gemini.ts service & sanitizer', () => {
  const origKey = process.env.GOOGLE_API_KEY;

  beforeEach(() => {
    process.env.GOOGLE_API_KEY = 'test-key-for-unit-tests';
    mockGenerateContent.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    process.env.GOOGLE_API_KEY = origKey;
  });

  it('sanitizeModelJSON strips markdown fences and preserves string literals', () => {
    const input = '```json\n{"msg":"value: undefined","count": undefined}\n```';
    const parsed = JSON.parse(sanitizeModelJSON(input));
    expect(parsed.msg).toBe('value: undefined');
    expect(parsed.count).toBeNull();
  });

  it('generateStructuredJSON parses valid response with a single request and passes abortSignal', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: '{"ok": true}' });
    const res = await generateStructuredJSON<{ ok: boolean }>('sys', 'prompt');
    expect(res.ok).toBe(true);
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    const callArg = mockGenerateContent.mock.calls[0][0] as { config?: { abortSignal?: AbortSignal } };
    expect(callArg.config?.abortSignal).toBeInstanceOf(AbortSignal);
  });

  it('generateStructuredJSON retries once on transient 5xx/429/network errors and succeeds', async () => {
    mockGenerateContent
      .mockRejectedValueOnce(new Error('Transient 503'))
      .mockResolvedValueOnce({ text: '{"recovered": true}' });
    const res = await generateStructuredJSON<{ recovered: boolean }>('sys', 'prompt');
    expect(res.recovered).toBe(true);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);

    mockGenerateContent.mockReset();
    mockGenerateContent
      .mockRejectedValueOnce(Object.assign(new Error('Rate limit raw provider detail'), { status: 429 }))
      .mockResolvedValueOnce({ text: '{"recovered": true}' });
    const res429 = await generateStructuredJSON<{ recovered: boolean }>('sys', 'prompt');
    expect(res429.recovered).toBe(true);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);

    mockGenerateContent.mockReset();
    mockGenerateContent
      .mockRejectedValueOnce(Object.assign(new Error('socket reset'), { code: 'ECONNRESET' }))
      .mockResolvedValueOnce({ text: '{"recovered": true}' });
    const resNet = await generateStructuredJSON<{ recovered: boolean }>('sys', 'prompt');
    expect(resNet.recovered).toBe(true);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  });

  it('generateStructuredJSON does not retry permanent 4xx errors or invalid model responses and hides raw provider text', async () => {
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    mockGenerateContent.mockRejectedValueOnce(
      Object.assign(new Error('SECRET_RAW_PROVIDER_TEXT_400'), { status: 400 })
    );
    await expect(generateStructuredJSON('sys', 'prompt')).rejects.toThrow('AI generation failed: request rejected by provider.');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
    expect(clearTimeoutSpy).toHaveBeenCalled();

    mockGenerateContent.mockReset();
    mockGenerateContent.mockResolvedValueOnce({ text: 'not valid json {{{' });
    await expect(generateStructuredJSON('sys', 'prompt')).rejects.toThrow('AI generation failed: invalid model response.');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('generateStructuredJSON throws friendly error on empty response without retrying', async () => {
    mockGenerateContent.mockResolvedValue({ text: '' });
    await expect(generateStructuredJSON('sys', 'prompt')).rejects.toThrow('AI generation failed: invalid model response.');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('generateStructuredJSON cancels immediately on pre-aborted or in-flight AbortSignal without retrying', async () => {
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(generateStructuredJSON('sys', 'prompt', 5000, preAborted.signal)).rejects.toThrow(
      'AI generation failed: request cancelled.'
    );
    expect(mockGenerateContent).not.toHaveBeenCalled();

    const inFlight = new AbortController();
    mockGenerateContent.mockImplementationOnce(
      ({ config }: { config?: { abortSignal?: AbortSignal } }) =>
        new Promise((_resolve, reject) => {
          config?.abortSignal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        })
    );
    const pending = generateStructuredJSON('sys', 'prompt', 5000, inFlight.signal);
    inFlight.abort();
    await expect(pending).rejects.toThrow('AI generation failed: request cancelled.');
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('generateStructuredJSON enforces request deadline timeout, cleans up timers, and supports transient timeout recovery', async () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');

    // Attempt 1 hangs and times out; Attempt 2 succeeds
    mockGenerateContent
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({ text: '{"afterTimeout": true}' });

    const recoverPromise = generateStructuredJSON<{ afterTimeout: boolean }>('sys', 'prompt', 50);
    await vi.advanceTimersByTimeAsync(50);
    await expect(recoverPromise).resolves.toEqual({ afterTimeout: true });
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(clearTimeoutSpy).toHaveBeenCalledTimes(2);

    // Persistent timeout fails cleanly after bounded retry
    mockGenerateContent.mockReset();
    mockGenerateContent.mockImplementation(() => new Promise(() => {}));
    const timeoutPromise = generateStructuredJSON('sys', 'prompt', 40);
    const assertion = expect(timeoutPromise).rejects.toThrow('AI generation failed: request timed out.');
    await vi.advanceTimersByTimeAsync(80);
    await assertion;
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  });

  it('generateValidatedJSON shares attempt parsing/sanitation and retries once with corrective feedback on schema mismatch', async () => {
    const schema = z.object({
      name: z.string().min(1),
      note: z.string().nullable(),
    });

    mockGenerateContent
      .mockResolvedValueOnce({ text: '```json\n{"name":"","note": undefined}\n```' })
      .mockResolvedValueOnce({ text: '```json\n{"name":"Ada","note": undefined}\n```' });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await generateValidatedJSON('sys-inst', 'base-prompt', schema);

    expect(res).toEqual({ name: 'Ada', note: null });
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);

    const firstCall = mockGenerateContent.mock.calls[0][0] as {
      contents: string;
      config: {
        systemInstruction: string;
        responseMimeType: string;
        temperature: number;
        abortSignal: AbortSignal;
      };
    };
    const secondCall = mockGenerateContent.mock.calls[1][0] as {
      contents: string;
      config: {
        systemInstruction: string;
        responseMimeType: string;
        temperature: number;
        abortSignal: AbortSignal;
      };
    };

    expect(firstCall.contents).toBe('base-prompt');
    expect(firstCall.config.systemInstruction).toBe('sys-inst');
    expect(firstCall.config.responseMimeType).toBe('application/json');
    expect(firstCall.config.temperature).toBe(0.4);
    expect(firstCall.config.abortSignal).toBeInstanceOf(AbortSignal);

    expect(secondCall.contents).toContain('base-prompt');
    expect(secondCall.contents).toContain('[SCHEMA CORRECTION REQUIRED]');
    expect(secondCall.config.abortSignal).toBeInstanceOf(AbortSignal);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('checkGeminiHealth returns ok: true when model responds', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: 'OK' });
    const health = await checkGeminiHealth();
    expect(health.ok).toBe(true);
  });

  it('checkGeminiHealth returns ok: false without leaking raw provider error text', async () => {
    mockGenerateContent.mockRejectedValueOnce(new Error('RAW_PROVIDER_SECRET_DETAIL'));
    const health = await checkGeminiHealth();
    expect(health.ok).toBe(false);
    expect(health.error).toBe('Gemini health check failed.');
    expect(health.error).not.toContain('RAW_PROVIDER_SECRET_DETAIL');
  });

  it('checkGeminiHealth returns ok: false when API key is missing', async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const health = await checkGeminiHealth();
    expect(health.ok).toBe(false);
    expect(health.error).toContain('not configured');
  });
});
