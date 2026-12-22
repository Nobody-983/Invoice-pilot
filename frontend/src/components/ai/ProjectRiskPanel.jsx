import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { api } from '../../services/api';
import { formatDate } from '../../utils/format';
import { Button, GlassCard } from '../ui/Primitives';
import {
  AiBadge,
  AiNotice,
  AiSpinner,
  RetryButton,
  getAiRequestError,
} from './AiShared';

const RISK_LEVEL_STYLES = {
  LOW: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200',
  MEDIUM: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
  HIGH: 'border-rose-500/30 bg-rose-500/10 text-rose-200',
  CRITICAL: 'border-rose-400/50 bg-rose-600/20 text-rose-100',
};

const SEVERITY_STYLES = {
  LOW: 'border-slate-600/50 bg-slate-700/30 text-slate-200',
  MEDIUM: 'border-amber-500/30 bg-amber-500/10 text-amber-200',
  HIGH: 'border-rose-500/30 bg-rose-500/10 text-rose-200',
  CRITICAL: 'border-rose-400/50 bg-rose-600/20 text-rose-100',
};

function RiskLevelBadge({ level }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold uppercase tracking-[0.1em] ${
        RISK_LEVEL_STYLES[level] || RISK_LEVEL_STYLES.LOW
      }`}
    >
      {level || 'UNKNOWN'}
    </span>
  );
}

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

export default function ProjectRiskPanel({ project }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  useEffect(() => {
    setResult(null);
    setError(null);
    setLoading(false);
  }, [project?.id]);

  const runAnalysis = async () => {
    if (!project?.id) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.analyzeProjectRisk(project.id);
      setResult(data);
    } catch (err) {
      setResult(null);
      setError(getAiRequestError(err, 'Risk analysis failed'));
    } finally {
      setLoading(false);
    }
  };

  const assessment = result?.assessment || null;

  return (
    <GlassCard className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b divider-soft pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-300">
            <ShieldAlert className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-bold text-white">
                Project Risk Intelligence
              </h2>
              <span className="inline-flex items-center rounded-full border border-sky-500/25 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-sky-200">
                Deterministic
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Explainable risk score calculated from stored project records. Observed facts are
              separated from inferred risks. Optional AI explanation never changes the score.
            </p>
          </div>
        </div>
        {assessment && (
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            disabled={loading}
            onClick={runAnalysis}
          >
            Re-analyze
          </Button>
        )}
      </div>

      {loading && (
        <AiNotice tone="info">
          <AiSpinner label="Calculating deterministic risk factors from project records…" />
        </AiNotice>
      )}

      {error && !loading && (
        <AiNotice
          tone="error"
          action={<RetryButton onClick={runAnalysis} label="Retry" />}
        >
          <span className="font-semibold">Risk analysis unavailable.</span> {error.message}
          {error.code && (
            <span className="ml-1 font-mono text-[10px] text-rose-300">({error.code})</span>
          )}
        </AiNotice>
      )}

      {!loading && !error && !assessment && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-800/80 bg-obsidian-950/40 p-4">
          <p className="max-w-xl text-xs leading-relaxed text-slate-400">
            Run the deterministic risk check to review overdue work, revision pressure, review
            delays, dispute indicators and payment delays supported by this project&apos;s stored
            records. This works even when AI is disabled.
          </p>
          <Button variant="secondary" size="sm" onClick={runAnalysis} disabled={!project?.id}>
            <ShieldAlert className="h-3.5 w-3.5" /> Analyze project risk
          </Button>
        </div>
      )}

      {!loading && !error && assessment && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-800/80 bg-obsidian-950/50 p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <RiskLevelBadge level={assessment.riskLevel} />
                  <span className="font-mono text-[10.5px] text-slate-500">
                    {assessment.engineVersion} · {formatDate(assessment.generatedAt)}
                  </span>
                  <span className="inline-flex items-center rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                    Read-only
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-300">{assessment.summary}</p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Risk score
                </p>
                <p className="font-mono text-3xl font-semibold leading-none text-white tabular-nums">
                  {assessment.score}
                  <span className="text-sm font-normal text-slate-500">/100</span>
                </p>
              </div>
            </div>
          </div>

          {assessment.factors?.length === 0 ? (
            <AiNotice tone="success">
              <p className="font-semibold">No deterministic risk factors identified.</p>
              <p className="mt-1 text-[11px] opacity-80">
                No rules triggered from the currently stored project records. This is not a
                guarantee of project success.
              </p>
            </AiNotice>
          ) : (
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Factors ({assessment.factors.length})
              </h3>
              {assessment.factors.map((factor) => (
                <div
                  key={factor.code}
                  className="space-y-2.5 rounded-2xl border border-slate-800/80 bg-obsidian-950/60 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-white">{factor.title}</span>
                      <SeverityTag severity={factor.severity} />
                      <span className="rounded-full border border-slate-700/70 px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                        {factor.category}
                      </span>
                    </div>
                    <span className="font-mono text-[10.5px] text-slate-400">
                      +{factor.scoreImpact} pts
                    </span>
                  </div>

                  <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/60 p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Observed facts (from project records)
                    </p>
                    <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed text-slate-300">
                      {factor.observedFacts.map((fact, idx) => (
                        <li key={`${factor.code}-fact-${idx}`}>{fact}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.04] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-300/80">
                      Inferred risk (explanation)
                    </p>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-slate-300">
                      {factor.inferredRisk}
                    </p>
                  </div>

                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.04] p-3">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300/80">
                      Recommended action
                    </p>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-slate-300">
                      {factor.recommendation}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {assessment.recommendedActions?.length > 0 && (
            <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/40 p-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Recommended actions
              </h3>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed text-slate-300">
                {assessment.recommendedActions.map((action, idx) => (
                  <li key={`action-${idx}`}>{action}</li>
                ))}
              </ul>
            </div>
          )}

          {result.aiNarrative ? (
            <div className="space-y-2.5 rounded-xl border border-violet-500/20 bg-violet-500/[0.04] p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="h-4 w-4 text-violet-300" />
                <h3 className="font-display text-sm font-bold text-white">
                  AI explanation
                </h3>
                <AiBadge>Supplemental — does not change the score</AiBadge>
              </div>
              <p className="text-xs leading-relaxed text-slate-300">
                {result.aiNarrative.summary}
              </p>
              {result.aiNarrative.prioritizedActions?.length > 0 && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    AI prioritized follow-ups
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed text-slate-300">
                    {result.aiNarrative.prioritizedActions.map((action, idx) => (
                      <li key={`ai-action-${idx}`}>{action}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : result.meta?.aiNarrativeStatus === 'FAILED' ||
            result.meta?.aiNarrativeStatus === 'INVALID' ? (
            <AiNotice tone="warning">
              <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />
              The optional AI explanation was unavailable. The deterministic assessment above is
              complete and unchanged.
            </AiNotice>
          ) : result.meta?.aiNarrativeStatus === 'DISABLED' ? (
            <p className="text-[11px] text-slate-500">
              AI explanation is disabled on this server. The deterministic assessment above is
              complete.
            </p>
          ) : null}

          <p className="border-t divider-soft pt-3 text-[10.5px] leading-relaxed text-slate-500">
            {result.meta?.disclaimer || assessment.summary}
          </p>
        </div>
      )}

      {!assessment && !loading && !error && (
        <p className="text-[10.5px] leading-relaxed text-slate-500">
          Risk rules use only stored records and deterministic scoring. They do not modify
          milestones, agreements, escrow or payments.
        </p>
      )}
    </GlassCard>
  );
}
