import { AI_LIMITS } from './schemas.js';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';

const GEMINI_DIAGNOSTIC_MAX_MESSAGE_CHARS = 1000;


/**
 * Reusable AI provider service.
 *
 * - Uses native fetch (no SDK dependency).
 * - Server-side configuration only; apiKey is never returned by getStatus().
 * - Supports `none` (default), `openai-compatible`, `anthropic`, and `gemini`.
 * - All model output is validated with a caller-supplied Zod schema.
 * - Errors are sanitized: provider response bodies, prompts and keys are never
 *   included in thrown errors or logs.
 */

export const AI_ERROR_CODES = Object.freeze({
  NOT_CONFIGURED: 'AI_NOT_CONFIGURED',
  PROVIDER_ERROR: 'AI_PROVIDER_ERROR',
  RATE_LIMITED: 'AI_RATE_LIMITED',
  TIMEOUT: 'AI_TIMEOUT',
  INVALID_RESPONSE: 'AI_INVALID_RESPONSE',
});

export class AiError extends Error {
  constructor(code, message, { statusCode = 502, details = null, retryAfterSeconds = null } = {}) {
    super(message);
    this.name = 'AiError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const SUPPORTED_PROVIDERS = new Set(['none', 'openai-compatible', 'anthropic', 'gemini']);
const DEFAULT_BASE_URLS = {
  'openai-compatible': 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
};
const ANTHROPIC_VERSION = '2023-06-01';
const MAX_RETRY_AFTER_SECONDS = 3600;

function normalizeBaseUrl(provider, rawBaseUrl, isProduction) {
  const fallback = DEFAULT_BASE_URLS[provider];
  const candidate = (typeof rawBaseUrl === 'string' ? rawBaseUrl.trim() : '') || fallback;
  const normalized = candidate.replace(/\/+$/, '');
  if (!normalized) return null;

  let parsed;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  // Never allow credentials embedded in the base URL.
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol === 'https:') {
    // ok
  } else if (parsed.protocol === 'http:') {
    const host = parsed.hostname.toLowerCase();
    const isLoopback =
      host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    if (isProduction || !isLoopback) return null;
  } else {
    return null;
  }
  return normalized;
}

function parseRetryAfter(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const raw = headers.get('retry-after');
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.max(0, Math.min(MAX_RETRY_AFTER_SECONDS, Number(trimmed)));
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    const seconds = Math.ceil((dateMs - Date.now()) / 1000);
    return Math.max(0, Math.min(MAX_RETRY_AFTER_SECONDS, seconds));
  }
  return null;
}

function extractJson(text) {
  let raw = text.trim();
  if (!raw) {
    throw new AiError(AI_ERROR_CODES.INVALID_RESPONSE, 'AI provider returned an empty response.', {
      statusCode: 502,
    });
  }

  const fenced = raw.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i);
  if (fenced) raw = fenced[1].trim();

  try {
    return JSON.parse(raw);
  } catch {
    // Fall through to bounded object extraction.
  }

  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch {
      // Fall through to error below.
    }
  }

  throw new AiError(AI_ERROR_CODES.INVALID_RESPONSE, 'AI response was not valid JSON.', {
    statusCode: 502,
  });
}

function extractOpenAiContent(envelope) {
  const choice = envelope?.choices?.[0];
  if (!choice) return '';
  if (choice.finish_reason === 'length' || choice.finish_reason === 'max_tokens') {
    throw new AiError(AI_ERROR_CODES.INVALID_RESPONSE, 'AI response was truncated.', {
      statusCode: 502,
    });
  }
  const content = choice?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && part.type === 'text' && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('');
  }
  return '';
}

function extractAnthropicContent(envelope) {
  if (envelope?.stop_reason === 'max_tokens') {
    throw new AiError(AI_ERROR_CODES.INVALID_RESPONSE, 'AI response was truncated.', {
      statusCode: 502,
    });
  }
  const blocks = envelope?.content;
  if (!Array.isArray(blocks)) return '';
  return blocks
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('');
}

