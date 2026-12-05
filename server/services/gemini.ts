import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  SAFE_ZOD_ISSUE_CODES,
  sanitizeSchemaIssues,
  type SanitizedSchemaIssue,
} from './aiContracts.js';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

/**
 * Resolved lazily (not at module load) because `dotenv.config()` runs in the
 * server entrypoint's module body, which is evaluated after its imports.
 * Reading `process.env` here guarantees `.env` overrides are honoured.
 */
export function resolveModelId(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}
const MAX_ATTEMPTS = 2;
const MAX_DIAGNOSTIC_ISSUE_CODES = 10;

export const ALLOWED_DIAGNOSTIC_ENDPOINTS = [
  '/api/discover',
  '/api/select-career',
  '/api/learning/quiz',
  '/api/opportunities/analyze',
  '/api/profile/ai',
  '/api/jobs/analyze',
  '/api/supervisor',
  'internal',
] as const;

export type DiagnosticEndpoint = (typeof ALLOWED_DIAGNOSTIC_ENDPOINTS)[number];

const ALLOWED_ENDPOINT_SET = new Set<string>(ALLOWED_DIAGNOSTIC_ENDPOINTS);

export const GEMINI_ERROR_CATEGORIES = [
  'provider_http',
  'timeout',
  'cancelled',
  'network',
  'empty_response',
  'json_parse',
  'schema_validation',
  'configuration',
  'unknown',
] as const;

export type GeminiErrorCategory = (typeof GEMINI_ERROR_CATEGORIES)[number];

export interface GeminiDiagnosticsContext {
  correlationId: string;
  endpoint: DiagnosticEndpoint;
  startTime: number;
  attemptCount: number;
  timedOut: boolean;
  providerStatus: number | null;
  logged: boolean;
}

export interface GeminiFailureLog {
  event: 'gemini_request_failed';
  correlationId: string;
  endpoint: DiagnosticEndpoint;
  category: GeminiErrorCategory;
  attemptCount: number;
  durationMs: number;
  timeout: boolean;
  providerStatus: number | null;
  issueCodes: string[];
  fields?: string[];
  issues?: SanitizedSchemaIssue[];
}

export interface GeminiSchemaRecoveredLog {
  event: 'gemini_schema_recovered';
  correlationId: string;
  endpoint: DiagnosticEndpoint;
  attemptCount: number;
  durationMs: number;
  issueCodes: string[];
  fields: string[];
  issues: SanitizedSchemaIssue[];
}

const diagnosticsStorage = new AsyncLocalStorage<GeminiDiagnosticsContext>();

function normalizeEndpoint(endpoint: string): DiagnosticEndpoint {
  return ALLOWED_ENDPOINT_SET.has(endpoint) ? (endpoint as DiagnosticEndpoint) : 'internal';
}

function createDiagnosticsContext(endpoint: DiagnosticEndpoint | string): GeminiDiagnosticsContext {
  return {
    correlationId: randomUUID(),
    endpoint: normalizeEndpoint(endpoint),
    startTime: Date.now(),
    attemptCount: 0,
    timedOut: false,
    providerStatus: null,
    logged: false,
  };
}

export function runWithAiDiagnostics<T>(endpoint: DiagnosticEndpoint | string, fn: () => Promise<T>): Promise<T> {
  return diagnosticsStorage.run(createDiagnosticsContext(endpoint), fn);
}

export function ensureAiDiagnosticsContext<T>(
  endpoint: DiagnosticEndpoint | string,
  fn: () => Promise<T>
): Promise<T> {
  if (diagnosticsStorage.getStore()) {
    return fn();
  }
  return runWithAiDiagnostics(endpoint, fn);
}

export function getAiDiagnosticsContext(): GeminiDiagnosticsContext | undefined {
  return diagnosticsStorage.getStore();
}

function extractSafeIssueCodes(issues: readonly { code?: unknown }[] | undefined): string[] {
  if (!Array.isArray(issues) || issues.length === 0) return [];
  const codes: string[] = [];
  for (const issue of issues) {
    if (codes.length >= MAX_DIAGNOSTIC_ISSUE_CODES) break;
    const rawCode = typeof issue?.code === 'string' ? issue.code : '';
    codes.push(SAFE_ZOD_ISSUE_CODES.has(rawCode) ? rawCode : 'unknown_issue');
  }
  return codes;
}

