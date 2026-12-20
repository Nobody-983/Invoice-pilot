import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  FolderKanban,
  Plus,
  ArrowUpRight,
  Clock,
  ShieldCheck,
  FileCheck2,
  Coins,
  Briefcase,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate, truncateAddress } from '../utils/format';
import { Button, EmptyState, GlassCard, PageHeader, Skeleton, StatusBadge } from '../components/ui/Primitives';
import { MilestoneProgressBar } from '../components/charts/FinancialCharts';

export default function ProjectsPage() {
  const { projects, availableJobs, dataLoading, user, acceptJob } = useApp();
  const navigate = useNavigate();
  const [acceptingId, setAcceptingId] = useState(null);
  const isEmployer = user?.role === 'client';

  const handleAccept = async (jobId) => {
    setAcceptingId(jobId);
    try {
      await acceptJob(jobId);
    } catch {
      // toast handled in context
    } finally {
      setAcceptingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={isEmployer ? 'Employer jobs' : 'Funded work & protected engagements'}
        title={isEmployer ? 'Jobs & Projects' : 'Projects & Jobs'}
        description={
          isEmployer
            ? 'Post jobs with mandatory upfront USDC or XLM escrow, then review submissions and release payment on approval.'
            : 'Browse funded jobs available to accept and manage your active escrow-protected projects.'
        }
        actions={
          <Button variant="primary" size="sm" onClick={() => navigate('/projects/new')}>
            <Plus className="h-3.5 w-3.5" /> {isEmployer ? 'Post a funded job' : 'New protected project'}
          </Button>
        }
      />

      {!isEmployer && availableJobs.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Briefcase className="h-4 w-4 text-sky-400" />
            <h2 className="font-display text-base font-bold text-white">
              Available funded jobs
            </h2>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            {availableJobs.map((job, idx) => (
              <motion.div
                key={job.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: idx * 0.06, ease: 'easeOut' }}
              >
                <GlassCard hover className="space-y-3 border-sky-500/25">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        to={`/projects/${job.id}`}
                        className="font-display text-[15px] font-bold text-white hover:text-emerald-300"
                      >
                        {job.title}
                      </Link>
                      <p className="mt-1 text-xs text-slate-400">
                        Employer: {job.clientName} · Due {formatDate(job.deadline)}
                      </p>
                    </div>
                    <StatusBadge status="FUNDED" />
                  </div>
                  <p className="line-clamp-2 text-xs leading-relaxed text-slate-400">
                    {job.description}
                  </p>
                  <MilestoneProgressBar milestones={job.milestones} />
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t divider-soft pt-3">
                    <span className="font-mono text-sm font-semibold text-emerald-400">
                      {baseUnitsToDisplay(job.totalAmount, job.asset)} funded in escrow
                    </span>
                    <div className="flex gap-2">
                      <Link to={`/projects/${job.id}`}>
                        <Button variant="secondary" size="sm">
                          Details <ArrowUpRight className="h-3.5 w-3.5" />
                        </Button>
                      </Link>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={acceptingId === job.id}
                        onClick={() => handleAccept(job.id)}
                      >
                        Accept job
                      </Button>
                    </div>
                  </div>
                </GlassCard>
              </motion.div>
            ))}
          </div>
        </div>
      )}

      {dataLoading && projects.length === 0 ? (
        <div className="grid gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-48 w-full" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={isEmployer ? 'No jobs yet' : 'No projects yet'}
          description={
            isEmployer
              ? 'Post a job, fund the escrow with USDC, and wait for the assigned freelancer to accept it.'
              : 'Browse available funded jobs or create a protected project with a client wallet and mutually accepted terms.'
          }
          action={
            <Button variant="primary" size="sm" onClick={() => navigate('/projects/new')}>
              <Plus className="h-3.5 w-3.5" /> {isEmployer ? 'Post a job' : 'Create project'}
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((p, idx) => {
            const releasedCount = p.milestones.filter((m) => m.status === 'RELEASED').length;
            return (
              <motion.div
                key={p.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.3, delay: idx * 0.05 }}
              >
                <GlassCard hover className="flex flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      to={`/projects/${p.id}`}
                      className="font-display text-[16px] font-bold text-white transition-colors hover:text-emerald-300"
                    >
                      {p.title}
                    </Link>
                    <p className="mt-1 text-xs text-slate-400">
                      Client: {p.clientName} ·{' '}
                      <span className="font-mono">{truncateAddress(p.clientWalletAddress)}</span>
                    </p>
                  </div>
                  {p.jobOrigin === 'EMPLOYER_REQUEST' && !p.freelancerAcceptedAt ? (
                    <StatusBadge
                      status={p.escrow?.status === 'FUNDED' ? 'AWAITING_ACCEPTANCE' : 'AWAITING_FUNDING'}
                    />
                  ) : (
                    <StatusBadge status={p.escrowStatus} />
                  )}
                </div>

                <p className="line-clamp-2 text-xs leading-relaxed text-slate-400">
                  {p.description}
                </p>

                {p.jobOrigin === 'EMPLOYER_REQUEST' && !p.freelancerAcceptedAt && (
                  <p className="rounded-lg border border-sky-500/20 bg-sky-500/[0.05] px-3 py-2 text-[11px] text-sky-200/90">
                    {p.escrow?.status === 'FUNDED'
                      ? 'Escrow is funded on-chain — waiting for the freelancer to accept this job.'
                      : 'Job is posted but not yet funded. Escrow must be funded before the freelancer can accept.'}
                  </p>
                )}

                <MilestoneProgressBar milestones={p.milestones} />

                <div className="flex flex-wrap items-center justify-between gap-3 border-t divider-soft pt-3 text-xs">
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-white tabular-nums">
                      <Coins className="h-3.5 w-3.5 text-emerald-400" />
                      {baseUnitsToDisplay(p.totalAmount, p.asset)}
                    </span>
                    <span className="text-slate-500">
                      {releasedCount}/{p.milestones.length} released
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                    <Clock className="h-3 w-3" /> {formatDate(p.deadline)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Link to={`/projects/${p.id}`}>
                    <Button variant="secondary" size="sm">
                      Open workspace <ArrowUpRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                  <Link to={`/projects/${p.id}/agreement`}>
                    <Button variant="ghost" size="sm">
                      <FileCheck2 className="h-3.5 w-3.5" /> Agreement v{p.agreementVersion}
                    </Button>
                  </Link>
                  <span className="ml-auto inline-flex items-center gap-1 text-[10.5px] text-slate-500">
                    <ShieldCheck className="h-3 w-3 text-emerald-400/80" />
                    {p.asset} · {p.network}
                  </span>
                </div>
              </GlassCard>
              </motion.div>
            );
          })}
        </div>
      )}
    </div>
  );
}
