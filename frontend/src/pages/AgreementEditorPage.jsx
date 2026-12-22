import React, { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  FileCheck2,
  Lock,
  Edit3,
  CheckCircle2,
  Hash,
  ArrowLeft,
  AlertTriangle,
  Wallet,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate, truncateAddress } from '../utils/format';
import {
  Button,
  EmptyState,
  GlassCard,
  PageHeader,
  StatusBadge,
} from '../components/ui/Primitives';
import AgreementIntelligencePanel from '../components/ai/AgreementIntelligencePanel';

export default function AgreementEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { projects, acceptAgreement, requestAgreementRevision, user } = useApp();
  const [revisionNote, setRevisionNote] = useState('');
  const [showRevisionBox, setShowRevisionBox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const project = projects.find((p) => p.id === id);

  if (!project) {
    return (
      <EmptyState
        icon={FileCheck2}
        title="Project not found"
        description="This agreement is unavailable or not shared with your wallet."
        action={
          <Button variant="secondary" size="sm" onClick={() => navigate('/projects')}>
            <ArrowLeft className="h-3.5 w-3.5" /> Back to projects
          </Button>
        }
      />
    );
  }

  const terms = project.agreementTerms || {};
  const isLocked = project.agreementStatus === 'FINALIZED';
  const isClient =
    user?.wallet_address === project.clientWalletAddress || user?.id === project.clientId;
  const agreement = project.latestAgreement;
  const acceptedByMe = isClient
    ? Boolean(agreement?.client_accepted_at)
    : Boolean(agreement?.freelancer_accepted_at);

  const handleAccept = async () => {
    setError('');
    setBusy(true);
    try {
      await acceptAgreement(project.id);
    } catch (err) {
      setError(err.message || 'Acceptance failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRevision = async () => {
    setError('');
    setBusy(true);
    try {
      await requestAgreementRevision(project.id, revisionNote || 'Revision requested.');
      setShowRevisionBox(false);
      setRevisionNote('');
    } catch (err) {
      setError(err.message || 'Revision request failed');
    } finally {
      setBusy(false);
    }
  };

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
            Mutual Agreement · v{project.agreementVersion}
          </h1>
          <p className="mt-1 text-sm text-slate-400">{project.title}</p>
        </div>
        <StatusBadge status={project.agreementStatus} />
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          {error}
        </div>
      )}

      <GlassCard className="flex flex-wrap items-center justify-between gap-4 border-sky-500/20">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-500/25 bg-sky-500/10 text-sky-400">
            <Hash className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-sky-300">
              Agreement SHA-256 commitment
            </p>
            <p className="mt-1 break-all font-mono text-[11px] leading-relaxed text-slate-300">
              {project.agreementHash || 'Pending hash'}
            </p>
          </div>
        </div>
        {isLocked && (
          <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[11px] font-medium text-emerald-300">
            <Lock className="h-3.5 w-3.5" /> Immutable post-acceptance
          </div>
        )}
      </GlassCard>

      <GlassCard className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b divider-soft pb-4">
          <div className="flex items-center gap-2">
            <FileCheck2 className="h-4 w-4 text-emerald-400" />
            <h2 className="font-display text-base font-bold text-white">
              Agreed terms &amp; protections
            </h2>
          </div>
          <span className="font-mono text-sm font-bold text-white tabular-nums">
            Total: {baseUnitsToDisplay(project.totalAmount, project.asset)}
          </span>
        </div>

        <p className="text-sm leading-relaxed text-slate-300">{project.description}</p>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/60 p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-slate-500">Revisions included</p>
            <p className="mt-1 font-mono text-lg font-semibold text-white">
              {terms.revisionAllowance ?? '—'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/60 p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-slate-500">Client review window</p>
            <p className="mt-1 font-mono text-lg font-semibold text-white">
              {terms.reviewPeriodHours ?? '—'}h
            </p>
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/60 p-3.5">
            <p className="text-[10px] uppercase tracking-wider text-slate-500">Grace period</p>
            <p className="mt-1 font-mono text-lg font-semibold text-white">
              {terms.gracePeriodHours ?? '—'}h
            </p>
          </div>
        </div>

        <div className="space-y-2.5 text-xs leading-relaxed text-slate-300">
          <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3.5">
            <span className="font-semibold text-white">Refund rules: </span>
            {terms.refundRule || '—'}
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3.5">
            <span className="font-semibold text-white">Dispute policy: </span>
            {terms.disputeCondition || '—'}
          </div>
          <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3.5">
            <span className="font-semibold text-white">Source handover: </span>
            {terms.handoverRequirement || '—'}
          </div>
        </div>

        <div>
          <h3 className="mb-3 text-sm font-semibold text-white">Milestone schedule</h3>
          <div className="overflow-hidden rounded-xl border border-slate-800/80">
            <table className="w-full text-left text-xs">
              <thead className="bg-obsidian-950/60 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Milestone</th>
                  <th className="px-4 py-2.5 font-semibold">Acceptance criteria</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
                  <th className="px-4 py-2.5 font-semibold">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {project.milestones.map((m) => (
                  <tr key={m.id}>
                    <td className="px-4 py-3 font-mono text-[10px] text-slate-500">#{m.index}</td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{m.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">{m.acceptanceCriteria}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-white tabular-nums">
                      {baseUnitsToDisplay(m.amount, project.asset)}
                    </td>
                    <td className="px-4 py-3 text-slate-400">{formatDate(m.dueDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="grid gap-3 rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3.5 text-[11px] sm:grid-cols-2">
          <div>
            <p className="uppercase tracking-wider text-slate-500">Freelancer signature</p>
            <p className="mt-1 flex items-center gap-1.5 text-slate-200">
              {agreement?.freelancer_accepted_at ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  Accepted {formatDate(agreement.freelancer_accepted_at)}
                </>
              ) : (
                'Pending acceptance'
              )}
            </p>
          </div>
          <div>
            <p className="uppercase tracking-wider text-slate-500">Client signature</p>
            <p className="mt-1 flex items-center gap-1.5 text-slate-200">
              {agreement?.client_accepted_at ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  Accepted {formatDate(agreement.client_accepted_at)} ·{' '}
                  {truncateAddress(project.clientWalletAddress)}
                </>
              ) : (
                'Pending acceptance'
              )}
            </p>
          </div>
        </div>

        {showRevisionBox && !isLocked && (
          <div className="space-y-2.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.05] p-4">
            <label className="field-label">Revision request note</label>
            <input
              className="field-input"
              value={revisionNote}
              onChange={(e) => setRevisionNote(e.target.value)}
              placeholder="Explain what should change in the next agreement version…"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setShowRevisionBox(false)}>
                Cancel
              </Button>
              <Button variant="secondary" size="sm" loading={busy} onClick={handleRevision}>
                Submit change request
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t divider-soft pt-4">
          <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
            <Wallet className="h-3.5 w-3.5 text-sky-400" />
            Viewing as {isClient ? 'client' : 'freelancer'} ·{' '}
            {truncateAddress(user?.wallet_address)}
          </span>
          <div className="flex flex-wrap items-center gap-2.5">
            {!isLocked ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={() => setShowRevisionBox((v) => !v)}
                >
                  <Edit3 className="h-3.5 w-3.5" /> Request modification
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  loading={busy}
                  disabled={acceptedByMe && !isLocked && false}
                  onClick={handleAccept}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {acceptedByMe ? 'Acceptance recorded — wait for other party' : 'Accept terms'}
                </Button>
              </>
            ) : (
              <Button variant="stellar" size="sm" onClick={() => navigate(`/projects/${project.id}`)}>
                Proceed to escrow workspace
              </Button>
            )}
          </div>
        </div>
      </GlassCard>

      <AgreementIntelligencePanel project={project} />
    </div>
  );
}