function emitFailureLog(
  ctx: GeminiDiagnosticsContext,
  category: GeminiErrorCategory,
  issueCodes: string[] = [],
  fields?: string[],
  issues?: SanitizedSchemaIssue[]
): void {
  if (ctx.logged) return;
  ctx.logged = true;

  const boundedStatus =
    ctx.providerStatus !== null &&
    Number.isInteger(ctx.providerStatus) &&
    ctx.providerStatus >= 100 &&
    ctx.providerStatus <= 599
      ? ctx.providerStatus
      : null;

  const boundedIssues =
    issues && issues.length > 0 ? issues.slice(0, MAX_DIAGNOSTIC_ISSUE_CODES) : undefined;

  const payload: GeminiFailureLog = {
    event: 'gemini_request_failed',
    correlationId: ctx.correlationId,
    endpoint: ctx.endpoint,
    category,
    attemptCount: Math.max(0, Math.min(MAX_ATTEMPTS, ctx.attemptCount)),
    durationMs: Math.max(0, Date.now() - ctx.startTime),
    timeout: Boolean(ctx.timedOut),
    providerStatus: boundedStatus,
    issueCodes: issueCodes.slice(0, MAX_DIAGNOSTIC_ISSUE_CODES),
    ...(fields && fields.length > 0 ? { fields: fields.slice(0, MAX_DIAGNOSTIC_ISSUE_CODES) } : {}),
    ...(boundedIssues ? { issues: boundedIssues } : {}),
  };

  console.error(JSON.stringify(payload));
}

function emitSchemaRecoveredLog(
  ctx: GeminiDiagnosticsContext,
  issueCodes: string[],
  fields: string[],
  issues: SanitizedSchemaIssue[]
): void {
  const payload: GeminiSchemaRecoveredLog = {
    event: 'gemini_schema_recovered',
    correlationId: ctx.correlationId,
    endpoint: ctx.endpoint,
    attemptCount: Math.max(0, Math.min(MAX_ATTEMPTS, ctx.attemptCount)),
    durationMs: Math.max(0, Date.now() - ctx.startTime),
    issueCodes: issueCodes.slice(0, MAX_DIAGNOSTIC_ISSUE_CODES),
    fields: fields.slice(0, MAX_DIAGNOSTIC_ISSUE_CODES),
    issues: issues.slice(0, MAX_DIAGNOSTIC_ISSUE_CODES),
  };

  console.warn(JSON.stringify(payload));
}

export function logSchemaValidationFailure(
  issues:
    | readonly {
        code?: unknown;
        path?: readonly PropertyKey[];
        expected?: unknown;
        minimum?: unknown;
        maximum?: unknown;
      }[]
    | undefined
): void {
  const ctx = diagnosticsStorage.getStore() ?? createDiagnosticsContext('internal');
  const sanitized = sanitizeSchemaIssues(issues, MAX_DIAGNOSTIC_ISSUE_CODES);
  const issueCodes =
    sanitized.length > 0 ? sanitized.map((i) => i.code) : extractSafeIssueCodes(issues);
  const fields = sanitized.map((i) => i.field);
  emitFailureLog(ctx, 'schema_validation', issueCodes, fields, sanitized);
}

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
    if (typeof s === 'number' && Number.isInteger(s) && s >= 100 && s <= 599) return s;
  }
  return undefined;
}

export function classifyGeminiError(err: unknown, cancelled = false): GeminiErrorCategory {
  if (cancelled || err instanceof RequestCancelledError) {
    return 'cancelled';
  }
  if (err instanceof RequestTimeoutError) {
    return 'timeout';
  }
  if (err instanceof MissingApiKeyError) {
    return 'configuration';
  }
  if (err instanceof InvalidModelResponseError) {
    return 'empty_response';
  }
  if (err instanceof SyntaxError) {
    return 'json_parse';
  }
  const status = getErrorStatus(err);
  if (status !== undefined) {
    return 'provider_http';
  }
  const code = getErrorCode(err);
  if (code && TRANSIENT_NETWORK_CODES.has(code)) {
    return 'network';
  }
  const msg = err instanceof Error ? err.message : '';
  if (/\b(network error|fetch failed|socket hang up)\b/i.test(msg)) {
    return 'network';
  }
  if (/\b(timeout|timed out)\b/i.test(msg)) {
    return 'timeout';
  }
  return 'unknown';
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

/**
 * Executes a single structured-JSON provider attempt with timeout/abort
 * handling, empty-response validation, JSON sanitation, and parsing.
 */
async function executeJsonAttempt(
  ai: GoogleGenAI,
  systemInstruction: string,
  contents: string,
  timeoutMs: number,
  defaultTimeoutMs: number,
  signal?: AbortSignal
): Promise<unknown> {
  const response = await runWithAbortAndTimeout(
    (abortSignal) =>
      ai.models.generateContent({
        model: resolveModelId(),
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          temperature: 0.4,
          abortSignal,
        },
      }),
    timeoutMs,
    defaultTimeoutMs,
    signal
  );

  const text = response?.text;
  if (typeof text !== 'string' || !text.trim()) {
    throw new InvalidModelResponseError();
  }
  return JSON.parse(sanitizeModelJSON(text)) as unknown;
}

