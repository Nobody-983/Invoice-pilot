import React from 'react';
import { useParams, Link } from 'react-router-dom';
import { Clock, CheckCircle2, AlertTriangle, Lock, ArrowLeft } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate } from '../utils/format';
import { GlassCard, StatusBadge, Button } from '../components/ui/Primitives';

export default function MilestoneTimelinePage() {
  const { id } = useParams();
  const { projects } = useApp();
  const project = projects.find((p) => p.id === id) || projects[0];
  if (!project) return null;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <Link
            to={`/projects/${project.id}`}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Workspace
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-white">Milestone & Deadline Timeline</h1>
          <p className="text-sm text-slate-400">
            {project.title} · Review window: {project.agreementTerms.reviewPeriodHours}h · Grace period:{' '}
            {project.agreementTerms.gracePeriodHours}h
          </p>
        </div>
        <Link to={`/projects/${project.id}/review`}>
          <Button variant="primary" size="sm">Open Delivery Review</Button>
        </Link>
      </div>

      <div className="relative space-y-5 before:absolute before:left-5 before:top-4 before:bottom-4 before:w-px before:bg-slate-800">
        {project.milestones.map((m) => {
          const isReleased = m.status === 'RELEASED';
          const isDisputed = m.status === 'DISPUTED';
          const isLocked = m.status === 'LOCKED' || m.status === 'DRAFT';

          return (
            <div key={m.id} className="relative pl-14">
              <div
                className={`absolute left-1.5 top-5 flex h-7 w-7 items-center justify-center rounded-full border ${
                  isReleased
                    ? 'border-emerald-500/40 bg-emerald-500/20 text-emerald-300'
                    : isDisputed
                    ? 'border-rose-500/40 bg-rose-500/20 text-rose-300'
                    : isLocked
                    ? 'border-slate-700 bg-obsidian-900 text-slate-500'
                    : 'border-sky-500/40 bg-sky-500/20 text-sky-300'
                }`}
              >
                {isReleased ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : isDisputed ? (
                  <AlertTriangle className="h-4 w-4" />
                ) : isLocked ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Clock className="h-4 w-4" />
                )}
              </div>

              <GlassCard className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-400">MILESTONE {m.index}</span>
                      <StatusBadge status={m.status} />
                    </div>
                    <h2 className="mt-1 text-base font-semibold text-white">{m.title}</h2>
                  </div>
                  <div className="text-right">
                    <p className="font-mono text-base font-bold text-emerald-400 tabular-nums">
                      {baseUnitsToDisplay(m.amount, project.asset)}
                    </p>
                    <p className="text-xs text-slate-400">Due {formatDate(m.dueDate)}</p>
                  </div>
                </div>

                <p className="text-xs text-slate-300">{m.acceptanceCriteria}</p>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-xs text-slate-400">
                  <span>
                    Revisions used: {m.revisionsUsed}/{project.agreementTerms.revisionAllowance}
                  </span>
                  {m.deliverable ? (
                    <span className="text-emerald-300">
                      Submitted on time ({formatDate(m.deliverable.submittedAt)}) — protected from deadline auto-refund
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
