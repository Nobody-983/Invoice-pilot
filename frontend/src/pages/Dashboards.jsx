import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ShieldCheck,
  Wallet,
  Clock,
  AlertCircle,
  ArrowUpRight,
  Plus,
  CheckCircle2,
  FileText,
  Landmark,
  CalendarClock,
  Coins,
  ExternalLink,
  MessageSquare,
  Bell,
  Briefcase,
  RotateCcw,
  Send,
  Inbox,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate, formatDateTime, shortHash } from '../utils/format';
import {
  Button,
  EmptyState,
  GlassCard,
  PageHeader,
  Skeleton,
  StatCard,
  StatusBadge,
} from '../components/ui/Primitives';
import { MilestoneProgressBar } from '../components/charts/FinancialCharts';

function formatUnitsSafe(units, asset = 'USDC') {
  try {
    return baseUnitsToDisplay(BigInt(units || '0'), asset);
  } catch {
    return baseUnitsToDisplay(0n, asset);
  }
}

function UpcomingDeadlinesPanel({ items }) {
  return (
    <GlassCard className="!p-0">
      <div className="flex items-center justify-between gap-3 px-5 py-4 sm:px-6">
        <div>
          <h2 className="font-display text-base font-bold text-white">Upcoming deadlines</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Funded milestones that are not yet settled
          </p>
        </div>
        <CalendarClock className="h-4 w-4 text-sky-400" />
      </div>
      {(!items || items.length === 0) ? (
        <div className="border-t divider-soft px-5 py-8 text-center text-xs text-slate-500 sm:px-6">
          No upcoming deadlines for funded work.
        </div>
      ) : (
        <div className="overflow-x-auto border-t divider-soft">
          <table className="w-full text-left text-sm">
            <thead className="bg-obsidian-950/40 text-[10px] uppercase tracking-[0.1em] text-slate-500">
              <tr>
                <th className="px-5 py-2.5 font-semibold">Milestone</th>
                <th className="px-5 py-2.5 font-semibold">Due</th>
                <th className="px-5 py-2.5 text-right font-semibold">Amount</th>
                <th className="px-5 py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {items.map((ms) => (
                <tr key={ms.id} className="hover:bg-white/[0.02]">
                  <td className="px-5 py-3">
                    <Link
                      to={`/projects/${ms.project_id}`}
                      className="text-[13px] font-medium text-white hover:text-emerald-300"
                    >
                      {ms.title}
                    </Link>
                    <p className="mt-0.5 text-[11px] text-slate-500">{ms.project_title}</p>
                  </td>
                  <td className="px-5 py-3 text-xs text-slate-400">{formatDate(ms.due_at)}</td>
                  <td className="px-5 py-3 text-right font-mono text-[12.5px] font-semibold text-white tabular-nums">
                    {formatUnitsSafe(ms.amount_units, ms.asset_code)}
                  </td>
                  <td className="px-5 py-3">
                    <StatusBadge status={ms.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </GlassCard>
  );
}

function RecentTransactionsPanel({ items }) {
  return (
    <GlassCard className="!p-0">
      <div className="flex items-center justify-between gap-3 px-5 py-4 sm:px-6">
        <div>
          <h2 className="font-display text-base font-bold text-white">Recent transactions</h2>
          <p className="mt-0.5 text-xs text-slate-400">Confirmed Stellar Testnet ledger events</p>
        </div>
        <Coins className="h-4 w-4 text-emerald-400" />
      </div>
      {(!items || items.length === 0) ? (
        <div className="border-t divider-soft px-5 py-8 text-center text-xs text-slate-500 sm:px-6">
          No transactions recorded yet.
        </div>
      ) : (
        <div className="max-h-[340px] divide-y divide-slate-800/70 overflow-y-auto border-t divider-soft">
          {items.map((tx) => (
            <div key={tx.id} className="flex items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-white">
                  {String(tx.tx_type || '').replace(/_/g, ' ')}
                </p>
                <p className="mt-0.5 truncate text-[10.5px] text-slate-500">
                  {tx.project_title} · {formatDateTime(tx.confirmed_at || tx.created_at)}
                </p>
              </div>
              <div className="text-right">
                <p className="font-mono text-xs font-semibold text-white tabular-nums">
                  {formatUnitsSafe(tx.amount_units, tx.asset_code)}
                </p>
                <a
                  href={`https://stellar.expert/explorer/testnet/tx/${tx.tx_hash}`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-sky-400 hover:underline"
                >
                  {shortHash(tx.tx_hash, 6, 4)} <ExternalLink className="h-2.5 w-2.5" />
                </a>
              </div>
            </div>
          ))}
        </div>
      )}
    </GlassCard>
  );
}

function NotificationsAndMessagesPanel() {
  const { notifications, markNotificationRead, conversations } = useApp();
  return (
    <GlassCard className="space-y-4">
      <div className="flex items-center gap-2">
        <Bell className="h-4 w-4 text-amber-400" />
        <h2 className="font-display text-base font-bold text-white">Notifications &amp; messages</h2>
      </div>
      <div className="space-y-2">
        {(notifications || []).length === 0 ? (
          <p className="rounded-xl border border-slate-800 bg-obsidian-950/50 px-3.5 py-3 text-xs text-slate-400">
            No notifications yet.
          </p>
        ) : (
          notifications.slice(0, 5).map((n) => (
            <button
              key={n.id}
              onClick={() => !n.read_at && markNotificationRead(n.id)}
              className={`block w-full rounded-xl border px-3.5 py-2.5 text-left ${
                n.read_at
                  ? 'border-slate-800/80 bg-obsidian-950/40'
                  : 'border-emerald-500/25 bg-emerald-500/[0.06]'
              }`}
            >
              <p className="text-xs font-semibold text-white">{n.title}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{n.body}</p>
            </button>
          ))
        )}
      </div>
      <div className="border-t divider-soft pt-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
            <MessageSquare className="h-3.5 w-3.5 text-sky-400" /> Recent messages
          </span>
          <Link to="/messages" className="text-[11px] text-sky-400 hover:underline">
            Open messages →
          </Link>
        </div>
        {(conversations || []).length === 0 ? (
          <p className="text-[11px] text-slate-500">
            No conversations yet. Start one from a project workspace.
          </p>
        ) : (
          <div className="space-y-1.5">
            {conversations.slice(0, 3).map((c) => (
              <Link
                key={c.id}
                to="/messages"
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-obsidian-950/40 px-3 py-2 text-[11px] hover:border-slate-700"
              >
                <span className="min-w-0">
                  <span className="block font-medium text-white">{c.other?.username}</span>
                  <span className="block truncate text-slate-500">
                    {c.lastMessage || 'No messages yet'}
                  </span>
                </span>
                {c.unreadCount > 0 && (
                  <span className="rounded-full bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] text-emerald-300">
                    {c.unreadCount}
                  </span>
                )}
              </Link>
            ))}
          </div>
        )}
      </div>
    </GlassCard>
  );
}

function ActiveProjectsGrid({ projects }) {
  const navigate = useNavigate();
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-display text-lg font-bold text-white">Active projects</h2>
        <Link to="/projects" className="text-xs text-sky-400 hover:underline">
          View all ({projects.length}) →
        </Link>
      </div>
      {projects.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title="No projects yet"
          description="Protected engagements appear here once terms are agreed and escrow is funded."
          action={
            <Button variant="primary" size="sm" onClick={() => navigate('/projects/new')}>
              <Plus className="h-3.5 w-3.5" /> Get started
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {projects.slice(0, 4).map((p) => {
            const releasedCount = p.milestones.filter((m) => m.status === 'RELEASED').length;
            return (
              <GlassCard key={p.id} hover className="flex flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link
                      to={`/projects/${p.id}`}
                      className="font-display text-[15px] font-bold text-white transition-colors hover:text-emerald-300"
                    >
                      {p.title}
                    </Link>
                    <p className="mt-1 text-xs text-slate-400">
                      {p.clientName} · Due {formatDate(p.deadline)}
                    </p>
                  </div>
                  <StatusBadge status={p.escrowStatus} />
                </div>
                <MilestoneProgressBar milestones={p.milestones} />
                <div className="flex flex-wrap items-center justify-between gap-3 border-t divider-soft pt-3 text-xs">
                  <span className="font-mono font-semibold text-white tabular-nums">
                    {formatUnitsSafe(p.totalAmount, p.asset)}
                  </span>
                  <span className="text-slate-400">
                    {releasedCount}/{p.milestones.length} milestones released
                  </span>
                  <Link to={`/projects/${p.id}`}>
                    <Button variant="secondary" size="sm">
                      Open <ArrowUpRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </div>
              </GlassCard>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function EmployerDashboard() {
  const { dashboard, projects, dataLoading, wallet } = useApp();
  const navigate = useNavigate();
  const m = dashboard?.metrics || {};
  const funded = dashboard?.fundedEscrow || { usdcUnits: '0', xlmUnits: '0' };

  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow={`Employer wallet ${shortHash(wallet.publicKey, 6, 4)} · Stellar Testnet`}
        title="Employer Overview"
        description="Fund jobs upfront in USDC or XLM escrow, review submitted deliverables, and release payment only after you approve the work."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => navigate('/messages')}>
              <MessageSquare className="h-3.5 w-3.5" /> Messages
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('/projects/new')}>
              <Plus className="h-3.5 w-3.5" /> Post a funded job
            </Button>
          </>
        }
      />

      {dataLoading && !dashboard ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-32 w-full" />
          ))}
        </div>
      ) : (
        <motion.div
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
          initial="hidden"
          animate="show"
          transition={{ duration: 0.4 }}
          variants={{
            container: {
              hidden: { opacity: 0 },
              show: {
                opacity: 1,
                transition: { staggerChildren: 0.07 },
              },
            },
            item: {
              hidden: { opacity: 0, y: 12 },
              show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: 'easeOut' } },
            },
          }}
        >
          {[1, 2, 3, 4, 5, 6].map((_, idx) => (
            <motion.div
              key={idx}
              variants={{
                hidden: { opacity: 0, y: 12 },
                show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: 'easeOut' } },
              }}
              initial="hidden"
              animate="show"
            >
              {idx === 0 && (
                <StatCard
                  label="Total jobs"
                  value={`${m.totalJobs || 0}`}
                  sublabel="All jobs created by your employer wallet"
                  icon={Briefcase}
                  accent="stellar"
                />
              )}
              {idx === 1 && (
                <StatCard
                  label="Active jobs"
                  value={`${m.activeJobs || 0}`}
                  sublabel="Funded or in progress"
                  icon={Clock}
                  accent="emerald"
                />
              )}
              {idx === 2 && (
                <StatCard
                  label="Funded escrow"
                  value={formatUnitsSafe(funded.usdcUnits, 'USDC')}
                  sublabel={
                    BigInt(funded.xlmUnits || '0') > 0n
                      ? `+ ${formatUnitsSafe(funded.xlmUnits, 'XLM')} locked in escrow`
                      : 'Locked in Soroban contract custody'
                  }
                  icon={ShieldCheck}
                  accent="emerald"
                />
              )}
              {idx === 3 && (
                <StatCard
                  label="Pending reviews"
                  value={`${m.pendingReviews || 0}`}
                  sublabel="Submitted milestones awaiting your decision"
                  icon={Inbox}
                  accent="amber"
                />
              )}
              {idx === 4 && (
                <StatCard
                  label="Completed jobs"
                  value={`${m.completedJobs || 0}`}
                  sublabel="All milestones settled"
                  icon={CheckCircle2}
                  accent="emerald"
                />
              )}
              {idx === 5 && (
                <StatCard
                  label="Awaiting freelancer"
                  value={`${m.jobsAwaitingAcceptance || 0}`}
                  sublabel="Funded jobs not yet accepted"
                  icon={AlertCircle}
                  accent="rose"
                />
              )}
            </motion.div>
          ))}
        </motion.div>
        )}

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <UpcomingDeadlinesPanel items={dashboard?.upcomingDeadlines} />
        </div>
        <div className="lg:col-span-5">
          <RecentTransactionsPanel items={dashboard?.recentTransactions} />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <NotificationsAndMessagesPanel />
        </div>
        <GlassCard className="space-y-3 lg:col-span-7">
          <div className="flex items-center gap-2">
            <Landmark className="h-4 w-4 text-emerald-400" />
            <h2 className="font-display text-base font-bold text-white">How escrow protects you</h2>
          </div>
          <ol className="space-y-2 text-xs leading-relaxed text-slate-300">
            <li>1. Post a job with clear milestones and deadline, then deposit the full amount into the Soroban escrow contract before work starts.</li>
            <li>2. The freelancer accepts the funded job and submits deliverables with files and links.</li>
            <li>3. You review, request revisions, or approve. Approval executes an on-chain USDC release to the freelancer.</li>
            <li>4. If a milestone is never submitted, you can reclaim escrow only after its deadline + grace period on-chain.</li>
          </ol>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="secondary" size="sm" onClick={() => navigate('/projects')}>
              <FileText className="h-3.5 w-3.5" /> View jobs
            </Button>
            <Button variant="ghost" size="sm" onClick={() => navigate('/invoices')}>
              <Coins className="h-3.5 w-3.5" /> Invoice centre
            </Button>
          </div>
        </GlassCard>
      </div>

      <ActiveProjectsGrid projects={projects} />
    </div>
  );
}