interface SchemaFailureSnapshot {
  issueCodes: string[];
  fields: string[];
  issues: SanitizedSchemaIssue[];
}

function initProviderClient(ctx: GeminiDiagnosticsContext, signal?: AbortSignal): GoogleGenAI {
  if (signal?.aborted) {
    emitFailureLog(ctx, 'cancelled');
    throw toSafeGenerationError(new RequestCancelledError(), true);
  }
  try {
    return getClient();
  } catch (err) {
    emitFailureLog(ctx, classifyGeminiError(err, false));
    throw toSafeGenerationError(err, false);
  }
}

function handleProviderAttemptError(
  err: unknown,
  ctx: GeminiDiagnosticsContext,
  attempt: number,
  signal?: AbortSignal,
  priorSchemaFailure?: SchemaFailureSnapshot
): boolean {
  ctx.providerStatus = getErrorStatus(err) ?? null;
  if (err instanceof RequestTimeoutError) {
    ctx.timedOut = true;
  }
  if (signal?.aborted || err instanceof RequestCancelledError) {
    emitFailureLog(
      ctx,
      'cancelled',
      priorSchemaFailure?.issueCodes,
      priorSchemaFailure?.fields,
      priorSchemaFailure?.issues
    );
    throw toSafeGenerationError(err, true);
  }
  return attempt < MAX_ATTEMPTS && isTransientError(err);
}

function throwFinalGenerationError(
  ctx: GeminiDiagnosticsContext,
  lastError: unknown,
  priorSchemaFailure?: SchemaFailureSnapshot
): never {
  const category = classifyGeminiError(lastError, false);
  if (category === 'timeout') {
    ctx.timedOut = true;
  }
  emitFailureLog(
    ctx,
    category,
    priorSchemaFailure?.issueCodes,
    priorSchemaFailure?.fields,
    priorSchemaFailure?.issues
  );
  throw toSafeGenerationError(lastError, false);
}

export async function generateStructuredJSON<T>(
  systemInstruction: string,
  userPrompt: string,
  timeoutMs = 25000,
  signal?: AbortSignal
): Promise<T> {
  return ensureAiDiagnosticsContext('internal', async () => {
    const ctx = diagnosticsStorage.getStore()!;
    const ai = initProviderClient(ctx, signal);

    let lastError: unknown;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      ctx.attemptCount = attempt;
      try {
        return (await executeJsonAttempt(
          ai,
          systemInstruction,
          userPrompt,
          timeoutMs,
          25000,
          signal
        )) as T;
      } catch (err) {
        lastError = err;
        if (!handleProviderAttemptError(err, ctx, attempt, signal)) {
          break;
        }
      }
    }

    throwFinalGenerationError(ctx, lastError);
  });
}

export interface GenerateValidatedOptions {
  timeoutMs?: number;
  signal?: AbortSignal;
  invalidStructureMessage?: string;
}

function buildCorrectiveFeedback(sanitizedIssues: SanitizedSchemaIssue[]): string {
  const lines = sanitizedIssues.map((issue) => {
    const parts = [`field: ${issue.field}`, `code: ${issue.code}`];
    if (issue.expected !== undefined) parts.push(`expected: ${issue.expected}`);
    if (issue.min !== undefined) parts.push(`min: ${issue.min}`);
    if (issue.max !== undefined) parts.push(`max: ${issue.max}`);
    return `- ${parts.join(', ')}`;
  });

  return [
    '[SCHEMA CORRECTION REQUIRED]',
    'Your previous JSON response failed strict schema validation. Regenerate the complete JSON response matching the exact contract.',
    'Sanitized validation issues:',
    ...lines,
    'Ensure all required fields are present, non-empty strings have length >= 1, arrays satisfy min/max item counts, enums match allowed values exactly, and no undefined values are used.',
  ].join('\n');
}

class SchemaValidationFailedError extends Error {}

