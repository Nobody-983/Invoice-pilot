import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { z } from 'zod';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_secret_invoicepilot_ai_suite';
process.env.STELLAR_AUTH_SERVER_SECRET = '';
process.env.AI_PROVIDER = 'none';
process.env.AI_API_KEY = '';
process.env.AI_MODEL = '';
process.env.AI_BASE_URL = '';

const {
  createAiProvider,
  AiError,
  AI_ERROR_CODES,
} = await import('../src/services/ai/provider.js');
const { createAiRouter, aiRoute, toAppError } = await import('../src/routes/ai.js');
const { createApp } = await import('../src/app.js');
const { AppError, errorHandler } = await import('../src/middleware/errorHandler.js');
const { pool } = await import('../src/db/pool.js');
const {
  AI_LIMITS,
  aiStatusSchema,
  agreementAnalysisSchema,
  milestoneAiProposalSchema,
  milestoneSuggestionResultSchema,
  riskNarrativeSchema,
  assistantResponseSchema,
} = await import('../src/services/ai/schemas.js');

const TEST_KEY = 'unit-test-ai-key-not-real';
const TEST_MODEL = 'unit-test-model';

function jsonResponse(payload, { status = 200, headers = {} } = {}) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    text: async () => body,
  };
}

function openAiEnvelope(content, finishReason = 'stop') {
  return {
    choices: [{ finish_reason: finishReason, message: { role: 'assistant', content } }],
  };
}

function anthropicEnvelope(content, stopReason = 'end_turn') {
  return {
    content: [{ type: 'text', text: content }],
    stop_reason: stopReason,
  };
}

function baseOpenAiConfig(overrides = {}) {
  return {
    provider: 'openai-compatible',
    apiKey: TEST_KEY,
    model: TEST_MODEL,
    baseUrl: 'https://provider.test/v1',
    timeoutMs: 1000,
    maxOutputTokens: 512,
    ...overrides,
  };
}

const simpleSchema = z.object({ answer: z.string().min(1) });

async function startServer(app) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

test.after(async () => {
  await pool.end();
});

// ---------------------------------------------------------------------------
// Configuration / provider status
// ---------------------------------------------------------------------------

test('AI provider defaults to disabled and fails closed without leaking config', async () => {
  const provider = createAiProvider({ provider: 'none' });
  assert.deepEqual(provider.getStatus(), {
    configured: false,
    provider: 'none',
    model: null,
  });

  await assert.rejects(
    provider.generateStructured({ system: 'sys', user: 'usr', schema: simpleSchema }),
    (err) =>
      err instanceof AiError &&
      err.code === AI_ERROR_CODES.NOT_CONFIGURED &&
      err.statusCode === 503
  );

  // Unknown providers also fall back to disabled.
  const unknown = createAiProvider({ provider: 'something-else', apiKey: TEST_KEY, model: TEST_MODEL });
  assert.deepEqual(unknown.getStatus(), { configured: false, provider: 'none', model: null });

  // Partial configuration is not treated as configured.
  for (const partial of [
    { provider: 'openai-compatible', apiKey: '', model: TEST_MODEL },
    { provider: 'openai-compatible', apiKey: TEST_KEY, model: '' },
    { provider: 'anthropic', apiKey: '', model: TEST_MODEL },
  ]) {
    assert.equal(createAiProvider(partial).getStatus().configured, false);
  }
});

test('base URL validation requires HTTPS except loopback HTTP in non-production', () => {
  const https = createAiProvider(
    baseOpenAiConfig({ baseUrl: 'https://api.example.com/v1' })
  );
  assert.equal(https.getStatus().configured, true);

  const nonLocalHttp = createAiProvider(
    baseOpenAiConfig({ baseUrl: 'http://api.example.com/v1' })
  );
  assert.equal(nonLocalHttp.getStatus().configured, false);

  const localDev = createAiProvider(
    baseOpenAiConfig({ baseUrl: 'http://localhost:11434/v1' }),
    { isProduction: false }
  );
  assert.equal(localDev.getStatus().configured, true);

  const localProd = createAiProvider(
    baseOpenAiConfig({ baseUrl: 'http://localhost:11434/v1' }),
    { isProduction: true }
  );
  assert.equal(localProd.getStatus().configured, false);

  const embeddedCreds = createAiProvider(
    baseOpenAiConfig({ baseUrl: 'https://user:pass@api.example.com/v1' })
  );
  assert.equal(embeddedCreds.getStatus().configured, false);

  const malformed = createAiProvider(baseOpenAiConfig({ baseUrl: 'not a url' }));
  assert.equal(malformed.getStatus().configured, false);
});

