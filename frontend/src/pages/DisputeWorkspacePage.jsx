import React, { useState } from 'react';
import { Scale, Send, ShieldCheck, AlertTriangle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate } from '../utils/format';
import { Button, GlassCard, StatusBadge, EmptyState } from '../components/ui/Primitives';

export default function DisputeWorkspacePage() {
  const { disputes, projects, openDispute, addDisputeMessage, resolveDisputeDemo, confirm } = useApp();
  const [selectedId, setSelectedId] = useState(disputes[0]?.id || null);
  const [reply, setReply] = useState('');
  const [splitPct, setSplitPct] = useState(75);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newProjectId, setNewProjectId] = useState(projects[0]?.id || '');
  const [newReason, setNewReason] = useState('');

  const active = disputes.find((d) => d.id === selectedId) || disputes[0];

  const handleSend = (e) => {
    e.preventDefault();
    if (!reply.trim() || !active) return;
    addDisputeMessage(active.id, reply.trim());
    setReply('');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Dispute & Mediation Workspace</h1>
          <p className="mt-1 text-sm text-slate-400">
            Hybrid resolution: 48h party negotiation followed by platform-mediated split or full settlement.
          </p>
        </div>
        <Button variant="danger" size="sm" onClick={() => setShowNewForm((v) => !v)}>
          <AlertTriangle className="h-4 w-4" />
          Open New Dispute
        </Button>
      </div>

      {showNewForm && (
        <GlassCard className="space-y-4 border-rose-500/30">
          <h2 className="text-base font-semibold text-white">Raise Milestone Dispute</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs text-slate-300">Project</label>
              <select
                value={newProjectId}
                onChange={(e) => setNewProjectId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-obsidian-950 px-3 py-2 text-sm text-white"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300">Reason</label>
              <input
                type="text"
                placeholder="Describe scope discrepancy or delivery issue..."
                value={newReason}
                onChange={(e) => setNewReason(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700 bg-obsidian-950 px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setShowNewForm(false)}>Cancel</Button>
            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                const proj = projects.find((p) => p.id === newProjectId);
                const ms = proj?.milestones.find((m) => m.status !== 'RELEASED') || proj?.milestones[0];
                if (proj && ms) {
                  const created = openDispute({
                    projectId: proj.id,
                    milestoneId: ms.id,
                    reason: newReason || 'Dispute initiated for mediator review.',
                  });
                  if (created) setSelectedId(created.id);
                }
                setShowNewForm(false);
                setNewReason('');
              }}
            >
              Freeze Disputed Funds
            </Button>
          </div>
        </GlassCard>
      )}

      {!active ? (
        <EmptyState
          icon={Scale}
          title="No active disputes"
          description="All your projects are progressing smoothly without frozen milestones."
        />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Sidebar list */}
          <div className="space-y-3 lg:col-span-4">
            {disputes.map((d) => (
              <button
                key={d.id}
                onClick={() => setSelectedId(d.id)}
                className={`w-full rounded-2xl border p-4 text-left transition ${
                  d.id === active.id
                    ? 'border-rose-500/40 bg-rose-500/10'
                    : 'border-slate-800 bg-obsidian-900/70 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">{d.projectTitle}</span>
                  <StatusBadge status={d.status} />
                </div>
                <p className="mt-1 text-xs text-slate-400">{d.milestoneTitle}</p>
                <p className="mt-2 font-mono text-sm font-semibold text-rose-300 tabular-nums">
                  Frozen: {baseUnitsToDisplay(d.disputedAmount, d.asset)}
                </p>
              </button>
            ))}
          </div>

          {/* Detail workspace */}
          <GlassCard className="space-y-5 lg:col-span-8">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold text-white">{active.projectTitle}</h2>
                  <StatusBadge status={active.status} />
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  Milestone: {active.milestoneTitle} · Opened {formatDate(active.openedAt)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[11px] uppercase text-slate-400">Frozen Escrow</p>
                <p className="font-mono text-lg font-bold text-rose-300 tabular-nums">
                  {baseUnitsToDisplay(active.disputedAmount, active.asset)}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5 text-xs text-slate-300">
              <strong className="text-white">Dispute Summary: </strong>
              {active.reason}
              <p className="mt-1 text-slate-400">
                Note: Previously released milestones remain irrevocable; only disputed funds are frozen.
              </p>
            </div>

            {/* Messages */}
            <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
              {active.messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-xl border p-3 text-xs ${
                    m.role === 'resolver'
                      ? 'border-sky-500/30 bg-sky-500/10 text-sky-100'
                      : 'border-slate-800 bg-obsidian-950/80 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-semibold text-white">{m.author}</span>
                    <span>{formatDate(m.timestamp)}</span>
                  </div>
                  <p className="mt-1.5 leading-relaxed">{m.body}</p>
                </div>
              ))}
            </div>

            {active.status !== 'RESOLVED' && (
              <>
                <form onSubmit={handleSend} className="flex gap-2">
                  <input
                    type="text"
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder="Add negotiation message or evidence reference..."
                    className="flex-1 rounded-xl border border-slate-700 bg-obsidian-950 px-3.5 py-2 text-sm text-white"
                  />
                  <Button type="submit" variant="secondary" size="sm">
                    <Send className="h-4 w-4" />
                    Send
                  </Button>
                </form>

                {/* Resolver Split Settlement */}
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-emerald-300">
                      <ShieldCheck className="h-4 w-4" />
                      Authorized Resolver Settlement
                    </span>
                    <span className="font-mono text-xs text-white">
                      {splitPct}% Freelancer / {100 - splitPct}% Client
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={splitPct}
                    onChange={(e) => setSplitPct(Number(e.target.value))}
                    className="w-full accent-emerald-400"
                  />
                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'Execute Split Resolution',
                          message: `Award ${splitPct}% to freelancer and ${100 - splitPct}% refund to client?`,
                        });
                        if (ok) {
                          resolveDisputeDemo(active.id, {
                            freelancerPct: splitPct,
                            clientPct: 100 - splitPct,
                          });
                        }
                      }}
                    >
                      Apply Split Settlement
                    </Button>
                  </div>
                </div>
              </>
            )}
          </GlassCard>
        </div>
      )}
    </div>
  );
}
