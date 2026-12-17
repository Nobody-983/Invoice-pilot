import React, { useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  FileCheck2,
  Clock,
  CheckCircle2,
  Scale,
  GitBranch,
  Lock,
  ExternalLink,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate } from '../utils/format';
import { Button, GlassCard, StatusBadge } from '../components/ui/Primitives';
import { MilestoneProgressBar } from '../components/charts/FinancialCharts';

export default function ProjectWorkspacePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { projects, fundEscrowDemo, confirm, notify } = useApp();
  const [handoverConfirmed, setHandoverConfirmed] = useState({
    freelancer: false,
    client: false,
  });

  const project = projects.find((p) => p.id === id) || projects[0];
  if (!project) return null;

  const releasedAmount = project.milestones
    .filter((m) => m.status === 'RELEASED')
    .reduce((acc, m) => acc + BigInt(m.amount), 0n);

  const remainingAmount = BigInt(project.totalAmount) - releasedAmount;

  return (
    <div className="space-y-6">
      {/* Project Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {projects.map((p) => (
            <button
              key={p.id}
              onClick={() => navigate(`/projects/${p.id}`)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                p.id === project.id
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-800 bg-obsidian-900 text-slate-400 hover:text-white'
              }`}
            >
              {p.title}
            </button>
          ))}
        </div>
      </div>

      {/* Header */}
      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-2xl font-bold text-white">{project.title}</h1>
              <StatusBadge status={project.escrowStatus} />
            </div>
            <p className="mt-1 text-sm text-slate-400">
              Client: <span className="text-slate-200">{project.clientName}</span> · Freelancer:{' '}
              <span className="text-slate-200">{project.freelancerName}</span> · Deadline:{' '}
              {formatDate(project.deadline)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link to={`/projects/${project.id}/agreement`}>
              <Button variant="secondary" size="sm">
                <FileCheck2 className="h-4 w-4 text-sky-400" />
                Agreement v{project.agreementVersion}
              </Button>
            </Link>
            <Link to={`/projects/${project.id}/timeline`}>
              <Button variant="secondary" size="sm">
                <Clock className="h-4 w-4" />
                Timeline
              </Button>
            </Link>
            <Link to={`/projects/${project.id}/review`}>
              <Button variant="primary" size="sm">
                <CheckCircle2 className="h-4 w-4" />
                Delivery & Review
              </Button>
            </Link>
          </div>
        </div>

        <MilestoneProgressBar milestones={project.milestones} />

        <div className="grid gap-4 pt-2 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
            <p className="text-[11px] uppercase text-slate-400">Total Escrow</p>
            <p className="mt-1 font-mono text-lg font-semibold text-white tabular-nums">
              {baseUnitsToDisplay(project.totalAmount, project.asset)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
            <p className="text-[11px] uppercase text-slate-400">Released</p>
            <p className="mt-1 font-mono text-lg font-semibold text-emerald-400 tabular-nums">
              {baseUnitsToDisplay(releasedAmount, project.asset)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
            <p className="text-[11px] uppercase text-slate-400">Remaining Protected</p>
            <p className="mt-1 font-mono text-lg font-semibold text-sky-400 tabular-nums">
              {baseUnitsToDisplay(remainingAmount, project.asset)}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5">
            <p className="text-[11px] uppercase text-slate-400">Network & Asset</p>
            <p className="mt-1 font-mono text-sm font-semibold text-slate-200">
              {project.asset} · {project.network}
            </p>
          </div>
        </div>

        {project.escrowStatus === 'CREATED' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-4">
            <div className="flex items-center gap-3">
              <Lock className="h-5 w-5 text-sky-400" />
              <div>
                <p className="text-sm font-semibold text-white">Agreement finalized — ready for escrow deposit</p>
                <p className="text-xs text-slate-300">
                  Client must lock {baseUnitsToDisplay(project.totalAmount, project.asset)} before work begins.
                </p>
              </div>
            </div>
            <Button
              variant="stellar"
              onClick={async () => {
                const ok = await confirm({
                  title: 'Fund Escrow (Phase 1 Preview)',
                  message: `Lock ${baseUnitsToDisplay(project.totalAmount, project.asset)} in the project escrow?`,
                });
                if (ok) fundEscrowDemo(project.id);
              }}
            >
              Fund Escrow Now
            </Button>
          </div>
        )}
      </GlassCard>

      {/* Milestone List */}
      <div className="grid gap-6 lg:grid-cols-12">
        <GlassCard className="space-y-4 lg:col-span-8">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Milestones</h2>
            <Link to="/disputes" className="inline-flex items-center gap-1.5 text-xs text-rose-300 hover:underline">
              <Scale className="h-3.5 w-3.5" />
              Open Dispute
            </Link>
          </div>
          <div className="space-y-3">
            {project.milestones.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-obsidian-950/70 p-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono text-xs text-slate-500">#{m.index}</span>
                    <span className="text-sm font-semibold text-white">{m.title}</span>
                    <StatusBadge status={m.status} />
                  </div>
                  <p className="text-xs text-slate-400">{m.acceptanceCriteria}</p>
                  {m.deliverable?.previewUrl && (
                    <a
                      href={m.deliverable.previewUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-sky-400 hover:underline"
                    >
                      Evidence Preview <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
                <div className="text-right">
                  <p className="font-mono text-sm font-semibold text-white tabular-nums">
                    {baseUnitsToDisplay(m.amount, project.asset)}
                  </p>
                  <p className="text-[11px] text-slate-400">Due {formatDate(m.dueDate)}</p>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>

        {/* Source-Code Handover Panel */}
        <GlassCard className="space-y-4 lg:col-span-4">
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">Source-Code Handover</h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            Private source code stays protected during review. After payment release is confirmed, both parties verify repository handover below.
          </p>

          <div className="space-y-2.5 text-xs">
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-obsidian-950/70 p-3">
              <span className="text-slate-300">Freelancer Repo Transfer</span>
              <Button
                variant={handoverConfirmed.freelancer ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => {
                  setHandoverConfirmed((prev) => ({ ...prev, freelancer: true }));
                  notify('Freelancer marked source handover complete.', 'success');
                }}
              >
                {handoverConfirmed.freelancer ? 'Confirmed' : 'Mark Sent'}
              </Button>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-obsidian-950/70 p-3">
              <span className="text-slate-300">Client Receipt Sign-off</span>
              <Button
                variant={handoverConfirmed.client ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => {
                  setHandoverConfirmed((prev) => ({ ...prev, client: true }));
                  notify('Client confirmed repository receipt.', 'success');
                }}
              >
                {handoverConfirmed.client ? 'Confirmed' : 'Confirm Receipt'}
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-obsidian-950/50 p-3 text-[11px] text-slate-400">
            <ShieldCheck className="mb-1 h-4 w-4 text-sky-400" />
            Note: Repository transfer and on-chain payment are coordinated sequentially with dual confirmation; Soroban does not claim atomic GitHub ownership transfer.
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