test('configured status exposes only provider and model (never apiKey or baseUrl)', () => {
  const provider = createAiProvider(baseOpenAiConfig());
  const status = provider.getStatus();
  assert.deepEqual(status, {
    configured: true,
    provider: 'openai-compatible',
    model: TEST_MODEL,
  });
  assert.deepEqual(Object.keys(status).sort(), ['configured', 'model', 'provider']);
  assert.equal(JSON.stringify(status).includes(TEST_KEY), false);
  assert.equal(JSON.stringify(status).includes('provider.test'), false);
  assert.equal(aiStatusSchema.safeParse(status).success, true);
});

// ---------------------------------------------------------------------------
// OpenAI-compatible adapter
// ---------------------------------------------------------------------------

test('openai-compatible sends expected request shape and parses fenced JSON', async () => {
  let captured;
  const provider = createAiProvider(
    baseOpenAiConfig({ baseUrl: 'https://provider.test/v1/' }),
    {
      fetchImpl: async (url, init) => {
        captured = { url, init };
        return jsonResponse(
          openAiEnvelope('```json\n{"answer":"hello","extra":"discard-me"}\n```')
        );
      },
    }
  );

  const result = await provider.generateStructured({
    system: 'Return JSON only.',
    user: 'Say hello.',
    schema: simpleSchema,
    maxTokens: 99999,
  });

  assert.deepEqual(result, { answer: 'hello' });
  assert.equal(captured.url, 'https://provider.test/v1/chat/completions');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers.Authorization, `Bearer ${TEST_KEY}`);
  assert.equal(captured.init.headers['Content-Type'], 'application/json');
  assert.ok(captured.init.signal, 'request must be abortable');

  const body = JSON.parse(captured.init.body);
  assert.equal(body.model, TEST_MODEL);
  assert.equal(body.max_tokens, 512, 'maxTokens must be clamped to configured limit');
  assert.equal(body.temperature, 0);
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'Return JSON only.' },
    { role: 'user', content: 'Say hello.' },
  ]);
  assert.equal(captured.init.body.includes(TEST_KEY), false, 'API key must never be in body');
});

test('openai-compatible handles array content parts', async () => {
  const provider = createAiProvider(baseOpenAiConfig(), {
    fetchImpl: async () =>
      jsonResponse(
        openAiEnvelope([
          { type: 'text', text: '{"answer":' },
          { type: 'text', text: '"parts"}' },
        ])
      ),
  });
  const result = await provider.generateStructured({
    system: 'sys',
    user: 'usr',
    schema: simpleSchema,
  });
  assert.deepEqual(result, { answer: 'parts' });
});

// ---------------------------------------------------------------------------
// Anthropic adapter
// ---------------------------------------------------------------------------

test('anthropic adapter sends expected request and parses content blocks', async () => {
  let captured;
  const provider = createAiProvider(
    {
      provider: 'anthropic',
      apiKey: TEST_KEY,
      model: TEST_MODEL,
      baseUrl: 'https://anthropic.test/',
      timeoutMs: 1000,
      maxOutputTokens: 256,
    },
    {
      fetchImpl: async (url, init) => {
        captured = { url, init };
        return jsonResponse(anthropicEnvelope('{"answer":"claude-ok"}'));
      },
    }
  );

  assert.deepEqual(provider.getStatus(), {
    configured: true,
    provider: 'anthropic',
    model: TEST_MODEL,
  });

  const result = await provider.generateStructured({
    system: 'sys prompt',
    user: 'user prompt',
    schema: simpleSchema,
  });
  assert.deepEqual(result, { answer: 'claude-ok' });
  assert.equal(captured.url, 'https://anthropic.test/v1/messages');
  assert.equal(captured.init.headers['x-api-key'], TEST_KEY);
  assert.equal(captured.init.headers['anthropic-version'], '2023-06-01');
  assert.equal(captured.init.headers.Authorization, undefined);

  const body = JSON.parse(captured.init.body);
  assert.equal(body.model, TEST_MODEL);
  assert.equal(body.max_tokens, 256);
  assert.equal(body.system, 'sys prompt');
  assert.deepEqual(body.messages, [{ role: 'user', content: 'user prompt' }]);
});