/**
 * Best-effort conversion of a Zod schema into the JSON Schema subset accepted by
 * Gemini's structured output (responseJsonSchema). Only structural types are
 * converted; validation constraints (min/max/regex) are enforced afterwards by
 * the application Zod schema, so the model is guided by shape rather than by
 * exact bounds. Returns null if conversion fails.
 */
function zodToGeminiSchema(zodSchema) {
  try {
    return convertZod(zodSchema);
  } catch {
    return null;
  }
}

function unwrapModifiers(schema) {
  let current = schema;
  while (
    current instanceof z.ZodOptional ||
    current instanceof z.ZodNullable ||
    current instanceof z.ZodDefault ||
    current instanceof z.ZodEffects ||
    current instanceof z.ZodCatch ||
    current instanceof z.ZodPipeline
  ) {
    if (current instanceof z.ZodOptional || current instanceof z.ZodNullable) {
      current = current.unwrap();
    } else if (current instanceof z.ZodDefault) {
      current = current.removeDefault();
    } else if (current instanceof z.ZodEffects) {
      current = current.innerType();
    } else if (current instanceof z.ZodCatch) {
      current = current.removeCatch();
    } else if (current instanceof z.ZodPipeline) {
      current = current.in;
    }
  }
  return current;
}

function isOptionalOrHasDefault(schema) {
  return (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodDefault ||
    schema instanceof z.ZodCatch
  );
}

function convertZod(schema) {
  const s = unwrapModifiers(schema);

  if (s instanceof z.ZodString) {
    if (s instanceof z.ZodEnum) {
      return { type: 'string', enum: s.options };
    }
    if (s instanceof z.ZodNativeEnum) {
      return { type: 'string', enum: Object.values(s.enum) };
    }
    if (s instanceof z.ZodLiteral) {
      const v = s.value;
      if (typeof v === 'string') return { type: 'string', enum: [v] };
      if (typeof v === 'number') return { type: 'number', enum: [v] };
      if (typeof v === 'boolean') return { type: 'boolean' };
    }
    return { type: 'string' };
  }
  if (s instanceof z.ZodNumber) {
    // Distinguish integers for Gemini.
    const isInt =
      typeof s._def?.checks === 'object' &&
      Array.isArray(s._def?.checks) &&
      s._def.checks.some((c) => c.kind === 'int');
    return { type: isInt ? 'integer' : 'number' };
  }
  if (s instanceof z.ZodBoolean) return { type: 'boolean' };
  if (s instanceof z.ZodBigInt) return { type: 'string' };
  if (s instanceof z.ZodDate) return { type: 'string', format: 'date-time' };
  if (s instanceof z.ZodArray) {
    return { type: 'array', items: convertZod(s.element) };
  }
  if (s instanceof z.ZodTuple) {
    return { type: 'array', items: {} };
  }
  if (s instanceof z.ZodObject) {
    const shape = s.shape || {};
    const properties = {};
    const required = [];
    for (const [key, val] of Object.entries(shape)) {
      properties[key] = convertZod(val);
      const base = val;
      if (!isOptionalOrHasDefault(base)) {
        // nullable alone is still required (value may be null but field must exist)
        required.push(key);
      }
      // optional/default fields are not required; nullable alone stays required
    }
    const out = { type: 'object', properties };
    if (required.length > 0) out.required = required;
    return out;
  }
  if (s instanceof z.ZodEnum) {
    return { type: 'string', enum: s.options };
  }
  if (s instanceof z.ZodNativeEnum) {
    return { type: 'string', enum: Object.values(s.enum) };
  }
  if (s instanceof z.ZodLiteral) {
    const v = s.value;
    if (typeof v === 'string') return { type: 'string', enum: [v] };
    if (typeof v === 'number') return { type: 'number', enum: [v] };
    if (typeof v === 'boolean') return { type: 'boolean' };
    return { type: 'string' };
  }
  if (s instanceof z.ZodUnion || s instanceof z.ZodDiscriminatedUnion) {
    const opts = Array.isArray(s.options) ? s.options : [];
    return { anyOf: opts.map(convertZod) };
  }
  if (s instanceof z.ZodNullable) {
    const inner = convertZod(s.unwrap());
    inner.nullable = true;
    return inner;
  }
  if (s instanceof z.ZodRecord) {
    return { type: 'object', additionalProperties: convertZod(s.valueSchema) };
  }
  if (s instanceof z.ZodMap) {
    return { type: 'object' };
  }
  // Unknown: treat as string to avoid hard failure.
  return { type: 'string' };
}

