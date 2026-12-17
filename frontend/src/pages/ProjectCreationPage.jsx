import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2, ShieldCheck, ArrowRight } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Button, GlassCard } from '../components/ui/Primitives';

export default function ProjectCreationPage() {
  const { createProject } = useApp();
  const navigate = useNavigate();

  const [title, setTitle] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [asset, setAsset] = useState('USDC');
  const [deadline, setDeadline] = useState('2027-02-15');
  const [description, setDescription] = useState('');
  const [revisionAllowance, setRevisionAllowance] = useState(2);
  const [reviewPeriodHours, setReviewPeriodHours] = useState(72);
  const [gracePeriodHours, setGracePeriodHours] = useState(48);
  const [refundRule, setRefundRule] = useState(
    'Eligible refund only on unsubmitted milestones after deadline + grace period; timely submissions are protected.'
  );
  const [handoverRequirement, setHandoverRequirement] = useState(
    'Full source repository handover and deployment instructions after final milestone release confirmation.'
  );
  const [milestones, setMilestones] = useState([
    {
      title: 'Architecture & Initial Prototype',
      amount: '800',
      dueDate: '2027-01-20',
      acceptanceCriteria: 'Approved technical architecture and clickable staging preview.',
    },
    {
      title: 'Production Implementation & QA',
      amount: '1200',
      dueDate: '2027-02-15',
      acceptanceCriteria: 'All tests passing, documentation, and repo handover checklist.',
    },
  ]);

  const totalNumeric = milestones.reduce((sum, m) => sum + (parseFloat(m.amount) || 0), 0);

  const addMilestone = () => {
    setMilestones((prev) => [
      ...prev,
      { title: '', amount: '500', dueDate: deadline, acceptanceCriteria: '' },
    ]);
  };

  const removeMilestone = (idx) => {
    if (milestones.length <= 1) return;
    setMilestones((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateMilestone = (idx, field, value) => {
    setMilestones((prev) => prev.map((m, i) => (i === idx ? { ...m, [field]: value } : m)));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const created = await createProject({
      title,
      clientName,
      clientEmail,
      asset,
      deadline: `${deadline}T23:59:59Z`,
      description,
      agreementTerms: {
        revisionAllowance: Number(revisionAllowance),
        reviewPeriodHours: Number(reviewPeriodHours),
        gracePeriodHours: Number(gracePeriodHours),
        refundRule,
        disputeCondition: '48h negotiation window followed by platform-mediated split or full settlement.',
        handoverRequirement,
      },
      milestones: milestones.map((m) => ({
        ...m,
        dueDate: `${m.dueDate}T23:59:59Z`,
      })),
    });
    navigate(`/projects/${created.id}/agreement`);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Create Protected Project</h1>
        <p className="mt-1 text-sm text-slate-400">
          Define scope, milestone allocations, and mutual protection terms before inviting the client.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <GlassCard className="space-y-4">
          <h2 className="text-base font-semibold text-white">1. Project & Asset Details</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300">Project Title</label>
              <input
                type="text"
                required
                placeholder="e.g. Fintech Onboarding & Analytics Console"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">Client Name / Company</label>
              <input
                type="text"
                required
                placeholder="Northstar Labs"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">Client Email</label>
              <input
                type="email"
                required
                placeholder="client@company.com"
                value={clientEmail}
                onChange={(e) => setClientEmail(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">Escrow Asset (Stellar Testnet)</label>
              <select
                value={asset}
                onChange={(e) => setAsset(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="USDC">USDC (USD Coin on Stellar)</option>
                <option value="XLM">XLM (Stellar Lumens)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300">Final Deadline</label>
              <input
                type="date"
                required
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300">Scope Description</label>
              <textarea
                rows={3}
                required
                placeholder="Describe deliverables, technical stack, and expected outcomes..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
        </GlassCard>

        <GlassCard className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">2. Milestone Allocations</h2>
              <p className="text-xs text-slate-400">
                Total Escrowed Amount:{' '}
                <span className="font-mono font-semibold text-emerald-400">
                  {totalNumeric.toLocaleString('en-US', { minimumFractionDigits: 2 })} {asset}
                </span>
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={addMilestone}>
              <Plus className="h-3.5 w-3.5" />
              Add Milestone
            </Button>
          </div>

          <div className="space-y-4">
            {milestones.map((m, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-800 bg-obsidian-950/70 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs font-semibold text-sky-400">
                    MILESTONE {idx + 1}
                  </span>
                  {milestones.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeMilestone(idx)}
                      className="text-slate-500 hover:text-rose-400"
                      aria-label="Remove milestone"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-1">
                    <label className="block text-[11px] text-slate-400">Title</label>
                    <input
                      type="text"
                      required
                      value={m.title}
                      onChange={(e) => updateMilestone(idx, 'title', e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700/70 bg-obsidian-900 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400">Amount ({asset})</label>
                    <input
                      type="number"
                      min="1"
                      step="0.01"
                      required
                      value={m.amount}
                      onChange={(e) => updateMilestone(idx, 'amount', e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700/70 bg-obsidian-900 px-3 py-2 font-mono text-sm text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-400">Due Date</label>
                    <input
                      type="date"
                      required
                      value={m.dueDate}
                      onChange={(e) => updateMilestone(idx, 'dueDate', e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700/70 bg-obsidian-900 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-slate-400">Acceptance Criteria</label>
                    <input
                      type="text"
                      required
                      value={m.acceptanceCriteria}
                      onChange={(e) => updateMilestone(idx, 'acceptanceCriteria', e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-700/70 bg-obsidian-900 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="space-y-4">
          <h2 className="text-base font-semibold text-white">3. Mutual Protection & Handover Rules</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="block text-xs text-slate-300">Revision Allowance</label>
              <input
                type="number"
                min="0"
                max="10"
                value={revisionAllowance}
                onChange={(e) => setRevisionAllowance(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300">Client Review Period (hrs)</label>
              <input
                type="number"
                min="24"
                value={reviewPeriodHours}
                onChange={(e) => setReviewPeriodHours(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300">Grace Period (hrs)</label>
              <input
                type="number"
                min="12"
                value={gracePeriodHours}
                onChange={(e) => setGracePeriodHours(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs text-slate-300">Refund & Timeout Policy</label>
              <input
                type="text"
                value={refundRule}
                onChange={(e) => setRefundRule(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs text-slate-300">Source-Code & Handover Requirement</label>
              <input
                type="text"
                value={handoverRequirement}
                onChange={(e) => setHandoverRequirement(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3 py-2 text-sm text-white"
              />
            </div>
          </div>
        </GlassCard>

        <div className="flex items-center justify-end gap-3">
          <Button variant="secondary" onClick={() => navigate('/dashboard')}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="lg">
            <ShieldCheck className="h-4 w-4" />
            Propose Agreement & Generate Hash
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </form>
    </div>
  );
}
