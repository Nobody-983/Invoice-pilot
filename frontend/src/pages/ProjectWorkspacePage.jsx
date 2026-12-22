import React, { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ShieldCheck,
  FileCheck2,
  Clock,
  CheckCircle2,
  Scale,
  GitBranch,
  Lock,
  ExternalLink,
  ArrowLeft,
  Coins,
  AlertTriangle,
  Loader2,
  MessageSquare,
  Briefcase,
  Trash2,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  baseUnitsToDisplay,
  formatDate,
  shortHash,
  truncateAddress,
} from '../utils/format';
import {
  Button,
  EmptyState,
  GlassCard,
  PageHeader,
  StatusBadge,
} from '../components/ui/Primitives';
import ProjectRiskPanel from '../components/ai/ProjectRiskPanel';
import ProjectAssistantPanel from '../components/ai/ProjectAssistantPanel';

function StatusChip({ agreed, label }) {
  if (agreed) {
    return (
      <span className="inline-flex items-center gap-1 font-medium text-emerald-300">
        <CheckCircle2 className="h-3 w-3" />
        {label} agreed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 font-medium text-slate-400">
      <span className="h-1.5 w-1.5 rounded-full bg-slate-500" />
      {label} pending
    </span>
  );
}
import { MilestoneProgressBar } from '../components/charts/FinancialCharts';

const milestoneItemVariants = {
  hidden: { opacity: 0, y: 8 },
  visible: (i) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.3, delay: i * 0.05, ease: 'easeOut' },
  }),
};

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.04 },
  },
};