export function createAiProvider(
  aiConfig = {},
  { fetchImpl = globalThis.fetch, isProduction = false } = {}
) {
  const provider = SUPPORTED_PROVIDERS.has(aiConfig.provider) ? aiConfig.provider : 'none';
  const apiKey = typeof aiConfig.apiKey === 'string' ? aiConfig.apiKey.trim() : '';
  const model = typeof aiConfig.model === 'string' ? aiConfig.model.trim() : '';

  const geminiApiKey = apiKey;
  const geminiModel = model || 'gemini-1.5-flash';
  const timeoutMs =
    Number.isInteger(aiConfig.timeoutMs) && aiConfig.timeoutMs >= 100 && aiConfig.timeoutMs <= 120000
      ? aiConfig.timeoutMs
      : 20000;
  const maxOutputTokens =
    Number.isInteger(aiConfig.maxOutputTokens) &&
    aiConfig.maxOutputTokens >= 1 &&
    aiConfig.maxOutputTokens <= 16000
      ? aiConfig.maxOutputTokens
      : 2000;

  let baseUrl;
  if (provider === 'none') {
    baseUrl = null;
  } else if (provider === 'gemini') {
    baseUrl = null; // Gemini SDK handles the endpoint internally
  } else {
    baseUrl = normalizeBaseUrl(provider, aiConfig.baseUrl, isProduction);
  }
  const effectiveModel = provider === 'gemini' ? (model || geminiModel || '') : model || '';
  const baseUrlRequired = provider !== 'gemini';
  const configured = Boolean(
    provider !== 'none' && apiKey && effectiveModel && (baseUrlRequired ? baseUrl : true) && typeof fetchImpl === 'function'
  );

  function getStatus() {
    if (!configured) {
      return { configured: false, provider: 'none', model: null };
    }
    return { configured: true, provider, model };
  }

  // Gemini-specific: create the SDK client (validation happens on first request)
  let geminiClient = null;
  if (provider === 'gemini') {
    try {
      geminiClient = new GoogleGenAI({ apiKey: geminiApiKey });
    } catch (err) {
      geminiClient = null;
    }
  }

  async function request(url, { headers, body }) {
    if (typeof fetchImpl !== 'function') {
      throw new AiError(AI_ERROR_CODES.PROVIDER_ERROR, 'AI provider request failed.', {
        statusCode: 502,
      });
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      return { response, text };
    } catch (err) {
      if (timedOut || err?.name === 'AbortError') {
        throw new AiError(AI_ERROR_CODES.TIMEOUT, 'AI provider request timed out.', {
          statusCode: 504,
        });
      }
      throw new AiError(AI_ERROR_CODES.PROVIDER_ERROR, 'AI provider request failed.', {
        statusCode: 502,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  function handleResponseError({ response, text }) {
    if (response.status === 429) {
      const retryAfterSeconds = parseRetryAfter(response.headers);
      throw new AiError(
        AI_ERROR_CODES.RATE_LIMITED,
        'AI provider rate limit reached. Please try again later.',
        { statusCode: 429, retryAfterSeconds }
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new AiError(
        AI_ERROR_CODES.PROVIDER_ERROR,
        'AI provider rejected the request. Check the server AI configuration.',
        { statusCode: 502 }
      );
    }
    if (!response.ok) {
      throw new AiError(
        AI_ERROR_CODES.PROVIDER_ERROR,
        `AI provider returned an error (HTTP ${response.status}).`,
        { statusCode: 502 }
      );
    }
    if (text.length > AI_LIMITS.maxModelResponseChars) {
      throw new AiError(
        AI_ERROR_CODES.INVALID_RESPONSE,
        'AI provider response exceeded the allowed size.',
        { statusCode: 502 }
      );
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new AiError(
        AI_ERROR_CODES.INVALID_RESPONSE,
        'AI provider returned an unreadable response.',
        { statusCode: 502 }
      );
    }
  }

  async function invoke({ system, user, maxTokens, schema } = {}) {
    const tokenBudget =
      Number.isInteger(maxTokens) && maxTokens > 0
        ? Math.min(maxTokens, maxOutputTokens)
        : maxOutputTokens;

    if (provider === 'openai-compatible') {
      const url = `${baseUrl}/chat/completions`;
      const { response, text } = await request(url, {
        headers: { Authorization: `Bearer ${apiKey}` },
        body: {
          model,
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          max_tokens: tokenBudget,
          temperature: 0,
        },
      });
      const envelope = handleResponseError({ response, text });
      const content = extractOpenAiContent(envelope);
      if (!content || !content.trim()) {
        throw new AiError(AI_ERROR_CODES.INVALID_RESPONSE, 'AI provider returned an empty response.', {
          statusCode: 502,
        });
      }
      return content;
    }

    if (provider === 'anthropic') {
      const url = baseUrl.endsWith('/v1') ? `${baseUrl}/messages` : `${baseUrl}/v1/messages`;
      const { response, text } = await request(url, {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
        },
        body: {
          model,
          max_tokens: tokenBudget,
          temperature: 0,
          system,
          messages: [{ role: 'user', content: user }],
        },
      });
      const envelope = handleResponseError({ response, text });
      const content = extractAnthropicContent(envelope);
      if (!content || !content.trim()) {
        throw new AiError(AI_ERROR_CODES.INVALID_RESPONSE, 'AI provider returned an empty response.', {
          statusCode: 502,
        });
      }
      return content;
    }

    if (provider === 'gemini') {
      if (!geminiClient) {
        throw new AiError(
          AI_ERROR_CODES.NOT_CONFIGURED,
          'Gemini AI is not configured. Set a valid GEMINI_API_KEY.',
          { statusCode: 503 }
        );
      }

      const tokenBudget =
        Number.isInteger(maxTokens) && maxTokens > 0
          ? Math.min(maxTokens, maxOutputTokens)
          : maxOutputTokens;
      try {
        const requestConfig = {};
        if (schema) {
          const jsonSchema = zodToGeminiSchema(schema);
          if (jsonSchema) {
            requestConfig.responseMimeType = 'application/json';
            requestConfig.responseJsonSchema = jsonSchema;
          }
        }
        const result = await geminiClient.models.generateContent({
          model: geminiModel,
          contents: user,
          systemInstruction: system,
          ...(Object.keys(requestConfig).length > 0 ? { config: requestConfig } : {}),
        });
        let content;
        if (result?.text !== undefined) {
          content = result.text;
        } else if (result?.response?.text !== undefined) {
          content = result.response.text();
        } else if (result?.candidates?.[0]?.content?.parts?.[0]?.text !== undefined) {
          content = result.candidates[0].content.parts[0].text;
        } else {
          content = String(result?.text || '');
        }
        if (!content || !content.trim()) {
          throw new AiError(
            AI_ERROR_CODES.INVALID_RESPONSE,
            'Gemini AI returned an empty response.',
            { statusCode: 502 },
          );
        }
        return content;
      } catch (err) {
        if (err instanceof AiError) throw err;
        if (provider.handleErrorMessage) {
          const mapped = provider.handleErrorMessage(err);
          if (mapped) throw mapped;
        }

        // Server-side diagnostics only. No request payload, headers, or key
        // values are included. The frontend still sees the same sanitized error.
        let googleCode = undefined;
        try {
          if (typeof err === 'object' && err && typeof err.message === 'string') {
            const parsed = JSON.parse(err.message);
            googleCode = parsed?.error?.code ?? parsed?.code;
          }
        } catch {
          // err.message is not JSON or not parseable; ignore.
        }
        console.error(
          JSON.stringify({
            provider: 'gemini',
            event: 'gemini_generateContent_error',
            errorClass: err?.name ?? (typeof err === 'object' && err?.constructor?.name ? err.constructor.name : String(err)),
            httpStatus: err?.status ?? err?.statusCode ?? null,
            googleErrorCode: googleCode,
            sanitizedMessage: String(err?.message ?? err).slice(0, GEMINI_DIAGNOSTIC_MAX_MESSAGE_CHARS),
          })
        );

        throw new AiError(
          AI_ERROR_CODES.PROVIDER_ERROR,
          'Gemini AI provider request failed.',
          { statusCode: 502 },
        );
      }
    }
    throw new AiError(AI_ERROR_CODES.NOT_CONFIGURED, 'AI features are not configured on this server.', {
      statusCode: 503,
    });
  }

  async function generateStructured({ system, user, schema, maxTokens } = {}) {
    if (!configured) {
      throw new AiError(
        AI_ERROR_CODES.NOT_CONFIGURED,
        'AI features are not configured on this server.',
        { statusCode: 503 }
      );
    }
    if (!schema || typeof schema.safeParse !== 'function') {
      throw new TypeError('generateStructured requires a Zod schema');
    }
    if (typeof system !== 'string' || !system.trim() || typeof user !== 'string' || !user.trim()) {
      throw new TypeError('generateStructured requires non-empty system and user prompts');
    }

    const content = await invoke({ system, user, maxTokens, schema });
    const parsed = extractJson(content);
    const result = schema.safeParse(parsed);
    if (!result.success) {
      console.error(
        JSON.stringify({
          provider,
          model: effectiveModel,
          event: 'ai_structured_validation_failed',
          responseType: typeof parsed,
          issueCount: result.error.errors.length,
          issues: result.error.errors.slice(0, 5).map((issue) => ({
            path: issue.path.join('.'),
            code: issue.code,
          })),
        })
      );
      throw new AiError(
        AI_ERROR_CODES.INVALID_RESPONSE,
        'AI response did not match the expected structure.',
        {
          statusCode: 502,
          details: {
            issues: result.error.errors.map((issue) => ({
              path: issue.path.join('.'),
              code: issue.code,
            })),
          },
        }
      );
    }
    return result.data;
  }

  async function generateText({ system, user, maxTokens } = {}) {
    if (!configured) {
      throw new AiError(
        AI_ERROR_CODES.NOT_CONFIGURED,
        'AI features are not configured on this server.',
        { statusCode: 503 }
      );
    }
    if (typeof system !== 'string' || !system.trim() || typeof user !== 'string' || !user.trim()) {
      throw new TypeError('generateText requires non-empty system and user prompts');
    }
    return await invoke({ system, user, maxTokens });
  }

  return {
    getStatus,
    generateStructured,
    generateText,
  };
}

/**
 * Calls a provider's generateStructured and maps any unexpected (non-AiError)
 * exception to a sanitized AI_PROVIDER_ERROR so routes never leak internals.
 */
export async function runProviderStructured(aiProvider, args) {
  try {
    return await aiProvider.generateStructured(args);
  } catch (err) {
    if (err instanceof AiError) throw err;
    throw new AiError(AI_ERROR_CODES.PROVIDER_ERROR, 'AI provider request failed.', {
      statusCode: 502,
    });
  }
}
