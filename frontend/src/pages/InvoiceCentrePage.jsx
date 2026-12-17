import React, { useState } from 'react';
import { FileText, Download, ExternalLink } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate } from '../utils/format';
import { Button, GlassCard, StatusBadge } from '../components/ui/Primitives';

export default function InvoiceCentrePage() {
  const { invoices, notify } = useApp();
  const [filter, setFilter] = useState('ALL');

  const filtered =
    filter === 'ALL' ? invoices : invoices.filter((inv) => inv.status === filter);

  const exportCsv = () => {
    const header = 'Invoice,Project,Milestone,Client,Asset,Status,Issued,Due\n';
    const rows = filtered
      .map(
        (i) =>
          `${i.invoiceNumber},"${i.projectTitle}","${i.milestoneTitle}","${i.clientName}",${i.asset},${i.status},${i.issuedAt},${i.dueAt}`
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'invoicepilot-invoices.csv';
    link.click();
    URL.revokeObjectURL(url);
    notify('Exported invoice ledger CSV.', 'success');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Invoice Centre</h1>
          <p className="mt-1 text-sm text-slate-400">
            Track issued milestone invoices, overdue reminders, and verified Stellar settlement hashes.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={exportCsv}>
          <Download className="h-4 w-4" />
          Export CSV
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-2">
        {['ALL', 'PAID', 'AWAITING_APPROVAL', 'OVERDUE'].map((tab) => (
          <button
            key={tab}
            onClick={() => setFilter(tab)}
            className={`rounded-xl border px-3.5 py-1.5 text-xs font-medium transition ${
              filter === tab
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-800 bg-obsidian-900 text-slate-400 hover:text-white'
            }`}
          >
            {tab.replace(/_/g, ' ')}
          </button>
        ))}
      </div>

      <GlassCard className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 bg-obsidian-950/60 text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-5 py-3.5">Invoice</th>
              <th className="px-5 py-3.5">Project & Milestone</th>
              <th className="px-5 py-3.5">Client</th>
              <th className="px-5 py-3.5">Amount</th>
              <th className="px-5 py-3.5">Due Date</th>
              <th className="px-5 py-3.5">Status</th>
              <th className="px-5 py-3.5 text-right">Settlement</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {filtered.map((inv) => (
              <tr key={inv.id} className="hover:bg-white/[0.02]">
                <td className="px-5 py-4 font-mono text-xs font-semibold text-white">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-sky-400" />
                    {inv.invoiceNumber}
                  </div>
                </td>
                <td className="px-5 py-4">
                  <p className="font-medium text-white">{inv.projectTitle}</p>
                  <p className="text-xs text-slate-400">{inv.milestoneTitle}</p>
                </td>
                <td className="px-5 py-4 text-slate-300">{inv.clientName}</td>
                <td className="px-5 py-4 font-mono font-semibold text-white tabular-nums">
                  {baseUnitsToDisplay(inv.amount, inv.asset)}
                </td>
                <td className="px-5 py-4 text-xs text-slate-400">{formatDate(inv.dueAt)}</td>
                <td className="px-5 py-4">
                  <StatusBadge status={inv.status} />
                </td>
                <td className="px-5 py-4 text-right font-mono text-xs">
                  {inv.txHash ? (
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      {inv.txHash.slice(0, 14)}...
                      <ExternalLink className="h-3 w-3" />
                    </span>
                  ) : (
                    <span className="text-slate-500">Pending</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </GlassCard>
    </div>
  );
}
