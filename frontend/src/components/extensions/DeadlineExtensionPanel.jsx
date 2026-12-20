import React, { useState } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  XCircle,
  Clock,
  PenLine,
  ExternalLink,
  AlertTriangle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { formatDateTime, truncateAddress, shortHash } from '../../utils/format';
import { Button, StatusBadge } from '../ui/Primitives';

function toLocalInputValue(dateValue) {
  if (!dateValue) return '';
  const d = new Date(dateValue);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export default function DeadlineExtensionPanel({ project, milestone }) {
  const {
    user,
    proposeExtension,
    respondExtension,
    cancelExtension,
    signExtension,
    confirm,
  } = useApp();
  const [showForm, setShowForm] = useState(false);
  const [newDeadline, setNewDeadline] = useState(() => {
    const base = new Date(milestone.dueDate).getTime();
    const next = new Date(Math.max(base, Date.now()) + 2 * 24 * 3600 * 1000);
    return toLocalInputValue(next);
  });
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const isClient =
    user?.wallet_address === project.clientWalletAddress || user?.id === project.clientId;
  const isFreelancer = user?.id === project.freelancerId;
  const extensions = milestone.extensions || [];
  const active = extensions.find((e) => ['PENDING', 'AGREED'].includes(e.status)) || null;
  const history = extensions.filter((e) => !active || e.id !== active.id);
  const myWallet = user?.wallet_address;
  const otherWallet = isClient ? project.freelancerWalletAddress : project.clientWalletAddress;
  const employerWallet = String(project.clientWalletAddress || '').toUpperCase();
  const freelancerWallet = String(project.freelancerWalletAddress || '').toUpperCase();
  const myWalletUpper = String(myWallet || '').toUpperCase();
  const isEmployerWallet = myWalletUpper === employerWallet;
  const signedWallets = (active?.signedByWallets || []).map((w) => String(w).toUpperCase());
  const mySignatureRecorded = signedWallets.includes(myWalletUpper);
  const freelancerHasSigned = signedWallets.includes(freelancerWallet);
  const employerHasSigned = signedWallets.includes(employerWallet);
  // Non-source auth entry signature must be applied before the source envelope signature.
  const canSignNow = isEmployerWallet ? freelancerHasSigned && !employerHasSigned : !freelancerHasSigned;
  const waitingForWallet = isEmployerWallet
    ? freelancerHasSigned
      ? employerWallet
      : freelancerWallet
    : employerWallet;
  const canPropose =
    ['LOCKED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(milestone.status) &&
    project.escrow &&
    project.escrow.status !== 'CREATED' &&
    !active;

  const handlePropose = async (e) => {
    e.preventDefault();
    setError('');
    if (!newDeadline) {
      setError('Choose the new deadline date and time.');
      return;
    }
    if (reason.trim().length < 5) {
      setError('Explain why the deadline should be extended.');
      return;
    }
    const iso = new Date(newDeadline).toISOString();
    if (new Date(iso).getTime() <= new Date(milestone.dueDate).getTime()) {
      setError('The new deadline must be later than the current deadline.');
      return;
    }
    setBusy('propose');
    try {
      await proposeExtension(milestone.id, { newDeadlineAt: iso, reason: reason.trim() });
      setReason('');
      setShowForm(false);
    } catch (err) {
      setError(err.message || 'Could not propose extension');
    } finally {
      setBusy('');
    }
  };

  const handleRespond = async (accept) => {
    setError('');
    setBusy(accept ? 'accept' : 'reject');
    try {
      await respondExtension(active.id, accept);
    } catch (err) {
      setError(err.message || 'Could not respond');
    } finally {
      setBusy('');
    }
  };

  const handleCancel = async () => {
    setError('');
    setBusy('cancel');
    try {
      await cancelExtension(active.id);
    } catch (err) {
      setError(err.message || 'Could not cancel');
    } finally {
      setBusy('');
    }
  };

  const handleSign = async () => {
    setError('');
    const ok = await confirm({
      title: 'Sign on-chain deadline extension',
      message:
        'Both the employer and freelancer wallets must sign the same Soroban extend_deadline transaction. The deadline changes only after the confirmed transaction is verified on Stellar Testnet.',
      confirmLabel: 'Sign extension transaction',
    });
    if (!ok) return;
    setBusy('sign');
    try {
      await signExtension(active.id);
    } catch (err) {
      setError(err.message || 'Could not sign extension');
    } finally {
      setBusy('');
    }
  };

  if (!isClient && !isFreelancer) return null;

  return (
    <div className="space-y-3 rounded-2xl border border-slate-800/80 bg-obsidian-950/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-sky-400" />
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-sky-300">
            Deadline &amp; mutual extension
          </p>
        </div>
        <span className="text-[11px] text-slate-400">
          Current deadline: <span className="text-slate-200">{formatDateTime(milestone.dueDate)}</span>
        </span>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </div>
      )}

      {active && (
        <div className="space-y-3 rounded-xl border border-slate-800 bg-obsidian-950/70 p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-white">
              Proposed new deadline: {formatDateTime(active.newDeadlineAt)}
            </span>
            <StatusBadge status={active.status} />
          </div>
          <p className="text-slate-400">
            Requested by{' '}
            <span className="text-slate-200">
              {active.requestedBy === user?.id
                ? 'you'
                : active.requestedByUsername || truncateAddress(active.requestedByWallet)}
            </span>
            : “{active.reason}”
          </p>
          <p className="text-[11px] text-slate-500">
            Employer accepted: {active.clientAcceptedAt ? 'yes' : 'pending'} · Freelancer accepted:{' '}
            {active.freelancerAcceptedAt ? 'yes' : 'pending'}. Neither party can change the
            deadline alone.
          </p>

          {active.status === 'PENDING' && active.requestedBy !== user?.id && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="danger"
                size="sm"
                loading={busy === 'reject'}
                onClick={() => handleRespond(false)}
              >
                <XCircle className="h-3.5 w-3.5" /> Reject
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={busy === 'accept'}
                onClick={() => handleRespond(true)}
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Agree to extend
              </Button>
            </div>
          )}
          {active.status === 'PENDING' && active.requestedBy === user?.id && (
            <div className="flex justify-end">
              <Button
                variant="secondary"
                size="sm"
                loading={busy === 'cancel'}
                onClick={handleCancel}
              >
                Cancel request
              </Button>
            </div>
          )}

          {active.status === 'AGREED' && (
            <div className="space-y-2 rounded-lg border border-indigo-500/25 bg-indigo-500/[0.06] p-3">
              <p className="text-[11px] leading-relaxed text-indigo-200/90">
                Both parties agreed. Now both wallets must sign the on-chain{' '}
                <span className="font-mono">extend_deadline</span> transaction for the new deadline
                to take effect. Signing order: the freelancer signs the Soroban authorization entry
                first, then the employer signs the final transaction.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10.5px] text-slate-400">
                  Signed: {signedWallets.length}/2 ·{' '}
                  {mySignatureRecorded ? 'Your signature recorded' : 'Your signature needed'}
                </span>
                {!mySignatureRecorded && canSignNow ? (
                  <Button
                    variant="stellar"
                    size="sm"
                    loading={busy === 'sign'}
                    onClick={handleSign}
                  >
                    <PenLine className="h-3.5 w-3.5" />{' '}
                    {isEmployerWallet ? 'Sign final on-chain transaction' : 'Sign authorization entry'}
                  </Button>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-amber-300">
                    <Clock className="h-3.5 w-3.5" /> Waiting for{' '}
                    {truncateAddress(
                      mySignatureRecorded && isEmployerWallet
                        ? employerWallet
                        : waitingForWallet || otherWallet,
                      5,
                      4
                    )}{' '}
                    to sign
                  </span>
                )}
              </div>
            </div>
          )}

          {active.status === 'EXECUTED' && active.onchainTxHash && (
            <a
              href={`https://stellar.expert/explorer/testnet/tx/${active.onchainTxHash}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-sky-400 hover:underline"
            >
              Deadline updated on-chain · tx {shortHash(active.onchainTxHash)} <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}

      {canPropose && !showForm && (
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={() => setShowForm(true)}>
            <CalendarClock className="h-3.5 w-3.5" /> Request deadline extension
          </Button>
        </div>
      )}

      {showForm && (
        <form onSubmit={handlePropose} className="space-y-2.5 rounded-xl border border-sky-500/25 bg-sky-500/[0.04] p-3.5">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div>
              <label className="field-label">New deadline</label>
              <input
                type="datetime-local"
                value={newDeadline}
                onChange={(e) => setNewDeadline(e.target.value)}
                className="field-input !mt-0 !py-2 text-xs"
              />
            </div>
            <div>
              <label className="field-label">Reason (shared with counterparty)</label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Scope changed, waiting on assets…"
                className="field-input !mt-0 !py-2 text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" type="button" onClick={() => setShowForm(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" size="sm" loading={busy === 'propose'}>
              Send extension proposal
            </Button>
          </div>
        </form>
      )}

      {history.length > 0 && (
        <div className="space-y-1.5 border-t divider-soft pt-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Extension history
          </p>
          {history.map((e) => (
            <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>
                {formatDateTime(e.oldDeadlineAt)} → {formatDateTime(e.newDeadlineAt)}
              </span>
              <span className="inline-flex items-center gap-2">
                <StatusBadge status={e.status} />
                {e.onchainTxHash && (
                  <a
                    href={`https://stellar.expert/explorer/testnet/tx/${e.onchainTxHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-sky-400 hover:underline"
                  >
                    {shortHash(e.onchainTxHash, 6, 4)}
                  </a>
                )}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
