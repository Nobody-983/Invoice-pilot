import React from 'react';
import { useParams, Link } from 'react-router-dom';
import { Clock, CheckCircle2, AlertTriangle, Lock, ArrowLeft, CalendarDays } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate } from '../utils/format';
import { GlassCard, StatusBadge, Button, EmptyState } from '../components/ui/Primitives';

export default function MilestoneTimelinePage() {
  const { id } = useParams();
  const { projects } = useApp();
  const project = projects.find((p) => p.id === id);

  if (!project) {
    return (
      <EmptyState
        icon={CalendarDays}
        title="Timeline unavailable"
        description="This project does not exist or your wallet does not have access."
        action={
          <Link to="/projects">
            <Button variant="secondary" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to projects
            </Button>
          </Link>
        }
      />
    );
  }

  const terms = project.agreementTerms || {};

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            to={`/projects/${project.id}`}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 transition hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to workspace
          </Link>
          <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-white">
            Milestone &amp; deadline timeline
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            {project.title} · Review window: {terms.reviewPeriodHours ?? '—'}h · Grace period:{' '}
            {terms.gracePeriodHours ?? '—'}h
          </p>
        </div>
        <Link to={`/projects/${project.id}/review`}>
          <Button variant="primary" size="sm">
            Open delivery review
          </Button>
        </Link>
      </div>

      <div className="relative space-y-4 before:absolute before:bottom-6 before:left-5 before:top-6 before:w-px before:bg-slate-800">
        {project.milestones.map((m) => {
          const isReleased = m.status === 'RELEASED';
          const isDisputed = m.status === 'DISPUTED';
          const isLocked = m.status === 'LOCKED' || m.status === 'DRAFT';
          const isRevision = m.status === 'REVISION_REQUESTED';

          return (
            <div key={m.id} className="relative pl-14">
              <div
                className={`absolute left-1.5 top-5 z-10 flex h-7 w-7 items-center justify-center rounded-full border ${
                  isReleased
                    ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                    : isDisputed
                    ? 'border-rose-500/40 bg-rose-500/20 text-rose-300'
                    : isRevision
                    ? 'border-amber-500/40 bg-amber-500/20 text-amber-300'
                    : isLocked
                    ? 'border-slate-700 bg-obsidian-900 text-slate-500'
                    : 'border-sky-500/40 bg-sky-500/20 text-sky-300'
                }`}
              >
                {isReleased ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : isDisputed || isRevision ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : isLocked ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Clock className="h-4 w-4" />
                )}
              </div>

              <GlassCard hover className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                        Milestone {m.index}
                      </span>
                      <StatusBadge status={m.status} />
                    </div>
                    <h2 className="mt-1.5 font-display text-[15px] font-bold text-white">
                      {m.title}
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">
                      {m.acceptanceCriteria}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-base font-bold text-emerald-400 tabular-nums">
                      {baseUnitsToDisplay(m.amount, project.asset)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Due {formatDate(m.dueDate)}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t divider-soft pt-3 text-[11px] text-slate-400">
                  <span>
                    Revisions used: {m.revisionsUsed}/{terms.revisionAllowance ?? 0}
                  </span>
                  {m.deliverable ? (
                    <span className="text-emerald-300">
                      Submitted {formatDate(m.deliverable.submittedAt)} — protected from deadline
                      auto-refund
                    </span>
                  ) : (
                    <span>Awaiting submission before {formatDate(m.dueDate)}</span>
                  )}
                </div>
              </GlassCard>
            </div>
          );
        })}
      </div>
    </div>
  );
}
