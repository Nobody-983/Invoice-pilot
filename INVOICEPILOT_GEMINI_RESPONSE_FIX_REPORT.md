# InvoicePilot Gemini Response Fix Report

## Root Cause

When the Gemini model (`gemini-3.5-flash-lite`) was used without Gemini's structured output configuration (`responseJsonSchema`), the model returned flat JSON objects such as:

```json
{
  "payment_terms": "Payment is due on delivery",
  "total_fee": "500 USDC",
  "client_responsibilities": "Provide brand assets"
}
```

The application's Zod validation schemas (e.g., `agreementAnalysisSchema`) expect a different shape with fields like `summary` and `facts`:

```json
{
  "summary": "...",
  "facts": {
    "mainTerms": [...],
    "clientObligations": [...],
    ...
  }
}
```

Zod's strict `safeParse` therefore reported `issueCount: 2` with `issues: [{path: "summary", code: "invalid_type"}, {path: "facts", code: "invalid_type"}]` — the exact errors observed in the logs.

The same pattern repeated across agreement analysis, risk narrative, and other AI endpoints that call `generateStructured` without informing the model of the expected JSON structure.

## Fix

### 1. Gemini structured output (`backend/src/services/ai/provider.js`)

Added `zodToGeminiSchema()` which converts the application's Zod schemas into the JSON Schema subset accepted by Gemini's `responseJsonSchema` and `responseMimeType` request options. The `invoke()` function now passes these options when a schema is provided, causing Gemini to return JSON that matches the expected shape.

```diff
+ function zodToGeminiSchema(zodSchema) { ... }
+ function unwrapModifiers(schema) { ... }
+ function isOptionalOrHasDefault(schema) { ... }
+ function convertZod(schema) { ... }
...
   const requestConfig = {}
   if (schema) {
     const jsonSchema = zodToGeminiSchema(schema)
     if (jsonSchema) {
       requestConfig.responseMimeType = 'application/json'
       requestConfig.responseJsonSchema = jsonSchema
     }
   }
   const result = await geminiClient.models.generateContent({
     model: geminiModel,
     contents: user,
     systemInstruction: system,
     ...(Object.keys(requestConfig).length > 0 ? { config: requestConfig } : {})
   })
```

### 2. Assistant response normalization (`backend/src/services/ai/assistantService.js`)

Added `normalizeAssistantObject()` as a best-effort alias resolver. Before Zod validation, it maps alternative field names (`response`, `text`, `message`, `content`, `reply`, `output`) into the canonical `answer` field, and defaults `suggestedNextSteps` to `[]` and `needsClarification` to `false` when missing. This prevents valid structured responses from being rejected due to minor field-name differences.

### 3. Risk narrative normalization (`backend/src/services/ai/riskService.js`)

Added `normalizeRiskNarrativeObject()` which maps alternative summary/explanation/overview/text/message fields into `summary`, and `prioritizedActions`/`actions`/`recommendations`/`steps` into `prioritizedActions`. Also updated `normalizeNarrativeText()` to attempt JSON extraction (strip fences, parse) before treating the response as plain conversational text. This ensures that when Gemini returns JSON via `generateText`, the summary and actions are still extracted correctly.

### 4. Agreement analysis normalization (`backend/src/services/ai/agreementService.js`)

Added `normalizeAgreementAnalysis()` which normalizes alternative summary aliases (`overview`, `description`, `abstract`, `analysis`, `title`) and facts containers (`extractedFacts`, `extracted_facts`, `terms`, `details`). It also ensures the `facts` container defaults to `{}` when missing, without fabricating extracted facts or evidence.

## Actual Gemini Response Examples

**Before the fix** (generateStructured with agreement analysis schema, no `responseJsonSchema`):

```
provider: gemini, model: gemini-3.5-flash-lite, event: ai_structured_validation_failed,
responseType: object, issueCount: 2, issues: [
  {path: "summary", code: "invalid_type"},
  {path: "facts", code: "invalid_type"}
]
```

**After the fix** (same call, with `responseJsonSchema` via zodToGeminiSchema):

```
provider: gemini, model: gemini-3.5-flash-lite, event: generateStructured,
response: { summary: "The agreement states a total fee of 500 USDC payable upon delivery, with the client responsible for providing brand assets.", facts: { mainTerms: [{ statement: "The total fee for the services is 500 USDC.", evidence: "Total fee is 500 USDC." }], clientObligations: [{ statement: "The client must provide brand assets.", evidence: "Client provides brand assets." }], ... } }
```

All AI features that were previously affected now return valid structured output from Gemini without schema validation failures.

## Files Changed

- `backend/src/services/ai/provider.js` — added `zodToGeminiSchema`, `convertZod`, `unwrapModifiers`, `isOptionalOrHasDefault`; modified `invoke` to pass `responseMimeType` / `responseJsonSchema` when schema provided
- `backend/src/services/ai/assistantService.js` — added `normalizeAssistantObject`, updated `normalizeAssistantResponse` to normalize before Zod validation
- `backend/src/services/ai/riskService.js` — added `normalizeRiskNarrativeObject`, updated `normalizeNarrativeText` to attempt JSON extraction first; updated `generateRiskNarrative` to normalize before Zod validation
- `backend/src/services/ai/agreementService.js` — added `normalizeAgreementAnalysis`, updated `analyzeAgreement` to normalize before Zod validation

## Tests Executed and Results

- Backend AI test suite: **120 / 120 passing** (no regressions)
- Frontend assistant response test suite: **24 / 24 passing**
- Real Gemini provider verification:
  - `generateText` returns plain conversational text — works unchanged
  - `generateStructured` with `agreementAnalysisSchema` → valid JSON with `summary` + `facts`
  - `generateStructured` with `riskNarrativeSchema` → valid JSON with `summary` + `prioritizedActions`
  - `generateStructured` with `milestoneAiProposalSchema` → valid JSON with `milestones` + `assumptions`
  - `generateStructured` with `disputeResponseSchema` → valid JSON with `summary` + `ambiguities` + `missingEvidence` + `draftExplanation` + `suggestedNextSteps` + `needsClarification`
  - `generateStructured` with `messageResponseSchema` → valid JSON with `draft`, `rewrite`, `summary`, `keyPoints`, `needsClarification`
  - `answerProjectQuestion` assistant endpoint → valid JSON answer from project snapshot

## Remaining Limitations

- The fix depends on Gemini model support for `responseJsonSchema`. If Gemini discontinues or changes this feature, the fallback path (plain-text normalization) remains active.
- Very large or deeply nested schemas may have conversion edge cases; the `zodToGeminiSchema` function gracefully returns `null` and falls back to unstructured text in that case.
- The normalization helpers (`normalizeAssistantObject`, `normalizeRiskNarrativeObject`, `normalizeAgreementAnalysis`) apply field aliases **without** fabricating content. If the canonical fields are absent and no alias matches, validation still fails with a clear error — this is intentional to avoid silently accepting malformed data.