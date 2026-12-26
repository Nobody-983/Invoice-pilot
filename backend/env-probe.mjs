import { config } from '../backend/src/config/env.js';

// Read env values exactly as the app would, without any mocks, for a
// controlled probe that does not print exposed keys to stdout.
const env = { AI_PROVIDER: config.ai.provider, GEMINI_API_KEY: config.ai.gemini.apiKey, GEMINI_MODEL: config.ai.gemini.model };

const AI_PROVIDER = env.AI_PROVIDER || 'none';
const GEMINI_API_KEY = env.GEMINI_API_KEY || '';
const GEMINI_MODEL = env.GEMINI_MODEL || '';

console.log(JSON.stringify({
  AI_PROVIDER,
  GEMINI_API_KEY: GEMINI_API_KEY ? 'SET (non-empty)' : 'EMPTY',
  GEMINI_MODEL: GEMINI_MODEL || '(unset)',
}));

if (AI_PROVIDER !== 'gemini' || !GEMINI_API_KEY) {
  console.log('PROBE_EXIT_SKIP: Gemini not configured in this env; nothing to probe.');
  process.exit(0);
}

const { createAiProvider } = await import('../backend/src/services/ai/provider.js');

const provider = createAiProvider({
  provider: 'gemini',
  apiKey: GEMINI_API_KEY,
  model: GEMINI_MODEL,
  baseUrl: '',
  timeoutMs: 20000,
  maxOutputTokens: 2000,
  isProduction: false,
});

const status = provider.getStatus();
console.log('getStatus =', JSON.stringify(status));

const probeModel = process.env.PROBE_MODEL;
if (!probeModel) {
  console.log('PROBE_EXIT_SKIP: set PROBE_MODEL to probe a specific model name.');
  process.exit(0);
}

try {
  const result = await provider.generateStructured({
    system: 'Return JSON: {"ok": true}.',
    user: 'Reply with a short JSON object { "ok": true }.',
    schema: { safeParse: () => ({ success: true, data: { ok: true } }) },
  });
  console.log('generateStructured OK:', JSON.stringify(result));
} catch (err) {
  console.log('generateStructured ERROR:');
  console.log('  name:', err.name);
  console.log('  code:', err.code);
  console.log('  statusCode:', err.statusCode);
  console.log('  message:', String(err.message).slice(0, 500));
  console.log('  stack:', err.stack ? String(err.stack).split('\n').slice(0, 4).join('\n') : '(no stack)');
  console.log('  PROBE_MODEL:', probeModel);
}