test('anthropic base URL ending in /v1 does not duplicate the version segment', async () => {
  let capturedUrl;
  const provider = createAiProvider(
    {
      provider: 'anthropic',
      apiKey: TEST_KEY,
      model: TEST_MODEL,
      baseUrl: 'https://anthropic.test/v1',
    },
    {
      fetchImpl: async (url) => {
        capturedUrl = url;
        return jsonResponse(anthropicEnvelope('{"answer":"ok"}'));
      },
    }
  );
  await provider.generateStructured({ system: 's', user: 'u', schema: simpleSchema });
  assert.equal(capturedUrl, 'https://anthropic.test/v1/messages');
});

// ---------------------------------------------------------------------------
// Structured response validation
// ---------------------------------------------------------------------------

test('invalid JSON, empty content and wrong shape are rejected without leaking raw output', async () => {
  const providerFor = (content, opts = {}) =>
    createAiProvider(baseOpenAiConfig(), {
      fetchImpl: async () => jsonResponse(openAiEnvelope(content, opts.finishReason)),
    });

  await assert.rejects(
    providerFor('this is not json at all').generateStructured({
      system: 's',
      user: 'u',
      schema: simpleSchema,
    }),
    (err) =>
      err instanceof AiError &&
      err.code === AI_ERROR_CODES.INVALID_RESPONSE &&
      err.statusCode === 502
  );

  await assert.rejects(
    providerFor('{"answer":12345}').generateStructured({
      system: 's',
      user: 'u',
      schema: simpleSchema,
    }),
    (err) => {
      assert.ok(err instanceof AiError);
      assert.equal(err.code, AI_ERROR_CODES.INVALID_RESPONSE);
      assert.equal(err.statusCode, 502);
      assert.ok(Array.isArray(err.details?.issues));
      assert.equal(err.details.issues[0].path, 'answer');
      assert.equal('message' in err.details.issues[0], false);
      assert.equal(err.message.includes('12345'), false);
      assert.equal(JSON.stringify(err.details).includes('12345'), false);
      return true;
    }
  );

  await assert.rejects(
    providerFor('').generateStructured({ system: 's', user: 'u', schema: simpleSchema }),
    (err) => err instanceof AiError && err.code === AI_ERROR_CODES.INVALID_RESPONSE
  );

  await assert.rejects(
    providerFor('{"answer":"cut off', { finishReason: 'length' }).generateStructured({
      system: 's',
      user: 'u',
      schema: simpleSchema,
    }),
    (err) => err instanceof AiError && /truncated/i.test(err.message)
  );
});

test('anthropic truncated response and unreadable provider envelope are rejected', async () => {
  const truncated = createAiProvider(
    {
      provider: 'anthropic',
      apiKey: TEST_KEY,
      model: TEST_MODEL,
    },
    {
      fetchImpl: async () =>
        jsonResponse(anthropicEnvelope('{"answer":"partial', 'max_tokens')),
    }
  );
  await assert.rejects(
    truncated.generateStructured({ system: 's', user: 'u', schema: simpleSchema }),
    (err) => err instanceof AiError && /truncated/i.test(err.message)
  );

  const unreadable = createAiProvider(baseOpenAiConfig(), {
    fetchImpl: async () => jsonResponse('<html>not json</html>'),
  });
  await assert.rejects(
    unreadable.generateStructured({ system: 's', user: 'u', schema: simpleSchema }),
    (err) =>
      err instanceof AiError &&
      err.code === AI_ERROR_CODES.INVALID_RESPONSE &&
      /unreadable/i.test(err.message)
  );
});

// ---------------------------------------------------------------------------
// Provider failures and rate limits (sanitized)
// ---------------------------------------------------------------------------

