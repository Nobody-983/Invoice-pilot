import React from 'react';
import { TrendingUp, ShieldCheck, AlertTriangle, Wallet, Coins } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay } from '../utils/format';
import { GlassCard, StatCard } from '../components/ui/Primitives';
import { RevenueTrendChart } from '../components/charts/FinancialCharts';

export default function FinancialAnalyticsPage() {
  const { projects, invoices, intelligence } = useApp();

  const xlmSecured = projects
    .filter((p) => p.asset === 'XLM' && ['FUNDED', 'IN_PROGRESS'].includes(p.escrowStatus))
    .reduce((acc, p) => acc + BigInt(p.totalAmount), 0n);

  const paidInvoices = invoices.filter((i) => i.status === 'PAID').length;
  const collectionRate = invoices.length ? Math.round((paidInvoices / invoices.length) * 100) : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Financial Intelligence & Analytics</h1>
        <p className="mt-1 text-sm text-slate-400">
          Rule-based cashflow analytics derived strictly from confirmed payouts, active escrows, and invoice statuses.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Confirmed USDC Revenue"
          value={baseUnitsToDisplay(intelligence.releasedUsdc, 'USDC')}
          sublabel="Settled on ledger"
          icon={TrendingUp}
          accent="emerald"
        />
        <StatCard
          label="Protected USDC Backlog"
          value={baseUnitsToDisplay(intelligence.securedUsdc, 'USDC')}
          sublabel="Held across active milestones"
          icon={ShieldCheck}
          accent="stellar"
        />
        <StatCard
          label="Protected XLM Backlog"
          value={baseUnitsToDisplay(xlmSecured, 'XLM')}
          sublabel="Native Stellar asset escrows"
          icon={Coins}
          accent="stellar"
        />
        <StatCard
          label="Invoice Settlement Rate"
          value={`${collectionRate}%`}
          sublabel={`${paidInvoices} of ${invoices.length} invoices settled`}
          icon={Wallet}
          accent="amber"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <GlassCard className="lg:col-span-8">
          <h2 className="mb-1 text-base font-semibold text-white">Revenue & Escrow Trajectory</h2>
          <p className="mb-4 text-xs text-slate-400">Monthly released milestone payouts vs. secured pipeline</p>
          <RevenueTrendChart data={intelligence.revenueSeries} />
        </GlassCard>

        <GlassCard className="space-y-4 lg:col-span-4">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <h2 className="text-base font-semibold text-white">Risk & Cashflow Signals</h2>
          </div>
          <div className="space-y-3 text-xs">
            <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
              <p className="text-slate-400">Next Expected Payout</p>
              <p className="mt-1 font-mono text-base font-semibold text-emerald-400 tabular-nums">
                {baseUnitsToDisplay(intelligence.nextExpectedUsdc, 'USDC')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
              <p className="text-slate-400">Outstanding Receivables</p>
              <p className="mt-1 font-mono text-base font-semibold text-amber-300 tabular-nums">
                {baseUnitsToDisplay(intelligence.outstandingTotal, 'USDC')}
              </p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
              <p className="text-slate-400">Completed Milestones Uninvoiced</p>
              <p className="mt-1 font-mono text-base font-semibold text-white">
                {intelligence.completedNotInvoicedCount}
              </p>
            </div>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
