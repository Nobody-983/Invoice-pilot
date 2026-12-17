import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  Wallet,
  Clock,
  AlertCircle,
  ArrowUpRight,
  Plus,
  CheckCircle2,
  FileCheck,
  Sparkles,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate } from '../utils/format';
import { Button, GlassCard, StatCard, StatusBadge } from '../components/ui/Primitives';
import { RevenueTrendChart, MilestoneProgressBar } from '../components/charts/FinancialCharts';

export function FreelancerDashboard() {
  const { projects, invoices, intelligence } = useApp();
  const navigate = useNavigate();

  const toneStyles = {
    emerald: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200',
    amber: 'border-amber-500/25 bg-amber-500/10 text-amber-200',
    stellar: 'border-sky-500/25 bg-sky-500/10 text-sky-200',
    rose: 'border-rose-500/25 bg-rose-500/10 text-rose-200',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Financial Intelligence Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Track secured Stellar escrows, expected milestone releases, and overdue invoices.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="secondary" onClick={() => navigate('/analytics')}>
            Full Analytics
          </Button>
          <Button variant="primary" onClick={() => navigate('/projects/new')}>
            <Plus className="h-4 w-4" />
            New Project
          </Button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Secured in Escrow"
          value={baseUnitsToDisplay(intelligence.securedUsdc, 'USDC')}
          sublabel="Locked in active USDC contracts"
          icon={ShieldCheck}
          accent="emerald"
        />
        <StatCard
          label="Released Revenue"
          value={baseUnitsToDisplay(intelligence.releasedUsdc, 'USDC')}
          sublabel="Confirmed milestone payouts"
          icon={Wallet}
          accent="stellar"
        />
        <StatCard
          label="Awaiting Client Approval"
          value={baseUnitsToDisplay(intelligence.awaitingApprovalUsdc, 'USDC')}
          sublabel="Submitted & under review"
          icon={Clock}
          accent="amber"
        />
        <StatCard
          label="Overdue Invoices"
          value={`${intelligence.overdueCount}`}
          sublabel={`Outstanding: ${baseUnitsToDisplay(intelligence.outstandingTotal, 'USDC')}`}
          icon={AlertCircle}
          accent="rose"
        />
      </div>

      {/* Intelligent Insights + Revenue Chart */}
      <div className="grid gap-6 lg:grid-cols-12">
        <GlassCard className="lg:col-span-7">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">Cashflow & Escrow Velocity</h2>
              <p className="text-xs text-slate-400">6-month released payouts vs. secured capital</p>
            </div>
            <Link to="/analytics" className="text-xs text-sky-400 hover:underline">
              Explore trends →
            </Link>
          </div>
          <RevenueTrendChart data={intelligence.revenueSeries} />
        </GlassCard>

        <GlassCard className="flex flex-col justify-between lg:col-span-5">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">Actionable Intelligence</h2>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Deterministic rules computed from your active agreements and invoices.
            </p>
            <div className="mt-4 space-y-2.5">
              {intelligence.insights.map((ins) => (
                <div
                  key={ins.id}
                  className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${toneStyles[ins.tone]}`}
                >
                  {ins.text}
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3 text-xs">
            <span className="text-slate-400">Next expected release</span>
            <span className="font-mono font-semibold text-emerald-400 tabular-nums">
              {baseUnitsToDisplay(intelligence.nextExpectedUsdc, 'USDC')}
            </span>
          </div>
        </GlassCard>
      </div>

      {/* Active Projects */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Protected Projects</h2>
          <Link to="/invoices" className="text-xs text-sky-400 hover:underline">
            View all invoices ({invoices.length}) →
          </Link>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {projects.map((p) => {
            const releasedCount = p.milestones.filter((m) => m.status === 'RELEASED').length;
            return (
              <GlassCard key={p.id} className="flex flex-col justify-between gap-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/projects/${p.id}`}
                        className="text-base font-semibold text-white hover:text-emerald-400 transition-colors"
                      >
                        {p.title}
                      </Link>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Client: {p.clientName} · Due {formatDate(p.deadline)}
                    </p>
                  </div>
                  <StatusBadge status={p.escrowStatus} />
                </div>

                <MilestoneProgressBar milestones={p.milestones} />

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3 text-xs">
                  <div className="flex items-center gap-4">
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {baseUnitsToDisplay(p.totalAmount, p.asset)}
                    </span>
                    <span className="text-slate-400">
                      {releasedCount}/{p.milestones.length} milestones released
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Link to={`/projects/${p.id}/agreement`}>
                      <Button variant="ghost" size="sm">Agreement</Button>
                    </Link>
                    <Link to={`/projects/${p.id}`}>
                      <Button variant="secondary" size="sm">
                        Open
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Button>
                    </Link>
                  </div>
                </div>
              </GlassCard>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function ClientDashboard() {
  const { projects, acceptAgreement, fundEscrowDemo, confirm } = useApp();
  const navigate = useNavigate();

  const pendingAgreements = projects.filter((p) => p.agreementStatus !== 'FINALIZED');
  const pendingFunding = projects.filter(
    (p) => p.agreementStatus === 'FINALIZED' && p.escrowStatus === 'CREATED'
  );
  const awaitingReview = projects.flatMap((p) =>
    p.milestones
      .filter((m) => m.status === 'SUBMITTED')
      .map((m) => ({ project: p, milestone: m }))
  );

  const totalEscrowed = projects
    .filter((p) => ['FUNDED', 'IN_PROGRESS', 'DISPUTED'].includes(p.escrowStatus) && p.asset === 'USDC')
    .reduce((acc, p) => acc + BigInt(p.totalAmount), 0n);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Client Approval & Escrow Portal</h1>
          <p className="mt-1 text-sm text-slate-400">
            Review mutually agreed scopes, fund Soroban escrows, and approve verified deliveries.
          </p>
        </div>
        <Button variant="secondary" onClick={() => navigate('/disputes')}>
          View Disputes
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Active USDC Escrows"
          value={baseUnitsToDisplay(totalEscrowed, 'USDC')}
          sublabel="Held safely in Soroban contracts"
          icon={ShieldCheck}
          accent="emerald"
        />
        <StatCard
          label="Deliveries Awaiting Review"
          value={`${awaitingReview.length}`}
          sublabel="Action required within review window"
          icon={CheckCircle2}
          accent="amber"
        />
        <StatCard
          label="Agreements Pending Sign-off"
          value={`${pendingAgreements.length}`}
          sublabel="Requires review before funding"
          icon={FileCheck}
          accent="stellar"
        />
      </div>

      {/* Action Queue */}
      <div className="grid gap-6 lg:grid-cols-2">
        <GlassCard className="space-y-4">
          <h2 className="text-base font-semibold text-white">Deliveries Ready for Review</h2>
          {awaitingReview.length === 0 ? (
            <p className="text-sm text-slate-400">No milestone deliveries pending your review right now.</p>
          ) : (
            <div className="space-y-3">
              {awaitingReview.map(({ project, milestone }) => (
                <div
                  key={milestone.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-obsidian-950/70 p-4"
                >
                  <div>
                    <p className="text-sm font-semibold text-white">{milestone.title}</p>
                    <p className="text-xs text-slate-400">
                      {project.title} · {baseUnitsToDisplay(milestone.amount, project.asset)}
                    </p>
                  </div>
                  <Link to={`/projects/${project.id}/review`}>
                    <Button variant="primary" size="sm">Review & Approve</Button>
                  </Link>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        <GlassCard className="space-y-4">
          <h2 className="text-base font-semibold text-white">Agreements & Funding Queue</h2>
          <div className="space-y-3">
            {pendingAgreements.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-indigo-500/25 bg-obsidian-950/70 p-4"
              >
                <div>
                  <p className="text-sm font-semibold text-white">{p.title}</p>
                  <p className="text-xs text-slate-400">
                    Proposed {baseUnitsToDisplay(p.totalAmount, p.asset)} · v{p.agreementVersion}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Link to={`/projects/${p.id}/agreement`}>
                    <Button variant="secondary" size="sm">Inspect Terms</Button>
                  </Link>
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => acceptAgreement(p.id)}
                  >
                    Accept Terms
                  </Button>
                </div>
              </div>
            ))}

            {pendingFunding.map((p) => (
              <div
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/25 bg-obsidian-950/70 p-4"
              >
                <div>
                  <p className="text-sm font-semibold text-white">{p.title}</p>
                  <p className="text-xs text-slate-400">
                    Agreement Locked · Deposit {baseUnitsToDisplay(p.totalAmount, p.asset)}
                  </p>
                </div>
                <Button
                  variant="stellar"
                  size="sm"
                  onClick={async () => {
                    const ok = await confirm({
                      title: 'Fund Escrow (Phase 1 Preview)',
                      message: `Deposit ${baseUnitsToDisplay(p.totalAmount, p.asset)} into escrow for "${p.title}"?`,
                      confirmLabel: 'Confirm Demo Fund',
                    });
                    if (ok) fundEscrowDemo(p.id);
                  }}
                >
                  Fund Escrow
                </Button>
              </div>
            ))}

            {pendingAgreements.length === 0 && pendingFunding.length === 0 && (
              <p className="text-sm text-slate-400">All finalized projects are funded and active.</p>
            )}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
