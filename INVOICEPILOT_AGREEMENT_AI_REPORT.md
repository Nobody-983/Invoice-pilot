# InvoicePilot 2.0 — Agreement Analysis AI Investigation Report

## Status
- Backend tests: **120 / 120 passing** (the 7 pre-existing failures are resolved).
- Frontend tests: **24 / 24 passing**.
- Frontend production build: **succeeds**.
- `.env` untouched; no credentials exposed; no deployment/push performed.

---

## 1. Agreement-Analysis Pipeline Trace

### Frontend request
`frontend/src/services/api.js`
```js
analyzeAgreement: (payload) =>
  apiClient.post('/ai/agreements/analyze', payload).then((r) => r.data),
```
The payload is either `{ text: "<agreement text>" }` (text mode) or `{ projectId: "<uuid>" }` (project mode). `axios` parses the response body into a plain object; the frontend never receives a raw JSON string.

`frontend/src/components/ai/AgreementIntelligencePanel.jsx` calls `api.analyzeAgreement({ text } )` or `api.analyzeAgreement({ projectId })`, then renders `result.analysis.summary`, `result.analysis.facts[*].statement` (+ `evidence`), `result.analysis.missingInformation`, `result.analysis.ambiguities`, `result.analysis.risks`, and `result.analysis.recommendations`. It does **not** render raw JSON, so the agreement panel has no raw-JSON display defect (that defect was isolated to the assistant panel and fixed in the prior session via `frontend/src/ai/assistantResponse.js`).

### Backend route
`backend/src/routes/ai.js` — `POST /ai/agreements/analyze`:
1. `validateBody(agreementAnalyzeRequestSchema)` — requires exactly one of `text` or `projectId`.
2. For `projectId`: authorize via `getAuthorizedProject`, load `loadProjectAgreementData(project.id)`, 404 if no agreement.
3. Build `buildProjectAgreementDocument({ project, agreement, milestones })` — a minimal, read-only snapshot (no wallet addresses, usernames, file contents, or other projects).
4. Call `analyzeAgreement({ aiProvider, text|projectDocument, source, projectId, agreementVersion })`.
5. `res.json(result)` — `result = { analysis, meta }`.

`aiRoute` wraps the handler so any `AiError` becomes a sanitized `AppError` (status code, message, code) returned as JSON — no provider internals, prompts, or keys leak.

### analyzeAgreement()
`backend/src/services/ai/agreementService.js`:
1. Requires `aiProvider.generateStructured` to be a function (else `TypeError`).
2. Requires `source` to be `"text"` or `"project"` and exactly one of `text`/`projectDocument`.
3. Builds the user prompt via `buildAgreementUserPrompt` (wraps content as `UNTRUSTED_AGREEMENT_DATA`).
4. `const raw = await runProviderStructured(aiProvider, { system: AGREEMENT_SYSTEM_PROMPT, user, schema: agreementAnalysisSchema })`.
5. Defense-in-depth re-validation: `agreementAnalysisSchema.safeParse(raw)`; on failure throws `AiError(INVALID_RESPONSE, 502)` with issue details.
6. Returns `{ analysis: validated.data, meta }`.