test('provider 5xx, auth rejection and network failures are sanitized', async () => {
  const secretBody = 'UPSTREAM_PRIVATE_BODY_DO_NOT_LEAK';

  const serverError = createAiProvider(baseOpenAiConfig(), {
    fetchImpl: async () => jsonResponse(secretBody, { status: 500 }),
  });
  await assert.rejects(
    serverError.generateStructured({ system: 's', user: 'u', schema: simpleSchema }),
    (err) => {
      assert.ok(err instanceof AiError);
      assert.equal(err.code, AI_ERROR_CODES.PROVIDER_ERROR);
      assert.equal(err.statusCode, 502);
      assert.match(err.message, /HTTP 500/);
      assert.equal(err.message.includes(secretBody), false);
      return true;
    }
  );

  const authError = createAiProvider(baseOpenAiConfig(), {
    fetchImpl: async () => jsonResponse(secretBody, { status: 401 }),
  });
  await assert.rejects(
    authError.generateStructured({ system: 's', user: 'u', schema: simpleSchema }),
    (err) =>
      err instanceof AiError &&
      err.code === AI_ERROR_CODES.PROVIDER_ERROR &&
      err.statusCode === 502 &&
      err.message.includes(secretBody) === false
  );

  const networkError = createAiProvider(baseOpenAiConfig(), {
    fetchImpl: async () => {
      throw new Error(`connect ECONNREFUSED ${TEST_KEY}`);
    },
  });
  await assert.rejects(
    networkError.generateStructured({ system: 's', user: 'u', schema: simpleSchema }),
    (err) => {
      assert.ok(err instanceof AiError);
      assert.equal(err.code, AI_ERROR_CODES.PROVIDER_ERROR);
      assert.equal(err.statusCode, 502);
      assert.equal(err.message.includes(TEST_KEY), false);
      assert.equal(err.message.includes('ECONNREFUSED'), false);
      return true;
    }
  );
});

test('provider rate limit maps to 429 with Retry-After and no upstream body', async () => {
  const secretBody = 'RATE_LIMIT_PRIVATE_BODY';
  const limited = createAiProvider(baseOpenAiConfig(), {
    fetchImpl: async () =>
      jsonResponse(secretBody, { status: 429, headers: { 'retry-after': '42' } }),
  });
  await assert.rejects(
    limited.generateStructured({ system: 's', user: 'u', schema: simpleSchema }),
    (err) => {
      assert.ok(err instanceof AiError);
      assert.equal(err.code, AI_ERROR_CODES.RATE_LIMITED);
      assert.equal(err.statusCode, 429);
      assert.equal(err.retryAfterSeconds, 42);
      assert.equal(err.message.includes(secretBody), false);
      return true;
    }
  );

  const dateLimited = createAiProvider(baseOpenAiConfig(), {
    fetchImpl: async () =>
      jsonResponse('', {
        status: 429,
        headers: { 'retry-after': new Date(Date.now() + 60_000).toUTCString() },
      }),
  });
  await assert.rejects(
    dateLimited.generateStructured({ system: 's', user: 'u', schema: simpleSchema }),
    (err) =>
      err instanceof AiError &&
      err.code === AI_ERROR_CODES.RATE_LIMITED &&
      Number.isInteger(err.retryAfterSeconds) &&
      err.retryAfterSeconds > 0 &&
      err.retryAfterSeconds <= 60
  );
});

