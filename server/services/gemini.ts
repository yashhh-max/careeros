import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

const MODEL_ID = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const MAX_ATTEMPTS = 2;

class MissingApiKeyError extends Error {}
class RequestCancelledError extends Error {}
class RequestTimeoutError extends Error {}
class InvalidModelResponseError extends Error {}

const TRANSIENT_NETWORK_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ECONNABORTED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function getClient(): GoogleGenAI {
  const apiKey = process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new MissingApiKeyError('Gemini API key is not configured on the server (GOOGLE_API_KEY).');
  }
  return new GoogleGenAI({ apiKey });
}

function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as {
    status?: unknown;
    statusCode?: unknown;
    response?: { status?: unknown };
    cause?: { status?: unknown };
  };
  for (const s of [e.status, e.statusCode, e.response?.status, e.cause?.status]) {
    if (typeof s === 'number' && Number.isInteger(s)) return s;
  }
  return undefined;
}

function getErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { code?: unknown; cause?: { code?: unknown } };
  for (const c of [e.code, e.cause?.code]) {
    if (typeof c === 'string' && c.trim()) return c.trim().toUpperCase();
  }
  return undefined;
}

function isTransientError(err: unknown): boolean {
  if (err instanceof RequestTimeoutError) return true;
  if (
    err instanceof MissingApiKeyError ||
    err instanceof RequestCancelledError ||
    err instanceof InvalidModelResponseError ||
    err instanceof SyntaxError
  ) {
    return false;
  }

  const status = getErrorStatus(err);
  if (status !== undefined) {
    return status === 408 || status === 429 || (status >= 500 && status < 600);
  }

  const code = getErrorCode(err);
  if (code && TRANSIENT_NETWORK_CODES.has(code)) return true;

  const msg = err instanceof Error ? err.message : '';
  if (!msg || /\b(400|401|403|404|422)\b/.test(msg)) return false;

  return (
    /\b(408|429|5\d\d)\b/.test(msg) ||
    /\b(timeout|timed out|socket hang up|network error|fetch failed|rate limit|too many requests|resource_exhausted|unavailable)\b/i.test(
      msg
    )
  );
}

function toSafeGenerationError(err: unknown, cancelled: boolean): Error {
  if (cancelled || err instanceof RequestCancelledError) {
    return new Error('AI generation failed: request cancelled.');
  }
  if (err instanceof RequestTimeoutError) {
    return new Error('AI generation failed: request timed out.');
  }
  if (err instanceof MissingApiKeyError) {
    return new Error('AI generation failed: Gemini API key is not configured.');
  }
  if (err instanceof InvalidModelResponseError || err instanceof SyntaxError) {
    return new Error('AI generation failed: invalid model response.');
  }

  const status = getErrorStatus(err);
  if (status === 429) return new Error('AI generation failed: provider rate limit exceeded.');
  if (status !== undefined && status >= 500 && status < 600) {
    return new Error('AI generation failed: upstream service unavailable.');
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return new Error('AI generation failed: request rejected by provider.');
  }
  if (isTransientError(err)) {
    return new Error('AI generation failed: upstream service unavailable.');
  }
  return new Error('AI generation failed: request rejected.');
}

async function runWithAbortAndTimeout<T>(
  fn: (abortSignal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  defaultTimeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw new RequestCancelledError();
  }

  const effectiveTimeoutMs =
    Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : defaultTimeoutMs;
  const controller = new AbortController();
  let cancelled = false;
  let onControllerAbort: (() => void) | undefined;

  const onExternalAbort = () => {
    cancelled = true;
    controller.abort(signal?.reason);
  };
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = setTimeout(() => {
    controller.abort(new RequestTimeoutError());
  }, effectiveTimeoutMs);

  try {
    const abortPromise = new Promise<never>((_resolve, reject) => {
      onControllerAbort = () => {
        reject(cancelled || signal?.aborted ? new RequestCancelledError() : new RequestTimeoutError());
      };
      if (controller.signal.aborted) {
        onControllerAbort();
        return;
      }
      controller.signal.addEventListener('abort', onControllerAbort, { once: true });
    });

    const taskPromise = fn(controller.signal);
    taskPromise.catch(() => {});
    return await Promise.race([taskPromise, abortPromise]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
    if (onControllerAbort) {
      controller.signal.removeEventListener('abort', onControllerAbort);
    }
  }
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
  timeoutMs = 25000,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    throw toSafeGenerationError(new RequestCancelledError(), true);
  }

  let ai: GoogleGenAI;
  try {
    ai = getClient();
  } catch (err) {
    throw toSafeGenerationError(err, false);
  }

  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await runWithAbortAndTimeout(
        (abortSignal) =>
          ai.models.generateContent({
            model: MODEL_ID,
            contents: userPrompt,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              temperature: 0.4,
              abortSignal,
            },
          }),
        timeoutMs,
        25000,
        signal
      );

      const text = response?.text;
      if (typeof text !== 'string' || !text.trim()) {
        throw new InvalidModelResponseError();
      }
      return JSON.parse(sanitizeModelJSON(text)) as T;
    } catch (err) {
      lastError = err;
      if (signal?.aborted || err instanceof RequestCancelledError) {
        throw toSafeGenerationError(err, true);
      }
      if (attempt >= MAX_ATTEMPTS || !isTransientError(err)) {
        break;
      }
    }
  }

  throw toSafeGenerationError(lastError, false);
}

export async function generateValidatedJSON<T>(
  systemInstruction: string,
  userPrompt: string,
  schema: z.ZodType<T>,
  timeoutMs = 25000,
  signal?: AbortSignal
): Promise<T> {
  const raw = await generateStructuredJSON<unknown>(systemInstruction, userPrompt, timeoutMs, signal);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('AI returned an invalid response structure. Please try again.');
  }
  return parsed.data;
}

export async function checkGeminiHealth(
  timeoutMs = 10000,
  signal?: AbortSignal
): Promise<{ ok: boolean; model: string; error?: string }> {
  let ai: GoogleGenAI;
  try {
    ai = getClient();
  } catch {
    return {
      ok: false,
      model: MODEL_ID,
      error: 'Gemini API key is not configured on the server.',
    };
  }

  if (signal?.aborted) {
    return { ok: false, model: MODEL_ID, error: 'Gemini health check cancelled.' };
  }

  try {
    const res = await runWithAbortAndTimeout(
      (abortSignal) =>
        ai.models.generateContent({
          model: MODEL_ID,
          contents: 'Reply with OK',
          config: { abortSignal },
        }),
      timeoutMs,
      10000,
      signal
    );
    return { ok: Boolean(res?.text), model: MODEL_ID };
  } catch {
    return {
      ok: false,
      model: MODEL_ID,
      error: 'Gemini health check failed.',
    };
  }
}
