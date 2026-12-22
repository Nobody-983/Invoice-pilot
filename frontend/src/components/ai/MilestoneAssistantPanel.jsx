import React, { useState } from 'react';
import {
  CheckCircle2,
  ListChecks,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { api } from '../../services/api';
import {
  baseUnitsToDisplay,
  displayToBaseUnits,
} from '../../utils/format';
import { Button, GlassCard } from '../ui/Primitives';
import {
  AiBadge,
  AiDisabledNotice,
  AiNotice,
  AiSpinner,
  RetryButton,
  getAiRequestError,
  useAiStatus,
} from './AiShared';

const MAX_BUDGET_UNITS = 9223372036854775807n;

function dateInputToIso(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return null;
  const date = new Date(`${dateStr}T23:59:59.000Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export default function MilestoneAssistantPanel({
  asset = 'USDC',
  initialDescription = '',
  initialDeliverables = '',
  initialBudget = '',
  initialCompletionDate = '',
  onApply,
}) {
  const { status, loading: statusLoading, error: statusError, reload: reloadStatus } =
    useAiStatus();
  const [description, setDescription] = useState(initialDescription || '');
  const [deliverablesText, setDeliverablesText] = useState(initialDeliverables || '');
  const [budget, setBudget] = useState(
    initialBudget || (initialCompletionDate ? '' : '')
  );
  const [completionDate, setCompletionDate] = useState(initialCompletionDate || '');
  const [clientRequirements, setClientRequirements] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [applied, setApplied] = useState(false);
  const [lastRequest, setLastRequest] = useState(null);

  const configured = Boolean(status?.configured);

  const buildPayload = () => {
    const trimmedDescription = description.trim();
    const deliverables = deliverablesText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    if (trimmedDescription.length < 10) {
      return { error: 'Describe the project using at least 10 characters.' };
    }
    if (!deliverables.length) {
      return { error: 'Add at least one deliverable (one per line).' };
    }
    if (deliverables.length > 20) {
      return { error: 'List at most 20 deliverables.' };
    }
    if (!/^\d+(\.\d{0,7})?$/.test(String(budget).trim())) {
      return { error: 'Enter a positive budget amount (up to 7 decimal places).' };
    }
    const budgetUnits = displayToBaseUnits(budget);
    if (BigInt(budgetUnits) <= 0n || BigInt(budgetUnits) > MAX_BUDGET_UNITS) {
      return { error: 'Budget must be a positive amount within the supported range.' };
    }
    const completionIso = dateInputToIso(completionDate);
    if (!completionIso) {
      return { error: 'Choose an expected completion date.' };
    }
    if (new Date(completionIso).getTime() <= Date.now()) {
      return { error: 'Expected completion date must be in the future.' };
    }
    return {
      payload: {
        projectDescription: trimmedDescription,
        deliverables,
        budgetUnits,
        assetCode: asset,
        expectedCompletionDate: completionIso,
        clientRequirements: clientRequirements.trim(),
      },
    };
  };

  const handleSuggest = async (overridePayload = null) => {
    let payload = overridePayload;
    if (!payload) {
      const built = buildPayload();
      if (built.error) {
        setError({ message: built.error, code: null });
        return;
      }
      payload = built.payload;
    }
    setLoading(true);
    setError(null);
    setApplied(false);
    setLastRequest(payload);
    try {
      const data = await api.suggestMilestones(payload);
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(getAiRequestError(err, 'Milestone suggestion failed'));
    } finally {
      setLoading(false);
    }
  };

  const handleApply = () => {
    if (!result?.suggestions?.milestones?.length || !onApply) return;
    onApply(result.suggestions);
    setApplied(true);
  };

  return (
    <GlassCard className="space-y-5 border-violet-500/20">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b divider-soft pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-violet-400/25 bg-violet-500/10 text-violet-300">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-bold text-white">
                Milestone Assistant
              </h2>
              <AiBadge />
            </div>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">
              Suggest milestone titles, acceptance criteria and deadlines from your project brief.
              The server allocates the exact budget with integer math so the suggested amounts sum
              to your budget. Nothing changes until you review and apply suggestions to the form.
            </p>
          </div>
        </div>
      </div>

      {statusLoading && <AiSpinner label="Checking AI availability…" />}

      {!statusLoading && statusError && (
        <AiNotice
          tone="error"
          action={<RetryButton onClick={reloadStatus} label="Check again" />}
        >
          {statusError}
        </AiNotice>
      )}

      {!statusLoading && !statusError && !configured && (
        <AiDisabledNotice feature="Milestone Assistant" />
      )}

      {!statusLoading && !statusError && configured && (
        <>
          <div className="space-y-3">
            <div>
              <label className="field-label" htmlFor="milestone-ai-description">
                Project description
              </label>
              <textarea
                id="milestone-ai-description"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="field-textarea text-xs"
                placeholder="Describe the project scope, goals and constraints…"
                maxLength={5000}
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="field-label" htmlFor="milestone-ai-budget">
                  Budget ({asset})
                </label>
                <input
                  id="milestone-ai-budget"
                  type="text"
                  inputMode="decimal"
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className="field-input field-input-mono"
                  placeholder="e.g. 2000"
                />
              </div>
              <div>
                <label className="field-label" htmlFor="milestone-ai-completion">
                  Expected completion
                </label>
                <input
                  id="milestone-ai-completion"
                  type="date"
                  value={completionDate}
                  onChange={(e) => setCompletionDate(e.target.value)}
                  className="field-input"
                />
              </div>
              <div className="sm:col-span-1 sm:self-end">
                <p className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 px-3 py-2 text-[10.5px] leading-relaxed text-slate-500">
                  Amounts are computed server-side from relative effort weights and must sum
                  exactly to {baseUnitsToDisplay(displayToBaseUnits(budget || '0'), asset)}.
                </p>
              </div>
            </div>

            <div>
              <label className="field-label" htmlFor="milestone-ai-deliverables">
                Deliverables (one per line)
              </label>
              <textarea
                id="milestone-ai-deliverables"
                rows={3}
                value={deliverablesText}
                onChange={(e) => setDeliverablesText(e.target.value)}
                className="field-textarea text-xs"
                placeholder={'Design mockups\nResponsive website\nCMS integration and handover'}
              />
            </div>

            <div>
              <label className="field-label" htmlFor="milestone-ai-requirements">
                Client requirements (optional)
              </label>
              <textarea
                id="milestone-ai-requirements"
                rows={2}
                value={clientRequirements}
                onChange={(e) => setClientRequirements(e.target.value)}
                className="field-textarea text-xs"
                placeholder="Accessibility, performance, brand, compliance or handover requirements…"
                maxLength={3000}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-[10.5px] text-slate-500">
                  Suggestions are read-only until you apply them. AI never creates or funds a
                  project.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setDescription(initialDescription || '');
                    setDeliverablesText(initialDeliverables || '');
                    setBudget(initialBudget || '');
                    setCompletionDate(initialCompletionDate || '');
                    setError(null);
                  }}
                  className="rounded-lg border border-slate-700/70 bg-slate-800/50 px-2 py-1 text-[10.5px] font-medium text-slate-300 transition hover:border-slate-500/60 hover:text-white"
                >
                  Use current form values
                </button>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={loading}
                disabled={loading}
                onClick={() => handleSuggest()}
              >
                <Wand2 className="h-3.5 w-3.5" /> Suggest milestones
              </Button>
            </div>
          </div>

          {loading && (
            <AiNotice tone="info">
              <AiSpinner label="Generating suggested milestones and allocating the budget…" />
            </AiNotice>
          )}

          {error && !loading && (
            <AiNotice
              tone="error"
              action={
                lastRequest ? (
                  <RetryButton onClick={() => handleSuggest(lastRequest)} label="Retry" />
                ) : null
              }
            >
              <span className="font-semibold">Could not generate suggestions.</span>{' '}
              {error.message}
              {error.code && (
                <span className="ml-1 font-mono text-[10px] text-rose-300">({error.code})</span>
              )}
            </AiNotice>
          )}

          {!loading && !error && !result && (
            <p className="rounded-xl border border-dashed border-slate-800/80 bg-obsidian-950/40 p-4 text-xs text-slate-500">
              Fill in the brief above and choose “Suggest milestones”. Suggestions will appear
              here for review before anything is applied to the form.
            </p>
          )}

          {result && !loading && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <AiBadge>AI suggestions — review before applying</AiBadge>
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> Allocations sum exactly to budget
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[10.5px] text-slate-500">
                    {baseUnitsToDisplay(result.suggestions.budgetUnits, result.suggestions.assetCode)}{' '}
                    budget
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setResult(null);
                      setApplied(false);
                      setError(null);
                    }}
                  >
                    Clear
                  </Button>
                </div>
              </div>

              <AiNotice tone="muted">
                <p>{result.meta?.disclaimer}</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Nothing has been saved. Apply suggestions only if you want them copied into the
                  editable milestone fields below; you must still review and submit the form.
                </p>
              </AiNotice>

              {result.suggestions.assumptions?.length > 0 && (
                <div className="rounded-xl border border-sky-500/20 bg-sky-500/[0.04] p-3.5">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wider text-sky-300">
                    Assumptions made by the model
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed text-slate-300">
                    {result.suggestions.assumptions.map((assumption, idx) => (
                      <li key={`assumption-${idx}`}>{assumption}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-3">
                {result.suggestions.milestones.map((m, idx) => (
                  <div
                    key={`suggested-${idx}`}
                    className="rounded-2xl border border-slate-800/80 bg-obsidian-950/60 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-violet-300">
                            Milestone {idx + 1}
                          </span>
                          {m.dueAt && (
                            <span className="font-mono text-[10.5px] text-slate-500">
                              Due {new Date(m.dueAt).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-sm font-semibold text-white">{m.title}</p>
                        {m.description && (
                          <p className="mt-1 text-xs leading-relaxed text-slate-400">
                            {m.description}
                          </p>
                        )}
                      </div>
                      <div className="text-right">
                        <p className="font-mono text-sm font-semibold text-emerald-300 tabular-nums">
                          {baseUnitsToDisplay(
                            m.amountUnits,
                            result.suggestions.assetCode
                          )}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                          {m.amountUnits} base units
                        </p>
                      </div>
                    </div>
                    <div className="mt-2.5 rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3 text-xs text-slate-300">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                        Acceptance criteria
                      </p>
                      <p className="mt-1 leading-relaxed">{m.acceptanceCriteria}</p>
                    </div>
                  </div>
                ))}
              </div>

              {applied && (
                <AiNotice tone="success">
                  Suggestions were copied into the editable milestone fields below. Review and edit
                  them before submitting the form — nothing has been created or funded yet.
                </AiNotice>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t divider-soft pt-3">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <ListChecks className="h-3.5 w-3.5" />
                  {result.suggestions.milestones.length} suggested milestone
                  {result.suggestions.milestones.length === 1 ? '' : 's'} ·{' '}
                  {result.suggestions.sumUnits === result.suggestions.budgetUnits
                    ? 'budget balanced'
                    : 'budget mismatch'}
                </div>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={!onApply}
                  onClick={handleApply}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Apply suggestions to form
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </GlassCard>
  );
}