test('provider timeout aborts the request and maps to AI_TIMEOUT', async () => {
  let aborted = false;
  const provider = createAiProvider(baseOpenAiConfig({ timeoutMs: 100 }), {
    fetchImpl: (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        const slow = setTimeout(() => {
          reject(new Error('should have timed out'));
        }, 2000);
        signal.addEventListener('abort', () => {
          aborted = true;
          clearTimeout(slow);
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });

  const started = Date.now();
  await assert.rejects(
    provider.generateStructured({ system: 's', user: 'u', schema: simpleSchema }),
    (err) =>
      err instanceof AiError &&
      err.code === AI_ERROR_CODES.TIMEOUT &&
      err.statusCode === 504
  );
  assert.equal(aborted, true);
  assert.ok(Date.now() - started < 1500, 'timeout should fire promptly');
});

// ---------------------------------------------------------------------------
// Zod response contracts
// ---------------------------------------------------------------------------

test('AI status schema enforces consistency and rejects extra fields', () => {
  assert.equal(
    aiStatusSchema.safeParse({ configured: false, provider: 'none', model: null }).success,
    true
  );
  assert.equal(aiStatusSchema.safeParse({ configured: false, provider: 'none', model: null, apiKey: 'x' }).success, false);
  assert.equal(aiStatusSchema.safeParse({ configured: true, provider: 'none', model: 'm' }).success, false);
  assert.equal(aiStatusSchema.safeParse({ configured: false, provider: 'none', model: 'm' }).success, false);
  assert.equal(aiStatusSchema.safeParse({ configured: true, provider: 'anthropic', model: null }).success, false);
});

test('agreement analysis schema separates extracted facts from recommendations', () => {
  const parsed = agreementAnalysisSchema.parse({
    summary: 'Short summary',
    facts: {
      paymentTerms: [{ statement: '50% upfront', evidence: 'Clause 2.1' }],
    },
    recommendations: [
      { title: 'Clarify revision scope', rationale: 'Reduces disputes', category: 'terms' },
    ],
    unknownField: 'stripped',
  });

  assert.equal(parsed.facts.paymentTerms.length, 1);
  assert.deepEqual(parsed.facts.mainTerms, []);
  assert.deepEqual(parsed.facts.clientObligations, []);
  assert.equal(parsed.recommendations.length, 1);
  assert.equal('unknownField' in parsed, false);
  assert.equal(agreementAnalysisSchema.safeParse({ summary: 'only summary' }).success, false);
  assert.equal(agreementAnalysisSchema.safeParse({ facts: {} }).success, false);
});

test('milestone proposal schema bounds weights, dates and count', () => {
  const valid = {
    milestones: [
      {
        title: 'Design',
        acceptanceCriteria: 'Approved wireframes',
        weight: 1,
        dueAt: '2027-01-15T12:00:00.000Z',
      },
    ],
  };
  assert.equal(milestoneAiProposalSchema.safeParse(valid).success, true);
  assert.equal(
    milestoneAiProposalSchema.safeParse({
      milestones: [{ ...valid.milestones[0], weight: 0 }],
    }).success,
    false
  );
  assert.equal(
    milestoneAiProposalSchema.safeParse({
      milestones: Array.from({ length: AI_LIMITS.maxMilestones + 1 }, () => valid.milestones[0]),
    }).success,
    false
  );
  assert.equal(
    milestoneAiProposalSchema.safeParse({
      milestones: [{ ...valid.milestones[0], dueAt: 'not-a-date' }],
    }).success,
    false
  );
});

test('milestone suggestion result requires exact budget sum and positive integer base units', () => {
  const base = {
    budgetUnits: '10000000',
    sumUnits: '10000000',
    assetCode: 'USDC',
    milestones: [
      {
        title: 'Part A',
        acceptanceCriteria: 'Done A',
        amountUnits: '4000000',
        dueAt: '2027-01-15T12:00:00.000Z',
      },
      {
        title: 'Part B',
        acceptanceCriteria: 'Done B',
        amountUnits: '6000000',
        dueAt: '2027-02-15T12:00:00.000Z',
      },
    ],
  };
  assert.equal(milestoneSuggestionResultSchema.safeParse(base).success, true, 'exact sum passes');
  assert.equal(
    milestoneSuggestionResultSchema.safeParse({
      ...base,
      sumUnits: '9000000',
    }).success,
    false
  );
  assert.equal(
    milestoneSuggestionResultSchema.safeParse({
      ...base,
      milestones: [{ ...base.milestones[0], amountUnits: '1.5' }, base.milestones[1]],
    }).success,
    false
  );
  assert.equal(
    milestoneSuggestionResultSchema.safeParse({
      ...base,
      milestones: [{ ...base.milestones[0], amountUnits: '0' }, base.milestones[1]],
    }).success,
    false
  );
});

test('risk narrative and assistant response schemas apply defaults and bounds', () => {
  const narrative = riskNarrativeSchema.parse({ summary: 'Risk summary' });
  assert.deepEqual(narrative.prioritizedActions, []);

  const assistant = assistantResponseSchema.parse({ answer: 'Project is on track.' });
  assert.deepEqual(assistant.suggestedNextSteps, []);
  assert.equal(assistant.needsClarification, false);
  assert.equal(assistantResponseSchema.safeParse({ answer: '' }).success, false);
  assert.equal(
    assistantResponseSchema.safeParse({
      answer: 'ok',
      suggestedNextSteps: Array.from({ length: 7 }, () => 'step'),
    }).success,
    false
  );
});

// ---------------------------------------------------------------------------
// HTTP router, DI, rate limiting and error mapping
// ---------------------------------------------------------------------------

test('mounted /api/ai/status requires authentication', async () => {
  const app = createApp();
  const { server, baseUrl } = await startServer(app);
  try {
    const res = await fetch(`${baseUrl}/api/ai/status`);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.match(body.error, /wallet session token required/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('injected provider status endpoint works and dedicated limiter is per-user', async () => {
  const fakeProvider = {
    getStatus: () => ({
      configured: true,
      provider: 'openai-compatible',
      model: 'mock-model',
    }),
    generateStructured: async () => {
      throw new Error('not called in Phase 1 tests');
    },
  };
  const stubAuth = (req, _res, next) => {
    req.user = { id: req.headers['x-test-user'] || 'user-a' };
    next();
  };

  const app = express();
  app.use(
    '/api/ai',
    createAiRouter({
      aiProvider: fakeProvider,
      authMiddleware: stubAuth,
      rateLimitOptions: { max: 1, windowMs: 60_000 },
    })
  );
  app.use(errorHandler);
  const { server, baseUrl } = await startServer(app);

  try {
    const first = await fetch(`${baseUrl}/api/ai/status`, {
      headers: { 'x-test-user': 'user-a' },
    });
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), {
      configured: true,
      provider: 'openai-compatible',
      model: 'mock-model',
    });

    const second = await fetch(`${baseUrl}/api/ai/status`, {
      headers: { 'x-test-user': 'user-a' },
    });
    assert.equal(second.status, 429);
    const limited = await second.json();
    assert.equal(limited.code, 'AI_LOCAL_RATE_LIMITED');
    assert.match(limited.error, /too many ai requests/i);

    const otherUser = await fetch(`${baseUrl}/api/ai/status`, {
      headers: { 'x-test-user': 'user-b' },
    });
    assert.equal(otherUser.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('unconfigured injected provider reports disabled through the router', async () => {
  const unconfigured = createAiProvider({ provider: 'none' });
  const app = express();
  app.use(
    '/api/ai',
    createAiRouter({
      aiProvider: unconfigured,
      authMiddleware: (req, _res, next) => {
        req.user = { id: 'user-c' };
        next();
      },
      rateLimitOptions: { max: 10, windowMs: 60_000 },
    })
  );
  const { server, baseUrl } = await startServer(app);

  try {
    const res = await fetch(`${baseUrl}/api/ai/status`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), {
      configured: false,
      provider: 'none',
      model: null,
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('status endpoint rejects an injected provider status containing extra secret fields', async () => {
  const leakyProvider = {
    getStatus: () => ({
      configured: true,
      provider: 'openai-compatible',
      model: 'mock-model',
      apiKey: 'LEAKY_SECRET_VALUE',
    }),
    generateStructured: async () => {
      throw new Error('not called');
    },
  };
  const app = express();
  app.use(
    '/api/ai',
    createAiRouter({
      aiProvider: leakyProvider,
      authMiddleware: (req, _res, next) => {
        req.user = { id: 'user-d' };
        next();
      },
      rateLimitOptions: { max: 10, windowMs: 60_000 },
    })
  );
  app.use(errorHandler);
  const { server, baseUrl } = await startServer(app);

  try {
    const res = await fetch(`${baseUrl}/api/ai/status`);
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.equal(text.includes('LEAKY_SECRET_VALUE'), false);
    assert.equal(JSON.parse(text).error, 'AI status is unavailable');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('AI errors map to sanitized AppError responses with code and Retry-After', async () => {
  const aiError = new AiError(
    AI_ERROR_CODES.RATE_LIMITED,
    'AI provider rate limit reached. Please try again later.',
    { statusCode: 429, retryAfterSeconds: 30 }
  );
  const mapped = toAppError(aiError);
  assert.ok(mapped instanceof AppError);
  assert.equal(mapped.statusCode, 429);
  assert.equal(mapped.code, 'AI_RATE_LIMITED');
  assert.equal(mapped.retryAfterSeconds, 30);

  const passthrough = new Error('plain');
  assert.equal(toAppError(passthrough), passthrough);

  const app = express();
  app.post(
    '/ai-error',
    aiRoute(async () => {
      throw aiError;
    })
  );
  app.use(errorHandler);
  const { server, baseUrl } = await startServer(app);

  try {
    const res = await fetch(`${baseUrl}/ai-error`, { method: 'POST' });
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('retry-after'), '30');
    const body = await res.json();
    assert.equal(body.code, 'AI_RATE_LIMITED');
    assert.match(body.error, /rate limit reached/i);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
