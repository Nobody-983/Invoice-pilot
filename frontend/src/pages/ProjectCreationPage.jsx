import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Trash2, ShieldCheck, ArrowRight, AlertTriangle, Wallet, Coins } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToInput, baseUnitsToDisplay, displayToBaseUnits } from '../utils/format';
import { Button, GlassCard, PageHeader } from '../components/ui/Primitives';
import MilestoneAssistantPanel from '../components/ai/MilestoneAssistantPanel';

function toIso(dateStr, endOfDay = true) {
  return new Date(`${dateStr}T${endOfDay ? '23:59:59' : '00:00:00'}.000Z`).toISOString();
}

export default function ProjectCreationPage() {
  const { createProject, createJob, user } = useApp();
  const navigate = useNavigate();
  const isEmployer = user?.role === 'client';

  const [title, setTitle] = useState('');
  const [clientName, setClientName] = useState(user?.company || user?.username || '');
  const [clientWalletAddress, setClientWalletAddress] = useState('');
  const [freelancerWalletAddress, setFreelancerWalletAddress] = useState('');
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
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const totalUnits = useMemo(
    () =>
      milestones.reduce((sum, m) => sum + BigInt(displayToBaseUnits(m.amount || '0')), 0n),
    [milestones]
  );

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

  const applyMilestoneSuggestions = (suggestions) => {
    const next = (suggestions?.milestones || []).map((m) => ({
      title: m.title,
      amount: baseUnitsToInput(m.amountUnits),
      dueDate: String(m.dueAt || '').slice(0, 10),
      acceptanceCriteria: m.acceptanceCriteria,
    }));
    if (next.length) setMilestones(next);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const freelancerWallet = freelancerWalletAddress.trim().toUpperCase();
    if (!isEmployer && !/^G[A-Z2-7]{55}$/.test(clientWalletAddress.trim().toUpperCase())) {
      setError('Enter a valid Stellar public wallet address for the client (starts with G).');
      return;
    }
    if (isEmployer && !/^G[A-Z2-7]{55}$/.test(freelancerWallet)) {
      setError('Enter a valid Stellar public wallet address for the freelancer (starts with G).');
      return;
    }
    if (totalUnits <= 0n) {
      setError('Total project amount must be greater than zero.');
      return;
    }
    for (const m of milestones) {
      if (!/^\d+$/.test(String(m.amount).replace('.', ''))) {
        setError('Milestone amounts must be numeric.');
        return;
      }
      if (BigInt(displayToBaseUnits(m.amount || '0')) <= 0n) {
        setError('Each milestone amount must be positive.');
        return;
      }
    }
    setSubmitting(true);
    try {
      const basePayload = {
        title: title.trim(),
        description: description.trim(),
        assetCode: asset,
        deadlineAt: toIso(deadline),
        terms: {
          revisionAllowance: Number(revisionAllowance),
          reviewPeriodHours: Number(reviewPeriodHours),
          gracePeriodHours: Number(gracePeriodHours),
          refundRule,
          disputeCondition:
            '48h negotiation window followed by platform-mediated split or full settlement.',
          handoverRequirement,
        },
        milestones: milestones.map((m) => ({
          title: m.title.trim(),
          acceptanceCriteria: m.acceptanceCriteria.trim(),
          amountUnits: displayToBaseUnits(m.amount),
          dueAt: toIso(m.dueDate),
        })),
      };
      if (isEmployer) {
        const created = await createJob({
          ...basePayload,
          freelancerWalletAddress: freelancerWallet,
          clientName: clientName.trim() || undefined,
        });
        navigate(`/projects/${created.id}`);
      } else {
        const created = await createProject({
          ...basePayload,
          clientName: clientName.trim(),
          clientWalletAddress: clientWalletAddress.trim().toUpperCase(),
        });
        navigate(`/projects/${created.id}/agreement`);
      }
    } catch (err) {
      setError(err.message || 'Could not create project');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        eyebrow={isEmployer ? 'Employer job posting' : 'Mutual agreement workflow'}
        title={isEmployer ? 'Post a funded job' : 'Create protected project'}
        description={
          isEmployer
            ? 'Define the job scope, milestones and USDC or XLM budget. You will deposit the full escrow amount on-chain immediately after posting, before the freelancer can accept.'
            : 'Define scope, milestone allocations and mutual protection terms before inviting the client via their Stellar wallet.'
        }
      />

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          {error}
        </div>
      )}

      <MilestoneAssistantPanel
        asset={asset}
        initialDescription={description}
        initialDeliverables={milestones
          .map((m) => m.title)
          .filter(Boolean)
          .join('\n')}
        initialBudget={totalUnits > 0n ? baseUnitsToInput(totalUnits) : ''}
        initialCompletionDate={deadline}
        onApply={applyMilestoneSuggestions}
      />

      <form onSubmit={handleSubmit} className="space-y-5">
        <GlassCard className="space-y-5">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-500/10 font-mono text-[10px] font-bold text-emerald-400">
              01
            </span>
            <h2 className="font-display text-base font-bold text-white">
              Project &amp; wallet identity
            </h2>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="field-label">Project title</label>
              <input
                type="text"
                required
                placeholder="e.g. Fintech Onboarding & Analytics Console"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="field-input"
              />
            </div>
            <div>
              <label className="field-label">
                {isEmployer ? 'Company / employer name' : 'Client name / company'}
              </label>
              <input
                type="text"
                required
                placeholder={isEmployer ? 'Northstar Labs' : 'Northstar Labs'}
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="field-input"
              />
            </div>
            {isEmployer ? (
              <div>
                <label className="field-label">Assigned freelancer Stellar wallet</label>
                <div className="relative">
                  <Wallet className="pointer-events-none absolute left-3 top-1/2 mt-1 h-3.5 w-3.5 -translate-y-1/2 text-emerald-400/80" />
                  <input
                    type="text"
                    required
                    placeholder="G..."
                    value={freelancerWalletAddress}
                    onChange={(e) => setFreelancerWalletAddress(e.target.value.toUpperCase())}
                    className="field-input field-input-mono !pl-9"
                    spellCheck={false}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  The freelancer must have connected this wallet to InvoicePilot at least once.
                  Escrow funds are locked before the job becomes available for them to accept.
                </p>
              </div>
            ) : (
              <div>
                <label className="field-label">Client Stellar wallet</label>
                <div className="relative">
                  <Wallet className="pointer-events-none absolute left-3 top-1/2 mt-1 h-3.5 w-3.5 -translate-y-1/2 text-emerald-400/80" />
                  <input
                    type="text"
                    required
                    placeholder="G..."
                    value={clientWalletAddress}
                    onChange={(e) => setClientWalletAddress(e.target.value.toUpperCase())}
                    className="field-input field-input-mono !pl-9"
                    spellCheck={false}
                  />
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Client identity is their verified Stellar wallet — no email addresses are used.
                </p>
              </div>
            )}
            <div>
              <label className="field-label">Escrow asset (Stellar Testnet)</label>
              <select
                value={asset}
                onChange={(e) => setAsset(e.target.value)}
                className="field-select"
              >
                <option value="USDC">USDC (USD Coin on Stellar)</option>
                <option value="XLM">XLM (Stellar Lumens)</option>
              </select>
            </div>
            <div>
              <label className="field-label">Final deadline</label>
              <input
                type="date"
                required
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="field-input"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="field-label">Scope description</label>
              <textarea
                rows={3}
                required
                placeholder="Describe deliverables, technical stack, and expected outcomes..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="field-textarea"
              />
            </div>
          </div>
        </GlassCard>

        <GlassCard className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-sky-500/10 font-mono text-[10px] font-bold text-sky-400">
                02
              </span>
              <div>
                <h2 className="font-display text-base font-bold text-white">
                  Milestone allocations
                </h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  Total escrowed amount:{' '}
                  <span className="font-mono font-semibold text-emerald-400">
                    {baseUnitsToDisplay(totalUnits, asset)}
                  </span>
                </p>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={addMilestone}>
              <Plus className="h-3.5 w-3.5" /> Add milestone
            </Button>
          </div>

          <div className="space-y-3.5">
            {milestones.map((m, idx) => {
              const lineUnits = BigInt(displayToBaseUnits(m.amount || '0'));
              return (
                <div
                  key={idx}
                  className="space-y-3 rounded-2xl border border-slate-800/80 bg-obsidian-950/60 p-4"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-sky-400">
                      Milestone {idx + 1}
                    </span>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                        {baseUnitsToDisplay(lineUnits, asset)}
                      </span>
                      {milestones.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeMilestone(idx)}
                          className="rounded-lg p-1.5 text-slate-500 transition hover:bg-rose-500/10 hover:text-rose-400"
                          aria-label="Remove milestone"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-1">
                      <label className="field-label">Title</label>
                      <input
                        type="text"
                        required
                        value={m.title}
                        onChange={(e) => updateMilestone(idx, 'title', e.target.value)}
                        className="field-input !py-2 text-[13px]"
                      />
                    </div>
                    <div>
                      <label className="field-label">Amount ({asset})</label>
                      <input
                        type="text"
                        inputMode="decimal"
                        required
                        value={m.amount}
                        onChange={(e) => updateMilestone(idx, 'amount', e.target.value)}
                        className="field-input field-input-mono !py-2"
                      />
                    </div>
                    <div>
                      <label className="field-label">Due date</label>
                      <input
                        type="date"
                        required
                        value={m.dueDate}
                        onChange={(e) => updateMilestone(idx, 'dueDate', e.target.value)}
                        className="field-input !py-2 text-[13px]"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="field-label">Acceptance criteria</label>
                      <input
                        type="text"
                        required
                        value={m.acceptanceCriteria}
                        onChange={(e) =>
                          updateMilestone(idx, 'acceptanceCriteria', e.target.value)
                        }
                        className="field-input !py-2 text-[13px]"
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </GlassCard>

        <GlassCard className="space-y-5">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-amber-500/10 font-mono text-[10px] font-bold text-amber-400">
              03
            </span>
            <h2 className="font-display text-base font-bold text-white">
              Mutual protection &amp; handover rules
            </h2>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="field-label">Revision allowance</label>
              <input
                type="number"
                min="0"
                max="10"
                value={revisionAllowance}
                onChange={(e) => setRevisionAllowance(e.target.value)}
                className="field-input"
              />
            </div>
            <div>
              <label className="field-label">Review period (hrs)</label>
              <input
                type="number"
                min="12"
                max="720"
                value={reviewPeriodHours}
                onChange={(e) => setReviewPeriodHours(e.target.value)}
                className="field-input"
              />
            </div>
            <div>
              <label className="field-label">Grace period (hrs)</label>
              <input
                type="number"
                min="12"
                max="720"
                value={gracePeriodHours}
                onChange={(e) => setGracePeriodHours(e.target.value)}
                className="field-input"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="field-label">Refund &amp; timeout policy</label>
              <input
                type="text"
                value={refundRule}
                onChange={(e) => setRefundRule(e.target.value)}
                className="field-input"
              />
            </div>
            <div className="sm:col-span-3">
              <label className="field-label">Source-code &amp; handover requirement</label>
              <input
                type="text"
                value={handoverRequirement}
                onChange={(e) => setHandoverRequirement(e.target.value)}
                className="field-input"
              />
            </div>
          </div>
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] p-3.5 text-[11.5px] leading-relaxed text-emerald-200/80">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            {isEmployer
              ? 'Escrow is mandatory: you must deposit the full budget into the Soroban contract before the freelancer accepts the job. The funds only move when you approve milestones, or are refunded under the agreed deadline rules.'
              : 'The agreement terms and milestones are hashed (SHA-256) and must be accepted by both wallets before escrow funding is allowed.'}
          </div>
        </GlassCard>

        <div className="flex items-center justify-end gap-2.5">
          <Button variant="secondary" onClick={() => navigate('/projects')} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" size="lg" loading={submitting}>
            <Coins className="h-4 w-4" />
            {isEmployer ? 'Post job & continue to funding' : 'Propose agreement v1'}
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </form>
    </div>
  );
}