export function FreelancerDashboard() {
  const { dashboard, projects, availableJobs, dataLoading, wallet, acceptJob } = useApp();
  const navigate = useNavigate();
  const m = dashboard?.metrics || {};
  const earnings = dashboard?.earnings || { usdcUnits: '0', xlmUnits: '0' };
  const [acceptingId, setAcceptingId] = useState(null);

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
    <div className="space-y-7">
      <PageHeader
        eyebrow={`Freelancer wallet ${shortHash(wallet.publicKey, 6, 4)} · Stellar Testnet`}
        title="Freelancer Overview"
        description="Browse funded jobs, accept work protected by escrow, submit deliverables, and receive payment only when the employer approves."
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => navigate('/messages')}>
              <MessageSquare className="h-3.5 w-3.5" /> Messages
            </Button>
            <Button variant="primary" size="sm" onClick={() => navigate('/projects')}>
              <Briefcase className="h-3.5 w-3.5" /> Browse jobs
            </Button>
          </>
        }
      />

      {dataLoading && !dashboard ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-32 w-full" />
          ))}
        </div>
      ) : (
        <motion.div
          className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
          initial="hidden"
          animate="show"
          transition={{ duration: 0.4 }}
          variants={{
            container: {
              hidden: { opacity: 0 },
              show: {
                opacity: 1,
                transition: { staggerChildren: 0.06 },
              },
            },
            item: {
              hidden: { opacity: 0, y: 12 },
              show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: 'easeOut' } },
            },
          }}
        >
          {[1, 2, 3, 4, 5, 6, 7, 8].map((idx) => (
            <motion.div
              key={idx}
              variants={{
                hidden: { opacity: 0, y: 12 },
                show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: 'easeOut' } },
              }}
              initial="hidden"
              animate="show"
            >
              {idx === 0 && (
                <StatCard
                  label="Available funded jobs"
                  value={`${m.availableJobs || 0}`}
                  sublabel="Escrow already funded — ready to accept"
                  icon={Briefcase}
                  accent="stellar"
                />
              )}
              {idx === 1 && (
                <StatCard
                  label="Accepted projects"
                    value={`${m.acceptedProjects || 0}`}
                  sublabel="Jobs and projects you accepted"
                  icon={CheckCircle2}
                  accent="emerald"
                />
              )}
              {idx === 2 && (
                <StatCard
                  label="Active projects"
                  value={`${m.activeProjects || 0}`}
                  sublabel="Funded work in progress"
                  icon={Clock}
                  accent="stellar"
                />
              )}
              {idx === 3 && (
                <StatCard
                  label="Earnings"
                  value={formatUnitsSafe(earnings.usdcUnits, 'USDC')}
                  sublabel={
                    BigInt(earnings.xlmUnits || '0') > 0n
                      ? `+ ${formatUnitsSafe(earnings.xlmUnits, 'XLM')} released on-chain`
                      : 'Confirmed on-chain payouts only'
                  }
                  icon={Landmark}
                  accent="emerald"
                />
              )}
              {idx === 4 && (
                <StatCard
                  label="Pending submissions"
                  value={`${m.pendingSubmissions || 0}`}
                  sublabel="Milestones waiting for your delivery"
                  icon={FileText}
                  accent="amber"
                />
              )}
              {idx === 5 && (
                <StatCard
                  label="Revision requests"
                  value={`${m.revisionRequests || 0}`}
                  sublabel="Employer asked for changes"
                  icon={RotateCcw}
                  accent="rose"
                />
              )}
              {idx === 6 && (
                <StatCard
                  label="Awaiting employer review"
                  value={`${m.awaitingReview || 0}`}
                  sublabel="Submitted work under review"
                  icon={Send}
                  accent="amber"
                />
              )}
              {idx === 7 && (
                <StatCard
                  label="Completed projects"
                  value={`${m.completedProjects || 0}`}
                  sublabel="All milestones settled"
                  icon={CheckCircle2}
                  accent="emerald"
                />
              )}
            </motion.div>
          ))}
        </motion.div>
        )}

      {availableJobs.length > 0 && (
        <GlassCard className="space-y-4 border-sky-500/25">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Funded jobs available to accept
              </h2>
              <p className="mt-0.5 text-xs text-slate-400">
                The employer has already deposited USDC into escrow for these jobs.
              </p>
            </div>
            <Link to="/projects" className="text-xs text-sky-400 hover:underline">
              View all →
            </Link>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {availableJobs.map((job) => (
              <div
                key={job.id}
                className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-800/80 bg-obsidian-950/60 p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      to={`/projects/${job.id}`}
                      className="font-display text-sm font-bold text-white hover:text-emerald-300"
                    >
                      {job.title}
                    </Link>
                    <StatusBadge status="FUNDED" />
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-slate-400">{job.description}</p>
                  <p className="mt-2 font-mono text-sm font-semibold text-emerald-400">
                    {formatUnitsSafe(job.totalAmount, job.asset)} · Due {formatDate(job.deadline)}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Funded by {job.clientName}
                  </span>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={acceptingId === job.id}
                    onClick={() => handleAccept(job.id)}
                  >
                    Accept funded job
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <UpcomingDeadlinesPanel items={dashboard?.upcomingDeadlines} />
        </div>
        <div className="lg:col-span-5">
          <RecentTransactionsPanel items={dashboard?.recentTransactions} />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <NotificationsAndMessagesPanel />
        </div>
        <GlassCard className="space-y-3 lg:col-span-7">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="font-display text-base font-bold text-white">Payment protection</h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-300">
            Escrow funds are locked in the Soroban contract before you start. The employer cannot
            withdraw while work is in progress, and you cannot withdraw before approval. When you
            submit on time, your work is protected from automatic refund; if the employer review
            window expires, the funds stay locked and you can open a dispute for resolver mediation.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => navigate('/projects')}>
              <Briefcase className="h-3.5 w-3.5" /> Projects &amp; jobs
            </Button>
            <Button variant="ghost" size="sm" onClick={() => navigate('/disputes')}>
              <AlertCircle className="h-3.5 w-3.5" /> Dispute workspace
            </Button>
          </div>
        </GlassCard>
      </div>

      <ActiveProjectsGrid projects={projects.filter((p) => !(p.jobOrigin === 'EMPLOYER_REQUEST' && !p.freelancerAcceptedAt))} />
    </div>
  );
}

export function ClientDashboard() {
  return <EmployerDashboard />;
}
