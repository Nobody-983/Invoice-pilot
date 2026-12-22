import { AI_LIMITS } from './schemas.js';

/**
 * Reusable AI provider service.
 *
 * - Uses native fetch (no SDK dependency).
 * - Server-side configuration only; apiKey is never returned by getStatus().
 * - Supports `none` (default), `openai-compatible`, and `anthropic`.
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

const SUPPORTED_PROVIDERS = new Set(['none', 'openai-compatible', 'anthropic']);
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

export function createAiProvider(
  aiConfig = {},
  { fetchImpl = globalThis.fetch, isProduction = false } = {}
) {
  const provider = SUPPORTED_PROVIDERS.has(aiConfig.provider) ? aiConfig.provider : 'none';
  const apiKey = typeof aiConfig.apiKey === 'string' ? aiConfig.apiKey.trim() : '';
  const model = typeof aiConfig.model === 'string' ? aiConfig.model.trim() : '';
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

  const baseUrl =
    provider === 'none' ? null : normalizeBaseUrl(provider, aiConfig.baseUrl, isProduction);
  const configured = Boolean(
    provider !== 'none' && apiKey && model && baseUrl && typeof fetchImpl === 'function'
  );

  function getStatus() {
    if (!configured) {
      return { configured: false, provider: 'none', model: null };
    }
    return { configured: true, provider, model };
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

  async function invoke({ system, user, maxTokens }) {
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

    const content = await invoke({ system, user, maxTokens });
    const parsed = extractJson(content);
    const result = schema.safeParse(parsed);
    if (!result.success) {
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

  return {
    getStatus,
    generateStructured,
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
