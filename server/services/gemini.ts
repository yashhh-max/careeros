import { GoogleGenAI } from '@google/genai';

const MODEL_ID = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Gemini API key is not configured on the server (GOOGLE_API_KEY).');
  }
  return new GoogleGenAI({ apiKey });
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
      const cleaned = text
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .replace(/:\s*undefined\b/g, ': null');
      return JSON.parse(cleaned) as T;
    } catch (err) {
      lastError = err;
      if (attempt === 2) break;
    }
  }

  const msg = lastError instanceof Error ? lastError.message : 'Unknown Gemini API error';
  throw new Error(`AI generation failed: ${msg}`);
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
