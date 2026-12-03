import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

const MODEL_ID = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server (GOOGLE_API_KEY).');
  }
  return new GoogleGenAI({ apiKey });
}

/**
 * String-aware JSON sanitizer: strips markdown fences and replaces unquoted
 * `: undefined` tokens outside JSON string literals with `: null`.
 */
export function sanitizeModelJSON(raw: string): string {
  const stripped = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '');

  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ':' && /^\s*undefined\b/.test(stripped.slice(i + 1))) {
      const match = stripped.slice(i + 1).match(/^(\s*)undefined\b/);
      if (match) {
        out += `:${match[1]}null`;
        i += match[0].length;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

export async function generateStructuredJSON<T>(
  systemInstruction: string,
  userPrompt: string,
  timeoutMs = 25000
): Promise<T> {
  const ai = getClient();
  let lastError: unknown;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      const response = await ai.models.generateContent({
        model: MODEL_ID,
        contents: userPrompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          temperature: 0.4,
        },
      });

      clearTimeout(timer);
      const text = response.text;
      if (!text) {
        throw new Error('Empty response received from Gemini.');
      }
      const cleaned = sanitizeModelJSON(text);
      return JSON.parse(cleaned) as T;
    } catch (err) {
      lastError = err;
      if (attempt === 2) break;
    }
  }

  const msg = lastError instanceof Error ? lastError.message : 'Unknown Gemini API error';
  throw new Error(`AI generation failed: ${msg}`);
}

export async function generateValidatedJSON<T>(
  systemInstruction: string,
  userPrompt: string,
  schema: z.ZodType<T>,
  timeoutMs = 25000
): Promise<T> {
  const raw = await generateStructuredJSON<unknown>(systemInstruction, userPrompt, timeoutMs);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('AI returned an invalid response structure. Please try again.');
  }
  return parsed.data;
}

export async function checkGeminiHealth(): Promise<{ ok: boolean; model: string; error?: string }> {
  try {
    const ai = getClient();
    const res = await ai.models.generateContent({
      model: MODEL_ID,
      contents: 'Reply with OK',
    });
    return { ok: Boolean(res.text), model: MODEL_ID };
  } catch (err) {
    return {
      ok: false,
      model: MODEL_ID,
      error: err instanceof Error ? err.message : 'Gemini health check failed',
    };
  }
}
