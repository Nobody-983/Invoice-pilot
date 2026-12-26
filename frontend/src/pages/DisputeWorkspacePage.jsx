import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Scale,
  Send,
  ShieldCheck,
  AlertTriangle,
  MessageSquare,
  Sparkles,
  Clock,
  Wallet,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate, formatDateTime } from '../utils/format';
import {
  Button,
  GlassCard,
  PageHeader,
  StatusBadge,
  EmptyState,
} from '../components/ui/Primitives';

export default function DisputeWorkspacePage() {
  const { id: routeId } = useParams();
  const {
    disputes,
    projects,
    user,
    openDispute,
    addDisputeMessage,
    resolveDispute,
    confirm,
  } = useApp();
  const [selectedId, setSelectedId] = useState(routeId || disputes[0]?.id || null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [showNewForm, setShowNewForm] = useState(false);
  const [newProjectId, setNewProjectId] = useState(projects[0]?.id || '');
  const [newMilestoneId, setNewMilestoneId] = useState('');
  const [newReason, setNewReason] = useState('');
  const [splitPct, setSplitPct] = useState(75);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    if (routeId) setSelectedId(routeId);
  }, [routeId]);

  useEffect(() => {
    if (!selectedId && disputes.length) setSelectedId(disputes[0].id);
  }, [disputes, selectedId]);

  const active = disputes.find((d) => d.id === selectedId) || disputes[0] || null;
  const newProject = projects.find((p) => p.id === newProjectId) || null;
  const eligibleMilestones = (newProject?.milestones || []).filter(
    (m) => m.status !== 'RELEASED'
  );
  const isResolver = ['resolver', 'admin'].includes(user?.role);

  const handleSend = async (e) => {
    e.preventDefault();
    if (!reply.trim() || !active) return;
    setSending(true);
    try {
      await addDisputeMessage(active.id, reply.trim());
      setReply('');
    } finally {
      setSending(false);
    }
  };

  const handleOpenDispute = async () => {
    if (!newProject || !newMilestoneId || !newReason.trim()) return;
    try {
      const created = await openDispute({
        projectId: newProject.id,
        milestoneId: newMilestoneId,
        reason: newReason.trim(),
      });
      if (created?.id) setSelectedId(created.id);
      setShowNewForm(false);
      setNewReason('');
      setNewMilestoneId('');
    } catch {
      // toast handled by context
    }
  };

  const handleResolve = async () => {
    if (!active) return;
    const ok = await confirm({
      title: 'Sign & execute on-chain dispute resolution',
      message: `Sign the Soroban resolve_dispute transaction to settle ${splitPct}% freelancer / ${100 - splitPct}% client for ${baseUnitsToDisplay(
        active.disputedAmount,
        active.asset
      )}? The backend verifies the confirmed transaction and contract state before recording it.`,
      confirmLabel: 'Sign & resolve on-chain',
    });
    if (!ok) return;
    setResolving(true);
    try {
      await resolveDispute(active.id, {
        freelancerPct: Number(splitPct),
      });
    } catch {
      // handled
    } finally {
      setResolving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Hybrid resolution"
        title="Dispute & mediation workspace"
        description="Disputed milestone funds stay frozen in the Soroban escrow contract until parties negotiate or an authorized resolver settles them on-chain."
        actions={
          <Button
            variant="danger"
            size="sm"
            onClick={() => {
              setShowNewForm((v) => !v);
              setNewProjectId(projects[0]?.id || '');
              setNewMilestoneId('');
            }}
          >
            <AlertTriangle className="h-3.5 w-3.5" /> Open new dispute
          </Button>
        }
      />

      {showNewForm && (
        <GlassCard className="space-y-4 border-rose-500/25">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-400" />
            <h2 className="font-display text-base font-bold text-white">
              Raise a milestone dispute
            </h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="field-label">Project</label>
              <select
                value={newProjectId}
                onChange={(e) => {
                  setNewProjectId(e.target.value);
                  setNewMilestoneId('');
                }}
                className="field-select"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="field-label">Milestone</label>
              <select
                value={newMilestoneId}
                onChange={(e) => setNewMilestoneId(e.target.value)}
                className="field-select"
              >
                <option value="">Select a milestone</option>
                {eligibleMilestones.map((m) => (
                  <option key={m.id} value={m.id}>
                    #{m.index} {m.title} · {baseUnitsToDisplay(m.amount, newProject?.asset || 'USDC')}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="field-label">Reason</label>
              <textarea
                rows={2}
                placeholder="Describe the scope discrepancy, delivery issue or evidence…"
                value={newReason}
                onChange={(e) => setNewReason(e.target.value)}
                className="field-textarea"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setShowNewForm(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={!newMilestoneId || !newReason.trim()}
              onClick={handleOpenDispute}
            >
              Freeze disputed milestone
            </Button>
          </div>
        </GlassCard>
      )}

      {!active ? (
        <EmptyState
          icon={Scale}
          title="No disputes on record"
          description="All your projects are progressing without frozen milestones."
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-12">
          <div className="space-y-2.5 lg:col-span-4">
            {disputes.map((d) => (
              <button
                key={d.id}
                onClick={() => setSelectedId(d.id)}
                className={`w-full rounded-2xl border p-4 text-left transition ${
                  d.id === active.id
                    ? 'border-rose-500/35 bg-rose-500/[0.08]'
                    : 'border-slate-800/80 bg-obsidian-900/60 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-white">
                    {d.projectTitle}
                  </span>
                  <StatusBadge status={d.status} />
                </div>
                <p className="mt-1 truncate text-[11px] text-slate-400">{d.milestoneTitle}</p>
                <p className="mt-2 font-mono text-sm font-semibold text-rose-300 tabular-nums">
                  Frozen: {baseUnitsToDisplay(d.disputedAmount, d.asset)}
                </p>
                <p className="mt-1 text-[10.5px] text-slate-500">
                  Opened {formatDate(d.openedAt)}
                </p>
              </button>
            ))}
          </div>

          <GlassCard className="space-y-5 lg:col-span-8">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b divider-soft pb-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-lg font-bold text-white">
                    {active.projectTitle}
                  </h2>
                  <StatusBadge status={active.status} />
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  Milestone: {active.milestoneTitle} · Opened {formatDate(active.openedAt)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">
                  Frozen escrow funds
                </p>
                <p className="mt-0.5 font-mono text-lg font-bold text-rose-300 tabular-nums">
                  {baseUnitsToDisplay(active.disputedAmount, active.asset)}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/60 p-3.5 text-xs leading-relaxed text-slate-300">
              <strong className="text-white">Dispute summary: </strong>
              {active.reason}
              <p className="mt-1.5 text-[11px] text-slate-500">
                Previously released milestones remain irrevocable. Only disputed funds are
                frozen; negotiation deadline {formatDate(active.negotiationDeadline)}.
              </p>
            </div>

            <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
              {active.messages.length === 0 && (
                <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-obsidian-950/50 p-3 text-xs text-slate-500">
                  <MessageSquare className="h-4 w-4" /> No messages yet.
                </div>
              )}
              {active.messages.map((m) => (
                <div
                  key={m.id}
                  className={`rounded-xl border p-3 text-xs ${
                    m.role === 'resolver'
                      ? 'border-sky-500/30 bg-sky-500/[0.07] text-sky-100'
                      : 'border-slate-800/80 bg-obsidian-950/70 text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400">
                    <span className="font-semibold text-white">{m.author}</span>
                    <span>{formatDateTime(m.timestamp)}</span>
                  </div>
                  <p className="mt-1.5 leading-relaxed">{m.body}</p>
                </div>
              ))}
            </div>

            {active.status !== 'RESOLVED' ? (
              <>
                <form onSubmit={handleSend} className="flex gap-2">
                  <input
                    type="text"
                    value={reply}
                    onChange={(e) => setReply(e.target.value)}
                    placeholder="Add negotiation message or evidence reference..."
                    className="field-input !mt-0 flex-1 text-sm"
                  />
                  <Button type="submit" variant="secondary" size="sm" loading={sending}>
                    <Send className="h-3.5 w-3.5" /> Send
                  </Button>
                </form>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (!active) return;
                    api
                      .disputeAssistant({
                        projectId: newProject?.id,
                        disputeId: active.id,
                        context: 'Organize evidence and provide a summary of the disagreement.',
                      })
                      .then((data) => {
                        alert('Dispute Assistant Response:\n' + JSON.stringify(data, null, 2));
                      })
                      .catch((err) => {
                        alert('Dispute assistant request failed: ' + err.message);
                      });
                  }}
                  >
                    <Sparkles className="h-3.5 w-3.5" /> AI Dispute Assistant
                  </Button>

                {isResolver ? (
                  <div className="space-y-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.04] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-emerald-300">
                        <ShieldCheck className="h-4 w-4" /> Authorized resolver settlement
                      </span>
                      <span className="font-mono text-xs text-white">
                        {splitPct}% freelancer / {100 - splitPct}% client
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
                    <p className="text-[11px] leading-relaxed text-slate-400">
                      Your connected resolver wallet will sign the Soroban resolve_dispute
                      transaction. The backend verifies the confirmed transaction and contract
                      state before updating InvoicePilot.
                    </p>
                    <div className="flex justify-end">
                      <Button
                        variant="primary"
                        size="sm"
                        loading={resolving}
                        onClick={handleResolve}
                      >
                        Sign &amp; resolve on-chain
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-2.5 rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3.5 text-[11px] leading-relaxed text-slate-400">
                    <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    Settlement is executed on-chain by the authorized resolver wallet after the
                    negotiation window. Only the resolver can record a verified resolution
                    transaction.
                  </div>
                )}
              </>
            ) : (
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-4 text-xs text-emerald-200">
                <p className="flex items-center gap-2 font-semibold text-emerald-300">
                  <ShieldCheck className="h-4 w-4" /> Dispute resolved
                </p>
                {active.resolution && (
                  <p className="mt-1.5 text-emerald-100/80">
                    Split: {active.resolution.freelancerPct}% freelancer /{' '}
                    {active.resolution.clientPct}% client
                    {active.resolution.txHash
                      ? ` · tx ${active.resolution.txHash.slice(0, 16)}…`
                      : ''}
                  </p>
                )}
              </div>
            )}
          </GlassCard>
        </div>
      )}
    </div>
  );
}