export default function ProjectWorkspacePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const {
    projects,
    user,
    fundEscrow,
    confirmHandover,
    confirm,
    notify,
    acceptJob,
    cancelJob,
    requestProjectDeletion,
    agreeProjectDeletion,
    rejectProjectDeletion,
    fetchProjectDeletionRequest,
    openConversationForProject,
  } = useApp();
  const [funding, setFunding] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [openingMessage, setOpeningMessage] = useState(false);
  const [handoverBusy, setHandoverBusy] = useState(false);
  const [deletionRequest, setDeletionRequest] = useState(null);
  const [deletionLoading, setDeletionLoading] = useState(false);
  const [agreeing, setAgreeing] = useState(false);
  const [rejecting, setRejecting] = useState(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const dr = await fetchProjectDeletionRequest(id);
      if (mounted) setDeletionRequest(dr);
    })();
    return () => {
      mounted = false;
    };
  }, [id, fetchProjectDeletionRequest]);

  const project = projects.find((p) => p.id === id);

  if (!project) {
    return (
      <EmptyState
        icon={FileCheck2}
        title="Project not found"
        description="This project does not exist or your wallet does not have access to it."
        action={
          <Button variant="secondary" size="sm" onClick={() => navigate('/projects')}>
            <ArrowLeft className="h-3.5 w-3.5" /> Back to projects
          </Button>
        }
      />
    );
  }

  const isClient =
    user?.wallet_address === project.clientWalletAddress ||
    user?.id === project.clientId;
  const isFreelancer = user?.id === project.freelancerId;

  const releasedAmount = BigInt(
    project.escrow?.released_amount_units ||
      project.milestones
        .filter((m) => m.status === 'RELEASED')
        .reduce((acc, m) => acc + BigInt(m.amount), 0n)
        .toString()
  );
  const total = BigInt(project.totalAmount);
  const remainingAmount = total > releasedAmount ? total - releasedAmount : 0n;
  const escrowReady = project.escrowStatus === 'CREATED';
  const isEmployerJob = project.jobOrigin === 'EMPLOYER_REQUEST';
  const awaitingAcceptance = isEmployerJob && !project.freelancerAcceptedAt;
  const escrowFunded =
    Boolean(project.escrow) && !['CREATED'].includes(project.escrow.status);
  const employerCanFund =
    isClient &&
    awaitingAcceptance &&
    (!project.escrow || project.escrow.status === 'CREATED' || project.escrowStatus === 'CREATED');
  const employerCanCancel =
    isClient && awaitingAcceptance && !escrowFunded;
  const freelancerCanAccept =
    isFreelancer && awaitingAcceptance && project.escrow?.status === 'FUNDED';
  const expiredSubmission = project.milestones.find((m) => m.reviewWindowExpired);

  const handleAcceptJob = async () => {
    setAccepting(true);
    try {
      await acceptJob(project.id);
    } catch {
      // toast handled in context
    } finally {
      setAccepting(false);
    }
  };

  const handleCancelJob = async () => {
    setCancelling(true);
    try {
      await cancelJob(project.id);
      navigate('/projects');
    } catch {
      // error surfaced via toast
    } finally {
      setCancelling(false);
    }
  };

  const handleRequestDeletion = async () => {
    setDeletionLoading(true);
    try {
      await requestProjectDeletion(project.id);
      const refreshed = await fetchProjectDeletionRequest(project.id);
      if (refreshed) setDeletionRequest(refreshed);
    } finally {
      setDeletionLoading(false);
    }
  };

  const handleAgreeDeletion = async () => {
    setAgreeing(true);
    try {
      await agreeProjectDeletion(project.id);
      const refreshed = await fetchProjectDeletionRequest(project.id);
      if (refreshed) setDeletionRequest(refreshed);
    } finally {
      setAgreeing(false);
    }
  };

  const handleRejectDeletion = async () => {
    setRejecting(true);
    try {
      await rejectProjectDeletion(project.id, '');
      const refreshed = await fetchProjectDeletionRequest(project.id);
      if (refreshed) setDeletionRequest(refreshed);
    } finally {
      setRejecting(false);
    }
  };

  const handleOpenMessage = async () => {
    setOpeningMessage(true);
    try {
      const conv = await openConversationForProject(project.id);
      navigate('/messages', { state: { conversationId: conv.id } });
    } catch {
      // toast handled
    } finally {
      setOpeningMessage(false);
    }
  };

  const handleFund = async () => {
    const ok = await confirm({
      title: 'Fund escrow on-chain',
      message: `Sign the Soroban create_escrow and fund_escrow transactions with your client wallet to deposit ${baseUnitsToDisplay(
        project.totalAmount,
        project.asset
      )} into contract custody.`,
      confirmLabel: 'Sign & fund escrow',
    });
    if (!ok) return;
    setFunding(true);
    try {
      await fundEscrow(project.id);
    } catch {
      // error surfaced via toast
    } finally {
      setFunding(false);
    }
  };

  const handleHandover = async () => {
    setHandoverBusy(true);
    try {
      await confirmHandover(project.id);
    } catch {
      // toast handled
    } finally {
      setHandoverBusy(false);
    }
  };

  const freelancerDone = Boolean(project.handoverFreelancerConfirmed);
  const clientDone = Boolean(project.handoverClientConfirmed);

  return (
    <div className="space-y-6">
      <Link
        to="/projects"
        className="inline-flex items-center gap-1.5 text-xs text-slate-400 transition hover:text-white"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Back to projects
      </Link>

      <GlassCard className="space-y-5">
        <motion.div
          className="flex flex-wrap items-start justify-between gap-4"
          variants={milestoneItemVariants}
          custom={0}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-2xl font-bold tracking-tight text-white">
                {project.title}
              </h1>
              {awaitingAcceptance ? (
                <StatusBadge
                  status={project.escrow?.status === 'FUNDED' ? 'AWAITING_ACCEPTANCE' : 'AWAITING_FUNDING'}
                />
              ) : (
                <StatusBadge status={project.escrowStatus} />
              )}
            </div>
            <p className="mt-1.5 text-sm text-slate-400">
              Client: <span className="text-slate-200">{project.clientName}</span>{' '}
              <span className="font-mono text-[11px] text-slate-500">
                ({truncateAddress(project.clientWalletAddress)})
              </span>{' '}
              · Deadline: <span className="text-slate-200">{formatDate(project.deadline)}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" loading={openingMessage} onClick={handleOpenMessage}>
              <MessageSquare className="h-3.5 w-3.5 text-sky-400" /> Message
            </Button>
            <Link to={`/projects/${project.id}/agreement`}>
              <Button variant="secondary" size="sm">
                <FileCheck2 className="h-3.5 w-3.5 text-sky-400" /> Agreement v
                {project.agreementVersion}
              </Button>
            </Link>
            <Link to={`/projects/${project.id}/timeline`}>
              <Button variant="secondary" size="sm">
                <Clock className="h-3.5 w-3.5" /> Timeline
              </Button>
            </Link>
            <Link to={`/projects/${project.id}/review`}>
              <Button variant="primary" size="sm">
                <CheckCircle2 className="h-3.5 w-3.5" /> Delivery &amp; review
              </Button>
            </Link>
            {employerCanCancel && (
              <Button variant="danger" size="sm" loading={cancelling} onClick={handleCancelJob}>
                {cancelling ? 'Cancelling…' : 'Cancel job'}
              </Button>
            )}
          </div>
        </motion.div>

        <MilestoneProgressBar milestones={project.milestones} />

        <div className="grid gap-3 pt-1 sm:grid-cols-4">
          {[
            ['Total escrow', baseUnitsToDisplay(project.totalAmount, project.asset), 'text-white'],
            ['Released', baseUnitsToDisplay(releasedAmount, project.asset), 'text-emerald-400'],
            ['Remaining protected', baseUnitsToDisplay(remainingAmount, project.asset), 'text-sky-400'],
            ['Network & asset', `${project.asset} · ${project.network}`, 'text-slate-200'],
          ].map(([label, value, color]) => (
            <div
              key={label}
              className="rounded-xl border border-slate-800/80 bg-obsidian-950/60 p-3.5"
            >
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                {label}
              </p>
              <p className={`mt-1.5 font-mono text-[15px] font-semibold tabular-nums ${color}`}>
                {value}
              </p>
            </div>
          ))}
        </div>

        {employerCanFund && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-400">
                <Coins className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  {escrowFunded
                    ? 'Escrow is funded'
                    : 'Fund escrow on-chain before the freelancer can accept'}
                </p>
                <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-400">
                  Deposit the full {baseUnitsToDisplay(project.totalAmount, project.asset)} budget
                  into the Soroban escrow contract. The job is not shown as secured or available
                  to accept until this on-chain transaction is confirmed.
                </p>
              </div>
            </div>
            {!escrowFunded && (
              <Button variant="primary" loading={funding} onClick={handleFund}>
                {funding
                  ? 'Signing & submitting…'
                  : `Deposit ${baseUnitsToDisplay(project.totalAmount, project.asset)}`}
              </Button>
            )}
          </div>
        )}

        {employerCanCancel ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 text-rose-400">
                <AlertTriangle className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Cancel this job before escrow funding
                </p>
                <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-400">
                  Only available while the freelancer has not accepted and escrow is not funded.
                  No on-chain funds are at risk. The Cancel job button is also in the actions bar above.
                </p>
              </div>
            </div>
            <Button variant="danger" loading={cancelling} onClick={handleCancelJob}>
              {cancelling ? 'Cancelling…' : 'Cancel Job'}
            </Button>
          </div>
        ) : isClient && isEmployerJob && escrowFunded ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-700/50 bg-slate-800/30 p-4 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
              <span className="font-medium text-slate-300">Job cannot be cancelled now</span>
            </div>
            <span className="text-slate-500">
              Escrow is already funded on-chain. Cancellation is blocked to protect the locked funds.
            </span>
          </div>
        ) : isClient && isEmployerJob ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-700/50 bg-slate-800/30 p-4 text-xs text-slate-400">
            <div className="flex items-center gap-2">
              <Clock className="h-3.5 w-3.5 text-slate-500" />
              <span className="font-medium text-slate-300">Cancellation window</span>
            </div>
            <span className="text-slate-500">
              {awaitingAcceptance
                ? 'You can cancel this job while the freelancer has not accepted and escrow is not funded.'
                : 'The freelancer has accepted, so cancellation is no longer available.'}
            </span>
          </div>
        ) : null}

        {deletionLoading && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-4">
            <div className="flex items-center gap-3">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              <span className="text-sm text-slate-300">Processing deletion request…</span>
            </div>
          </div>
        )}

        {!deletionLoading && deletionRequest && deletionRequest.status === 'REQUESTED' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/[0.06] p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10 text-amber-400">
                <UserCheck className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Deletion requested — awaiting partner agreement
                </p>
                <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-400">
                  {isFreelancer
                    ? 'You requested to archive this project. The client must also agree before deletion proceeds.'
                    : 'The freelancer requested to archive this project. You must agree before deletion proceeds.'}
                </p>
                <div className="mt-2 flex flex-wrap gap-3 text-[11px]">
                  <StatusChip
                    agreed={Boolean(deletionRequest.client_agreed_at)}
                    label="Client"
                  />
                  <StatusChip
                    agreed={Boolean(deletionRequest.freelancer_agreed_at)}
                    label="Freelancer"
                  />
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {!deletionRequest.client_agreed_at && isClient && (
                <Button
                  variant="outline"
                  size="sm"
                  loading={agreeing}
                  onClick={handleAgreeDeletion}
                >
                  {agreeing ? 'Agreeing…' : 'Agree to delete'}
                </Button>
              )}
              {!deletionRequest.freelancer_agreed_at && isFreelancer && (
                <Button
                  variant="outline"
                  size="sm"
                  loading={agreeing}
                  onClick={handleAgreeDeletion}
                >
                  {agreeing ? 'Agreeing…' : 'Agree to delete'}
                </Button>
              )}
              {deletionRequest.client_agreed_at || deletionRequest.freelancer_agreed_at ? (
                <span className="text-xs text-slate-400">
                  Awaiting the other party
                </span>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={rejecting}
                  onClick={handleRejectDeletion}
                >
                  {rejecting ? 'Rejecting…' : 'Reject'}
                </Button>
              )}
            </div>
          </div>
        )}

        {!deletionLoading && deletionRequest && deletionRequest.status === 'AGREED' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Both parties agreed — project archived
                </p>
                <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-400">
                  This project has been archived. All financial records and transaction history
                  are preserved. The project cannot be unarchived.
                </p>
              </div>
            </div>
          </div>
        )}

        {!deletionLoading && deletionRequest && deletionRequest.status === 'REJECTED' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-700/50 bg-slate-800/30 p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-600/30 bg-slate-800/50 text-slate-400">
                <XCircle className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Deletion request rejected
                </p>
                <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-400">
                  {deletionRequest.rejection_reason ? (
                    <span className="inline-flex items-center gap-1">Reason: <span className="font-mono text-slate-300">{deletionRequest.rejection_reason}</span></span>
                  ) : (
                    'The deletion request was rejected. The project remains active.'
                  )}
                </p>
              </div>
            </div>
          </div>
        )}

        {!deletionLoading && !deletionRequest && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-rose-500/25 bg-rose-500/10 text-rose-400">
                <Trash2 className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Request mutual project deletion
                </p>
                <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-slate-400">
                  Both you and your project partner must agree before the project is archived.
                  Escrow-funded projects cannot be deleted while funds are locked on-chain.
                  All financial records are preserved.
                </p>
              </div>
            </div>
            <Button variant="outline" size="sm" loading={deletionLoading} onClick={handleRequestDeletion}>
              Request deletion
            </Button>
          </div>
        )}

        {freelancerCanAccept && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/25 bg-sky-500/[0.06] p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/25 bg-sky-500/10 text-sky-400">
                <Briefcase className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Employer funded this job — accept to begin work
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  {baseUnitsToDisplay(project.totalAmount, project.asset)} is already locked in
                  escrow. Accepting confirms the terms and unlocks delivery submission.
                </p>
              </div>
            </div>
            <Button variant="primary" loading={accepting} onClick={handleAcceptJob}>
              Accept funded job
            </Button>
          </div>
        )}

        {isEmployerJob && awaitingAcceptance && project.escrow?.status === 'FUNDED' && isClient && (
          <div className="rounded-2xl border border-sky-500/25 bg-sky-500/[0.05] p-4 text-xs text-sky-200/90">
            Escrow is funded on-chain. Waiting for the assigned freelancer to accept this job —
            they cannot submit work until they accept.
          </div>
        )}

        {expiredSubmission && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-4 text-xs text-rose-200">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <div>
                <p className="font-semibold text-white">
                  Employer review window expired for “{expiredSubmission.title}”
                </p>
                <p className="mt-0.5 leading-relaxed">
                  Escrow funds remain locked. Nothing is auto-refunded or auto-paid. Open the
                  delivery workspace to review or open a dispute for resolver mediation.
                </p>
              </div>
            </div>
            <Link to={`/projects/${project.id}/review`}>
              <Button variant="danger" size="sm">
                Open review workspace
              </Button>
            </Link>
          </div>
        )}

        {escrowReady && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-500/25 bg-sky-500/[0.06] p-4">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-500/25 bg-sky-500/10 text-sky-400">
                <Lock className="h-4 w-4" />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Agreement finalized — escrow is ready for on-chain funding
                </p>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                  {isClient
                    ? `Your client wallet signs create_escrow + fund_escrow to lock ${baseUnitsToDisplay(
                        project.totalAmount,
                        project.asset
                      )} in Soroban contract custody.`
                    : 'Waiting for the client wallet to sign the Soroban funding transactions.'}
                </p>
              </div>
            </div>
            {isClient && (
              <Button variant="stellar" loading={funding} onClick={handleFund}>
                {funding ? 'Signing & submitting…' : 'Fund escrow on-chain'}
              </Button>
            )}
          </div>
        )}

        {project.escrow && project.escrow.status !== 'CREATED' && (
          <div className="grid gap-3 rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.04] p-4 text-xs sm:grid-cols-3">
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Escrow contract</p>
              <p className="mt-1 break-all font-mono text-[10.5px] text-slate-300">
                {project.escrow.contract_id || 'Not configured'}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-500">On-chain escrow ID</p>
              <p className="mt-1 font-mono text-[11px] text-slate-300">
                #{project.escrow.onchain_escrow_id || '—'}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wider text-slate-500">Funding tx</p>
              {project.escrow.funded_tx_hash ? (
                <a
                  href={`https://stellar.expert/explorer/testnet/tx/${project.escrow.funded_tx_hash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-1 inline-flex items-center gap-1 font-mono text-[10.5px] text-sky-400 hover:underline"
                >
                  {shortHash(project.escrow.funded_tx_hash)} <ExternalLink className="h-3 w-3" />
                </a>
              ) : (
                <p className="mt-1 text-slate-500">—</p>
              )}
            </div>
          </div>
        )}

        {project.status === 'ARCHIVED' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.05] p-4 text-xs text-emerald-200/90">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="font-medium">This project is archived</span>
            </div>
            <span className="text-emerald-200/80">
              Both parties agreed to deletion. All records are preserved and viewable.
            </span>
          </div>
        )}
      </GlassCard>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <ProjectRiskPanel project={project} />
        <ProjectAssistantPanel project={project} />
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <GlassCard className="space-y-4 lg:col-span-8">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-base font-bold text-white">Milestones</h2>
            <Link
              to="/disputes"
              className="inline-flex items-center gap-1.5 text-xs text-rose-300 hover:underline"
            >
              <Scale className="h-3.5 w-3.5" /> Open dispute
            </Link>
          </div>
          <motion.div
            className="space-y-2.5"
            initial="hidden"
            animate="visible"
            variants={{
              hidden: { opacity: 0 },
              visible: {
                opacity: 1,
                transition: { staggerChildren: 0.04 },
              },
            }}
          >
            {project.milestones.map((m, i) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-obsidian-950/60 p-4 transition hover:border-slate-700"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-[10px] text-slate-500">#{m.index}</span>
                    <span className="text-sm font-semibold text-white">{m.title}</span>
                    <StatusBadge status={m.status} />
                  </div>
                  <p className="max-w-xl text-xs leading-relaxed text-slate-400">
                    {m.acceptanceCriteria}
                  </p>
                  {m.deliverable?.previewUrl && (
                    <a
                      href={m.deliverable.previewUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-sky-400 hover:underline"
                    >
                      Evidence preview <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
                <div className="text-right">
                  <p className="font-mono text-sm font-semibold text-white tabular-nums">
                    {baseUnitsToDisplay(m.amount, project.asset)}
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-slate-500">
                    Due {formatDate(m.dueDate)}
                  </p>
                </div>
              </div>
            ))}
          </motion.div>
        </GlassCard>

        <GlassCard className="space-y-4 lg:col-span-4">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-emerald-400" />
            <h2 className="font-display text-base font-bold text-white">Source-code handover</h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            Source code stays protected during review. After payment release is verified on-chain,
            both parties confirm repository handover independently.
          </p>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-obsidian-950/60 p-3">
              <span className="text-slate-300">Freelancer repo transfer</span>
              {freelancerDone ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Confirmed
                </span>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={handoverBusy && isFreelancer}
                  disabled={!isFreelancer}
                  onClick={handleHandover}
                >
                  Mark sent
                </Button>
              )}
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800/80 bg-obsidian-950/60 p-3">
              <span className="text-slate-300">Client receipt sign-off</span>
              {clientDone ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Confirmed
                </span>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={handoverBusy && isClient}
                  disabled={!isClient}
                  onClick={handleHandover}
                >
                  Confirm receipt
                </Button>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3 text-[11px] leading-relaxed text-slate-400">
            <ShieldCheck className="mb-1 h-3.5 w-3.5 text-sky-400" />
            Repository transfer and on-chain payment are coordinated sequentially with dual
            confirmation; Soroban does not claim atomic repository ownership transfer.
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
