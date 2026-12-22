import React, { useState } from 'react';
import {
  AlertTriangle,
  FileText,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { api } from '../../services/api';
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

const MAX_TEXT = 30000;

const FACT_SECTIONS = [
  ['mainTerms', 'Main terms'],
  ['clientObligations', 'Client obligations'],
  ['freelancerObligations', 'Freelancer obligations'],
  ['paymentTerms', 'Payment terms'],
  ['deadlines', 'Deadlines'],
  ['revisionLimits', 'Revision limits'],
];

const SEVERITY_STYLES = {
  LOW: 'border-slate-600/50 bg-slate-700/30 text-slate-200',
  MEDIUM: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
  HIGH: 'border-rose-500/30 bg-rose-500/10 text-rose-200',
};

function SeverityTag({ severity }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] ${
        SEVERITY_STYLES[severity] || SEVERITY_STYLES.LOW
      }`}
    >
      {severity || 'UNKNOWN'}
    </span>
  );
}

function EvidenceQuote({ evidence }) {
  if (!evidence) return null;
  return (
    <div className="mt-2 rounded-lg border border-slate-800/80 bg-obsidian-950/60 px-3 py-2 text-[11px] leading-relaxed text-slate-400">
      <span className="font-semibold uppercase tracking-wider text-[9.5px] text-slate-500">
        Supporting quote:{' '}
      </span>
      <span className="italic text-slate-300">“{evidence}”</span>
    </div>
  );
}

function FactList({ title, items }) {
  if (!items?.length) return null;
  return (
    <div>
      <h4 className="text-xs font-semibold text-white">{title}</h4>
      <ul className="mt-1.5 space-y-2">
        {items.map((item, idx) => (
          <li
            key={`${title}-${idx}`}
            className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3 text-xs text-slate-300"
          >
            <p className="leading-relaxed">{item.statement}</p>
            <EvidenceQuote evidence={item.evidence} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function AgreementIntelligencePanel({ project }) {
  const { status, loading: statusLoading, error: statusError, reload: reloadStatus } =
    useAiStatus();
  const [mode, setMode] = useState('project');
  const [agreementText, setAgreementText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [lastPayload, setLastPayload] = useState(null);

  const configured = Boolean(status?.configured);
  const tooLong = agreementText.length > MAX_TEXT;
  const canAnalyzeText = agreementText.trim().length > 0 && !tooLong && mode === 'text';

  const runAnalysis = async (payload) => {
    setLoading(true);
    setError(null);
    setLastPayload(payload);
    try {
      const data = await api.analyzeAgreement(payload);
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(getAiRequestError(err, 'Agreement analysis failed'));
    } finally {
      setLoading(false);
    }
  };

  const handleAnalyseText = () => {
    if (!canAnalyzeText) return;
    runAnalysis({ text: agreementText });
  };

  const handleAnalyseProject = () => {
    if (!project?.id) return;
    runAnalysis({ projectId: project.id });
  };

  const handleRetry = () => {
    if (lastPayload) runAnalysis(lastPayload);
  };

  return (
    <GlassCard className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b divider-soft pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-violet-400/25 bg-violet-500/10 text-violet-300">
            <Wand2 className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-bold text-white">
                Agreement Intelligence
              </h2>
              <AiBadge />
            </div>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">
              Optional AI analysis that extracts stated terms with supporting quotes and lists
              separate suggestions, gaps, ambiguities and risks. It never accepts, edits, signs
              or saves the agreement.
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
        <AiDisabledNotice feature="Agreement Intelligence" />
      )}

      {!statusLoading && !statusError && configured && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setMode('project')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                mode === 'project'
                  ? 'border-violet-400/40 bg-violet-500/15 text-violet-100'
                  : 'border-slate-700/70 bg-obsidian-950/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              <FileText className="h-3.5 w-3.5" /> Project agreement
            </button>
            <button
              type="button"
              onClick={() => setMode('text')}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                mode === 'text'
                  ? 'border-violet-400/40 bg-violet-500/15 text-violet-100'
                  : 'border-slate-700/70 bg-obsidian-950/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" /> Paste agreement text
            </button>
          </div>

          {mode === 'project' ? (
            <div className="space-y-3 rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-white">
                    Analyse latest agreement v{project?.agreementVersion || 1}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Sends only this project&apos;s stored agreement terms and milestone schedule
                    to the configured AI provider.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={loading}
                  disabled={loading || !project?.id}
                  onClick={handleAnalyseProject}
                >
                  <Wand2 className="h-3.5 w-3.5" /> Analyse agreement
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <label className="field-label" htmlFor="agreement-ai-text">
                Agreement text
              </label>
              <textarea
                id="agreement-ai-text"
                rows={7}
                value={agreementText}
                onChange={(e) => setAgreementText(e.target.value)}
                className="field-textarea text-xs"
                placeholder="Paste the agreement text here. Do not paste passwords, wallet seeds or private keys…"
                maxLength={MAX_TEXT + 1000}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`font-mono text-[10.5px] tabular-nums ${
                    tooLong ? 'text-rose-300' : 'text-slate-500'
                  }`}
                >
                  {agreementText.length.toLocaleString()} / {MAX_TEXT.toLocaleString()} characters
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={loading}
                  disabled={!canAnalyzeText || loading}
                  onClick={handleAnalyseText}
                >
                  <Wand2 className="h-3.5 w-3.5" /> Analyse pasted text
                </Button>
              </div>
            </div>
          )}

          {loading && (
            <AiNotice tone="info">
              <AiSpinner label="Analyzing agreement terms, quotes and risks…" />
            </AiNotice>
          )}

          {error && !loading && (
            <AiNotice
              tone="error"
              action={<RetryButton onClick={handleRetry} label="Retry" />}
            >
              <span className="font-semibold">Analysis unavailable.</span>{' '}
              {error.message}
              {error.code && (
                <span className="ml-1 font-mono text-[10px] text-rose-300">({error.code})</span>
              )}
            </AiNotice>
          )}

          {!loading && !error && !result && (
            <p className="rounded-xl border border-dashed border-slate-800/80 bg-obsidian-950/40 p-4 text-xs text-slate-500">
              No analysis yet. Run an analysis to see extracted facts with evidence quotes,
              missing information, ambiguities, risks and AI recommendations.
            </p>
          )}

          {result && !loading && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <AiBadge>AI analysis — verify against original</AiBadge>
                  <span className="font-mono text-[10.5px] text-slate-500">
                    {result.meta?.source === 'project'
                      ? `Project agreement v${result.meta?.agreementVersion ?? '—'}`
                      : 'Pasted agreement text'}
                  </span>
                  <span className="inline-flex items-center rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    Read-only
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={
                    result.meta?.source === 'project'
                      ? handleAnalyseProject
                      : handleAnalyseText
                  }
                  disabled={loading}
                >
                  <Sparkles className="h-3.5 w-3.5" /> Analyze again
                </Button>
              </div>

              <AiNotice tone="muted">
                <p>{result.meta?.disclaimer}</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Nothing in this panel is a verified contractual fact and no agreement action is
                  taken automatically. Recommendations are labeled separately from extracted
                  facts.
                </p>
              </AiNotice>

              {result.analysis.summary && (
                <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                    Summary
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                    {result.analysis.summary}
                  </p>
                </div>
              )}

              <section className="space-y-3 rounded-xl border border-slate-800/80 bg-obsidian-950/40 p-4">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-emerald-400" />
                  <h3 className="font-display text-sm font-bold text-white">
                    Extracted facts
                  </h3>
                  <span className="text-[10.5px] text-slate-500">
                    (from supplied text with supporting quotes)
                  </span>
                </div>

                {FACT_SECTIONS.some(([key]) => result.analysis.facts?.[key]?.length) ||
                result.analysis.facts?.milestones?.length ? (
                  <div className="space-y-4">
                    {FACT_SECTIONS.slice(0, 4).map(([key, label]) => (
                      <FactList key={key} title={label} items={result.analysis.facts?.[key]} />
                    ))}

                    {result.analysis.facts?.milestones?.length > 0 && (
                      <div>
                        <h4 className="text-xs font-semibold text-white">Milestone amounts &amp; dates</h4>
                        <ul className="mt-1.5 space-y-2">
                          {result.analysis.facts.milestones.map((m, idx) => (
                            <li
                              key={`milestone-${idx}`}
                              className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3 text-xs text-slate-300"
                            >
                              <p className="font-semibold text-white">{m.title}</p>
                              <div className="mt-1 grid gap-1 text-[11px] text-slate-400 sm:grid-cols-3">
                                <span>Amount: {m.amount || 'Not stated'}</span>
                                <span>Deadline: {m.deadline || 'Not stated'}</span>
                                <span>Revision limit: {m.revisionLimit || 'Not stated'}</span>
                              </div>
                              <EvidenceQuote evidence={m.evidence} />
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {FACT_SECTIONS.slice(4).map(([key, label]) => (
                      <FactList key={key} title={label} items={result.analysis.facts?.[key]} />
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    No contractual facts were extracted from the supplied content.
                  </p>
                )}
              </section>

              <div className="grid gap-4 md:grid-cols-2">
                <section className="space-y-2.5 rounded-xl border border-slate-800/80 bg-obsidian-950/40 p-4">
                  <h3 className="flex items-center gap-2 font-display text-sm font-bold text-white">
                    <AlertTriangle className="h-4 w-4 text-amber-400" /> Missing information
                  </h3>
                  {result.analysis.missingInformation?.length ? (
                    <ul className="space-y-2">
                      {result.analysis.missingInformation.map((item, idx) => (
                        <li
                          key={`missing-${idx}`}
                          className="rounded-lg border border-amber-500/15 bg-amber-500/[0.04] p-2.5 text-xs text-slate-300"
                        >
                          <p className="font-medium text-amber-100">{item.item}</p>
                          {item.whyItMatters && (
                            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                              {item.whyItMatters}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">None identified.</p>
                  )}
                </section>

                <section className="space-y-2.5 rounded-xl border border-slate-800/80 bg-obsidian-950/40 p-4">
                  <h3 className="font-display text-sm font-bold text-white">Ambiguities</h3>
                  {result.analysis.ambiguities?.length ? (
                    <ul className="space-y-2">
                      {result.analysis.ambiguities.map((item, idx) => (
                        <li
                          key={`ambiguity-${idx}`}
                          className="rounded-lg border border-sky-500/15 bg-sky-500/[0.04] p-2.5 text-xs text-slate-300"
                        >
                          <p className="italic text-sky-100">“{item.clause}”</p>
                          <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                            {item.explanation}
                          </p>
                          {item.questionToClarify && (
                            <p className="mt-1 text-[11px] text-slate-300">
                              Ask: {item.questionToClarify}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">None identified.</p>
                  )}
                </section>
              </div>

              <section className="space-y-2.5 rounded-xl border border-slate-800/80 bg-obsidian-950/40 p-4">
                <h3 className="font-display text-sm font-bold text-white">Potential risks</h3>
                {result.analysis.risks?.length ? (
                  <ul className="space-y-2">
                    {result.analysis.risks.map((risk, idx) => (
                      <li
                        key={`risk-${idx}`}
                        className="rounded-lg border border-rose-500/15 bg-rose-500/[0.04] p-2.5 text-xs text-slate-300"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-white">{risk.title}</span>
                          <SeverityTag severity={risk.severity} />
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                          {risk.explanation}
                        </p>
                        <EvidenceQuote evidence={risk.evidence} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">None identified.</p>
                )}
              </section>

              <section className="space-y-2.5 rounded-xl border border-violet-500/20 bg-violet-500/[0.04] p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Sparkles className="h-4 w-4 text-violet-300" />
                  <h3 className="font-display text-sm font-bold text-white">
                    AI recommendations
                  </h3>
                  <AiBadge>Suggestions only</AiBadge>
                </div>
                <p className="text-[11px] text-slate-400">
                  These are optional suggestions, not existing agreement terms or verified facts.
                </p>
                {result.analysis.recommendations?.length ? (
                  <ul className="space-y-2">
                    {result.analysis.recommendations.map((rec, idx) => (
                      <li
                        key={`rec-${idx}`}
                        className="rounded-lg border border-slate-800/80 bg-obsidian-950/60 p-2.5 text-xs text-slate-300"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-white">{rec.title}</span>
                          {rec.category && (
                            <span className="rounded-full border border-slate-700/70 px-2 py-0.5 text-[10px] uppercase tracking-wider text-slate-400">
                              {rec.category}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                          {rec.rationale}
                        </p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No recommendations returned.</p>
                )}
              </section>
            </div>
          )}
        </>
      )}
    </GlassCard>
  );
}
