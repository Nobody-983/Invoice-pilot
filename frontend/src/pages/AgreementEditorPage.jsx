import React, { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { FileCheck2, Lock, Edit3, CheckCircle2, Hash, ArrowLeft } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate } from '../utils/format';
import { Button, GlassCard, StatusBadge } from '../components/ui/Primitives';

export default function AgreementEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { projects, acceptAgreement, requestAgreementRevision, roleView } = useApp();
  const project = projects.find((p) => p.id === id) || projects[0];
  const [revisionNote, setRevisionNote] = useState('');
  const [showRevisionBox, setShowRevisionBox] = useState(false);

  if (!project) return null;
  const isLocked = project.agreementStatus === 'FINALIZED';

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
          <h1 className="mt-1 text-2xl font-bold text-white">
            Mutual Agreement · v{project.agreementVersion}
          </h1>
          <p className="text-sm text-slate-400">{project.title}</p>
        </div>
        <StatusBadge status={project.agreementStatus} />
      </div>

      {/* Cryptographic Integrity Banner */}
      <GlassCard className="flex flex-wrap items-center justify-between gap-4 border-sky-500/25">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-400 shrink-0">
            <Hash className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
              Agreement SHA-256 Commitment
            </p>
            <p className="mt-1 break-all font-mono text-xs text-slate-300">
              {project.agreementHash}
            </p>
          </div>
        </div>
        {isLocked && (
          <div className="flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
            <Lock className="h-3.5 w-3.5" />
            Immutable Post-Acceptance
          </div>
        )}
      </GlassCard>

      {/* Terms Overview */}
      <GlassCard className="space-y-5">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-5 w-5 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">Agreed Terms & Protections</h2>
          </div>
          <span className="font-mono text-sm font-bold text-white tabular-nums">
            Total: {baseUnitsToDisplay(project.totalAmount, project.asset)}
          </span>
        </div>

        <p className="text-sm leading-relaxed text-slate-300">{project.description}</p>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
            <p className="text-[11px] uppercase text-slate-400">Revisions Included</p>
            <p className="mt-1 font-mono text-lg font-semibold text-white">
              {project.agreementTerms.revisionAllowance} per milestone
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
            <p className="text-[11px] uppercase text-slate-400">Client Review Window</p>
            <p className="mt-1 font-mono text-lg font-semibold text-white">
              {project.agreementTerms.reviewPeriodHours} hours
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
            <p className="text-[11px] uppercase text-slate-400">Grace Period</p>
            <p className="mt-1 font-mono text-lg font-semibold text-white">
              {project.agreementTerms.gracePeriodHours} hours
            </p>
          </div>
        </div>

        <div className="space-y-3 text-xs leading-relaxed text-slate-300">
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/60 p-3.5">
            <span className="font-semibold text-white">Refund Rules: </span>
            {project.agreementTerms.refundRule}
          </div>
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/60 p-3.5">
            <span className="font-semibold text-white">Dispute Policy: </span>
            {project.agreementTerms.disputeCondition}
          </div>
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/60 p-3.5">
            <span className="font-semibold text-white">Source Handover: </span>
            {project.agreementTerms.handoverRequirement}
          </div>
        </div>

        {/* Milestones Table */}
        <div>
          <h3 className="mb-3 text-sm font-semibold text-white">Milestone Schedule</h3>
          <div className="space-y-2">
            {project.milestones.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-obsidian-950/70 px-4 py-3 text-sm"
              >
                <div>
                  <p className="font-medium text-white">
                    #{m.index} · {m.title}
                  </p>
                  <p className="text-xs text-slate-400">{m.acceptanceCriteria}</p>
                </div>
                <div className="text-right">
                  <p className="font-mono font-semibold text-emerald-400 tabular-nums">
                    {baseUnitsToDisplay(m.amount, project.asset)}
                  </p>
                  <p className="text-[11px] text-slate-400">Due {formatDate(m.dueDate)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {showRevisionBox && !isLocked && (
          <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
            <label className="block text-xs font-medium text-amber-300">
              Requested Modification Notes (creates Agreement v{project.agreementVersion + 1})
            </label>
            <textarea
              rows={2}
              value={revisionNote}
              onChange={(e) => setRevisionNote(e.target.value)}
              placeholder="Specify timeline, criteria, or allocation adjustments..."
              className="w-full rounded-xl border border-slate-700 bg-obsidian-950 p-3 text-sm text-white"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setShowRevisionBox(false)}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  requestAgreementRevision(project.id, revisionNote);
                  setShowRevisionBox(false);
                  setRevisionNote('');
                }}
              >
                Submit Change Request
              </Button>
            </div>
          </div>
        )}

        {/* Action Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
          <span className="text-xs text-slate-400">
            Viewing as <strong className="text-slate-200 uppercase">{roleView}</strong>
          </span>
          <div className="flex items-center gap-3">
            {!isLocked ? (
              <>
                <Button variant="secondary" onClick={() => setShowRevisionBox((v) => !v)}>
                  <Edit3 className="h-4 w-4" />
                  Request Modification
                </Button>
                <Button variant="primary" onClick={() => acceptAgreement(project.id)}>
                  <CheckCircle2 className="h-4 w-4" />
                  Accept & Finalize Terms
                </Button>
              </>
            ) : (
              <Button variant="stellar" onClick={() => navigate(`/projects/${project.id}`)}>
                Proceed to Escrow Workspace
              </Button>
            )}
          </div>
        </div>
      </GlassCard>
    </div>
  );
}