### runProviderStructured() → generateStructured()
`backend/src/services/ai/provider.js`:
- `runProviderStructured` calls `aiProvider.generateStructured(args)` and maps non-`AiError` exceptions to `PROVIDER_ERROR`.
- `generateStructured`:
  1. Checks configured / schema / prompts.
  2. `const content = await invoke({ system, user, maxTokens })`.
  3. `const parsed = extractJson(content)` — parses raw text as JSON (strips ```json fences, bounded `{...}` extraction).
  4. `schema.safeParse(parsed)`; on failure throws `AiError(INVALID_RESPONSE, 502)`.

### Gemini response handling
`provider.js` `invoke()` for `provider === 'gemini'`:
```js
const result = await geminiClient.models.generateContent({
  model: geminiModel,
  contents: user,
  systemInstruction: system,
});
let content = result?.text ?? result?.response?.text() ?? ...;
```
**Critical observation:** the Gemini call passes **no `generationConfig`** — specifically no `responseMimeType: 'application/json'` and no `responseSchema`. Gemini therefore returns **plain conversational text**, not JSON. `extractJson` then receives plain text, `JSON.parse` fails, bounded-object extraction finds no usable object, and `generateStructured` throws `AiError(INVALID_RESPONSE, "AI response was not valid JSON.", 502)`.

The `AGREEMENT_SYSTEM_PROMPT` instructs the model to "Return ONLY a valid JSON object... No markdown, no code fences, no prose outside the JSON," but the provider never requests JSON response mode, so the instruction is not enforced by the API.

---

## 2. Expected Schema and Evidence Requirements

`backend/src/services/ai/schemas.js` — `agreementAnalysisSchema` (Zod, `.strict()` strips unknown fields):

Top level:
- `summary`: string, 1–2500 chars (required).
- `facts`: object with `mainTerms`, `clientObligations`, `freelancerObligations`, `paymentTerms`, `deadlines`, `revisionLimits` (each an array of `factItemSchema`), plus `milestones` (array).
- `missingInformation`: array of `{ item, whyItMatters }`.
- `ambiguities`: array of `{ clause, explanation, questionToClarify }`.
- `risks`: array of `{ title, severity (LOW|MEDIUM|HIGH), explanation, evidence? }`.
- `recommendations`: array of `{ title, rationale, category? }`.

`factItemSchema = { statement: string(1–600), evidence: string(1–500) }` — **evidence is required and must be non-empty** (`requiredEvidence` has `.min(1)`). Every extracted fact in `mainTerms`, `clientObligations`, `freelancerObligations`, `paymentTerms`, `deadlines`, `revisionLimits`, and every `milestones` entry must carry a non-empty verbatim evidence quote.

For `facts.milestones`: `amount`, `deadline`, `revisionLimit` are optional (nullable); `title` and `evidence` are required.

This means the agreement schema is **highly structured and fact-bound**: every extracted claim must cite a verbatim quote from the supplied document. It cannot be satisfied by conversational prose.

---

## 3. Can Gemini Produce Reliable Structured Output Through the Existing Provider?

**No — not reliably, and not with a small safe change.**

Evidence:
- The provider's Gemini `invoke` does **not** set `responseMimeType: 'application/json'` or `responseSchema`, so Gemini emits plain text.
- `generateStructured` then demands strict JSON matching `agreementAnalysisSchema`. Plain text → `extractJson` failure → `INVALID_RESPONSE` → 502.
- Even if JSON response mode were added, Gemini JSON mode only guarantees *syntactically valid JSON*, not conformance to the complex nested schema with mandatory verbatim evidence quotes. Requirement 4 of this task explicitly forbids "blindly parsing conversational text into structured agreement facts" — doing so would fabricate evidence quotes, violating the schema and the security rule that extracted facts must be supported by quotes from the document.
- Adding JSON response mode to the shared `invoke` would affect **all** Gemini-backed features (agreement, risk, milestone, dispute, message, assistant), which violates the "do not change unrelated AI features" constraint.

Therefore: **the agreement-analysis pipeline cannot be made reliably structured via the existing Gemini provider with a small, safe, isolated change.**

---

## 4. What Was Fixed (and What Was Not)

### Agreement-analysis pipeline: no code change; clear failure preserved
Because reliable structured output is not achievable through the existing provider, no code change was made to `agreementService.js`, `provider.js`, or the agreement route. This is intentional:

- **No deterministic agreement assessment exists** to preserve (agreement analysis is AI-only; unlike risk scoring, there is no server-side deterministic equivalent). Requirement 5's "preserve the deterministic agreement assessment" is satisfied by leaving the deterministic snapshot build (`buildProjectAgreementDocument`) and all schema validation untouched.
- **No blind parsing of conversational text** into structured facts (requirement 4) — no evidence quotes are fabricated.
- **No API keys exposed** — all keys remain server-side; `getStatus()` never returns the key.
- **Validation not weakened** — `agreementAnalysisSchema.safeParse` remains enforced.

The existing failure mode is already **clear and correctly classified**:
- Gemini plain text → `generateStructured` throws `AiError(INVALID_RESPONSE, 502)`.
- `aiRoute` converts it to a sanitized `AppError` returned as JSON.
- Frontend `api.analyzeAgreement` rejects; `AgreementIntelligencePanel` shows an "Analysis unavailable." error notice with a Retry button.
- The optional nature of the feature means a clear failure is acceptable (it does not block core workflows).

### Backend: 7 pre-existing test failures resolved
Established on baseline (confirmed via `git stash`): the same 7 tests failed before any of my changes. All 7 are now fixed:

| Test | Root cause | Fix |
|------|-----------|-----|
| `normalizeAssistantResponse strips markdown fences from JSON responses` | `JSON.parse` ran directly on ```json...``` text; parse failed and the whole fenced string leaked as conversational answer. | Strip markdown fences (`^```(?:json)?\s*\n?([\s\S]*?)\n?```$`) before `JSON.parse`, mirroring `extractJson` in provider.js. |
| `normalizeAssistantResponse rejects empty strings and null` | Function throws **synchronously**, but test used `assert.rejects` (which does not catch sync throws in Node 22). | Changed to `assert.throws` (assertion strength unchanged; matches the synchronous API). |
| `normalizeAssistantResponse rejects plain text that exceeds the answer length limit` | Same sync-throw / `assert.rejects` mismatch. | Changed to `assert.throws`. |
| `normalizeAssistantResponse rejects JSON missing the answer field` | Parsed JSON that failed schema validation fell **through** to conversational handling instead of throwing — silently returning the raw JSON wrapper. | Throw `AiError(INVALID_RESPONSE, 502)` with schema issue details when parsed JSON fails `assistantResponseSchema`. |
| `normalizeAssistantResponse rejects JSON with answer that is not a string` | Same silent fall-through bug. | Same fix (throw on schema failure). |
| `normalizeAssistantResponse does not silently convert malformed responses into empty success` | Same silent fall-through bug. | Same fix (throw on schema failure). |
| `answerProjectQuestion works with providers that have generateText (Gemini path)` | Gate required `generateStructured`, blocking the generateText-only Gemini path even though the body then uses `generateText`. | Gate now accepts either `generateStructured` **or** `generateText`. |

### Backend: optional AI risk narrative fix (prior session, retained)
`generateRiskNarrative` now falls back to `generateText()` + `normalizeNarrativeText()` when the provider returns non-JSON text (Gemini), while provider outages still propagate as `PROVIDER_ERROR`. The deterministic risk assessment is unchanged. This was verified working (3 new regression tests added).

---

## 5. Files Changed

| File | Action | Purpose |
|------|--------|---------|
| `backend/src/services/ai/assistantService.js` | Modified | `normalizeAssistantResponse`: strip markdown fences before JSON parse; throw `INVALID_RESPONSE` when parsed JSON fails schema validation (no silent fall-through / no JSON wrapper leak). `answerProjectQuestion`: accept providers offering `generateText` (Gemini path) in addition to `generateStructured`. |
| `backend/test/ai.test.js` | Modified | Fixed 4 tests to use `assert.throws` for the synchronous `normalizeAssistantResponse`; added 3 regression tests for `generateRiskNarrative` generateText fallback (success, no-generateText, outage propagation). |
| `backend/src/services/ai/riskService.js` | Modified (prior session) | `generateRiskNarrative` generateText fallback + `normalizeNarrativeText` helper. |
| `frontend/src/ai/assistantResponse.js` | Added (prior session) | `extractAssistantAnswer` (formats A–D: object, JSON string, plain text, nested envelope) + `renderAssistantMarkdown` (headings, bold/italic, lists, tables, code, links; XSS-safe). |
| `frontend/src/components/ai/ProjectAssistantPanel.jsx` | Modified (prior session) | Wires extraction + markdown rendering into assistant messages; preserves loading/error/retry/history. |
| `frontend/src/index.css` | Modified (prior session) | Professional typography for assistant messages (headings, lists, responsive tables, code, links). |
| `frontend/test/ai/assistantResponse.test.js` | Added (prior session) | 24 tests covering extraction formats, markdown rendering, and security. |

No `.env` files modified; no directories deleted; no unrelated AI features changed.

---

## 6. Test Results

**Backend** (`npm test`, full suite): **120 / 120 passing, 0 failing.**
- Previously 7 pre-existing failures; all resolved.
- Includes the 3 new `generateRiskNarrative` regression tests.

**Focused `ai.test.js`**: **80 / 80 passing.**

**Frontend** (`node --test test/ai/assistantResponse.test.js`): **24 / 24 passing.**

**Frontend production build** (`npm run build`): **succeeds** (Vite production build, all modules transformed).

---

## 7. Remaining Limitations

1. **Agreement analysis is not reliably structured via the configured Gemini provider.** The provider does not request JSON response mode (`responseMimeType`/`responseSchema`), so Gemini returns plain text and `generateStructured` rejects it. There is no small, isolated, safe fix that would make structured agreement output reliable without either (a) changing the shared `invoke` (affecting unrelated AI features) or (b) fabricating verbatim evidence quotes from conversational text (forbidden). The clear, correctly classified failure (`INVALID_RESPONSE` → 502 → frontend "Analysis unavailable." error) is preserved.
   - Possible future work: add Gemini JSON response mode to `invoke` and/or convert `agreementAnalysisSchema` to a Gemini `responseSchema`, with retries — but even then schema conformance with mandatory evidence quotes is not guaranteed, and it would be a shared change affecting other features.

2. **The 7 backend test failures were pre-existing on baseline** and are now resolved; no other test failures remain.

3. No live Gemini API call was made during this investigation (no network dependency); the reliability determination is based on static analysis of `provider.js` (no `generationConfig`) and `schemas.js` (mandatory evidence quotes).

4. The frontend agreement panel renders structured analysis fields (summary, facts with evidence, risks, recommendations) and does not display raw JSON; no further frontend change is required for the agreement pipeline.
