import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sanitizeModelJSON, generateStructuredJSON, checkGeminiHealth } from '../server/services/gemini';

const mockGenerateContent = vi.fn();

vi.mock('@google/genai', () => ({
  GoogleGenAI: vi.fn(() => ({
    models: {
      generateContent: mockGenerateContent,
    },
  })),
}));

describe('gemini.ts service & sanitizer', () => {
  const origKey = process.env.GOOGLE_API_KEY;

  beforeEach(() => {
    process.env.GOOGLE_API_KEY = 'test-key-for-unit-tests';
    mockGenerateContent.mockReset();
  });

  afterEach(() => {
    process.env.GOOGLE_API_KEY = origKey;
  });

  it('sanitizeModelJSON strips markdown fences and preserves string literals', () => {
    const input = '```json\n{"msg":"value: undefined","count": undefined}\n```';
    const parsed = JSON.parse(sanitizeModelJSON(input));
    expect(parsed.msg).toBe('value: undefined');
    expect(parsed.count).toBeNull();
  });

  it('generateStructuredJSON parses valid response', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: '{"ok": true}' });
    const res = await generateStructuredJSON<{ ok: boolean }>('sys', 'prompt');
    expect(res.ok).toBe(true);
  });

  it('generateStructuredJSON retries once on transient error and succeeds', async () => {
    mockGenerateContent
      .mockRejectedValueOnce(new Error('Transient 503'))
      .mockResolvedValueOnce({ text: '{"recovered": true}' });
    const res = await generateStructuredJSON<{ recovered: boolean }>('sys', 'prompt');
    expect(res.recovered).toBe(true);
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
  });

  it('generateStructuredJSON throws friendly error on empty response', async () => {
    mockGenerateContent.mockResolvedValue({ text: '' });
    await expect(generateStructuredJSON('sys', 'prompt')).rejects.toThrow('AI generation failed');
  });

  it('checkGeminiHealth returns ok: true when model responds', async () => {
    mockGenerateContent.mockResolvedValueOnce({ text: 'OK' });
    const health = await checkGeminiHealth();
    expect(health.ok).toBe(true);
  });

  it('checkGeminiHealth returns ok: false when API key is missing', async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const health = await checkGeminiHealth();
    expect(health.ok).toBe(false);
    expect(health.error).toContain('not configured');
  });
});