function checkDeadlineOrAbort(
  ctx: GeminiDiagnosticsContext,
  deadlineAt: number,
  signal?: AbortSignal,
  priorSchemaFailure?: SchemaFailureSnapshot
): number {
  if (signal?.aborted) {
    emitFailureLog(
      ctx,
      'cancelled',
      priorSchemaFailure?.issueCodes,
      priorSchemaFailure?.fields,
      priorSchemaFailure?.issues
    );
    throw toSafeGenerationError(new RequestCancelledError(), true);
  }

  const remainingMs = deadlineAt - Date.now();
  if (remainingMs <= 0) {
    ctx.timedOut = true;
    emitFailureLog(
      ctx,
      'timeout',
      priorSchemaFailure?.issueCodes,
      priorSchemaFailure?.fields,
      priorSchemaFailure?.issues
    );
    throw toSafeGenerationError(new RequestTimeoutError(), false);
  }
  return remainingMs;
}

export async function generateValidatedJSON<T>(
  systemInstruction: string,
  userPrompt: string,
  schema: z.ZodType<T>,
  timeoutOrOptions: number | GenerateValidatedOptions = 25000,
  signalArg?: AbortSignal
): Promise<T> {
  const opts: GenerateValidatedOptions =
    typeof timeoutOrOptions === 'number'
      ? { timeoutMs: timeoutOrOptions, signal: signalArg }
      : timeoutOrOptions;
  const timeoutMs = opts.timeoutMs ?? 25000;
  const signal = opts.signal ?? signalArg;
  const invalidStructureMessage =
    opts.invalidStructureMessage || 'AI returned an invalid response structure. Please try again.';

  return ensureAiDiagnosticsContext('internal', async () => {
    const ctx = diagnosticsStorage.getStore()!;
    const ai = initProviderClient(ctx, signal);

    const effectiveTimeoutMs =
      Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : 25000;
    const deadlineAt = Date.now() + effectiveTimeoutMs;

    let priorSchemaFailure: SchemaFailureSnapshot | undefined;
    let correctiveFeedback: string | null = null;
    let lastError: unknown;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const remainingMs = checkDeadlineOrAbort(ctx, deadlineAt, signal, priorSchemaFailure);
      ctx.attemptCount = attempt;
      const attemptPrompt = correctiveFeedback
        ? `${userPrompt}\n\n${correctiveFeedback}`
        : userPrompt;

      try {
        const raw = await executeJsonAttempt(
          ai,
          systemInstruction,
          attemptPrompt,
          remainingMs,
          effectiveTimeoutMs,
          signal
        );
        const parsed = schema.safeParse(raw);
        if (parsed.success) {
          if (priorSchemaFailure) {
            emitSchemaRecoveredLog(
              ctx,
              priorSchemaFailure.issueCodes,
              priorSchemaFailure.fields,
              priorSchemaFailure.issues
            );
          }
          return parsed.data;
        }

        const sanitizedIssues = sanitizeSchemaIssues(parsed.error.issues, MAX_DIAGNOSTIC_ISSUE_CODES);
        const issueCodes = sanitizedIssues.map((i) => i.code);
        const fields = sanitizedIssues.map((i) => i.field);
        priorSchemaFailure = { issueCodes, fields, issues: sanitizedIssues };

        if (attempt < MAX_ATTEMPTS) {
          correctiveFeedback = buildCorrectiveFeedback(sanitizedIssues);
          continue;
        }

        emitFailureLog(ctx, 'schema_validation', issueCodes, fields, sanitizedIssues);
        throw new SchemaValidationFailedError(invalidStructureMessage);
      } catch (err) {
        if (err instanceof SchemaValidationFailedError) {
          throw new Error(err.message, { cause: err });
        }
        lastError = err;
        if (!handleProviderAttemptError(err, ctx, attempt, signal, priorSchemaFailure)) {
          break;
        }
      }
    }

    throwFinalGenerationError(ctx, lastError, priorSchemaFailure);
  });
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
      model: resolveModelId(),
      error: 'Gemini API key is not configured on the server.',
    };
  }

  if (signal?.aborted) {
    return { ok: false, model: resolveModelId(), error: 'Gemini health check cancelled.' };
  }

  try {
    const res = await runWithAbortAndTimeout(
      (abortSignal) =>
        ai.models.generateContent({
          model: resolveModelId(),
          contents: 'Reply with OK',
          config: { abortSignal },
        }),
      timeoutMs,
      10000,
      signal
    );
    return { ok: Boolean(res?.text), model: resolveModelId() };
  } catch {
    return {
      ok: false,
      model: resolveModelId(),
      error: 'Gemini health check failed.',
    };
  }
}
