import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Wallet,
  ShieldAlert,
  CheckCircle2,
  Globe,
  LogOut,
  RefreshCw,
  UserCog,
  Coins,
  Loader2,
  KeyRound,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { api } from '../services/api';
import { baseUnitsToDisplay, truncateAddress } from '../utils/format';
import { Button, GlassCard, PageHeader, StatusBadge } from '../components/ui/Primitives';

export default function WalletSettingsPage() {
  const { wallet, user, logout, updateProfile, notify } = useApp();
  const navigate = useNavigate();
  const [username, setUsername] = useState(user?.username || '');
  const [company, setCompany] = useState(user?.company || '');
  const [role, setRole] = useState(user?.role || 'freelancer');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatar_url || '');
  const [saving, setSaving] = useState(false);
  const [balances, setBalances] = useState(null);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [balanceError, setBalanceError] = useState('');

  useEffect(() => {
    setUsername(user?.username || '');
    setCompany(user?.company || '');
    setRole(user?.role || 'freelancer');
    setAvatarUrl(user?.avatar_url || '');
  }, [user]);

  const loadBalances = async () => {
    if (!wallet.publicKey) return;
    setBalanceLoading(true);
    setBalanceError('');
    try {
      const data = await api.walletBalances(wallet.publicKey);
      setBalances(data);
    } catch (err) {
      setBalanceError(
        err?.response?.data?.error || 'Could not load Stellar Testnet balances.'
      );
    } finally {
      setBalanceLoading(false);
    }
  };

  useEffect(() => {
    if (wallet.publicKey) loadBalances();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet.publicKey]);

  const saveProfile = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateProfile({
        username: username.trim() || null,
        company: company.trim() || null,
        role,
        avatarUrl: avatarUrl.trim() || null,
      });
    } catch {
      // toast handled in context
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Non-custodial identity"
        title="Wallet & Settings"
        description="Your verified Stellar public address is your InvoicePilot identity. Private keys and seed phrases never leave your wallet."
      />

      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/25 bg-sky-500/10 text-sky-400">
              <Globe className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Active network: Stellar Testnet
              </h2>
              <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                Test SDF Network ; September 2015
              </p>
            </div>
          </div>
          <span className="rounded-full border border-sky-500/25 bg-sky-500/10 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-sky-300">
            Testnet only
          </span>
        </div>
      </GlassCard>

      <GlassCard className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-white">
              Verified wallet identity
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Connected via {wallet.provider || 'Stellar wallet'} · session authenticated with
              SEP-10 signature verification
            </p>
          </div>
          <Button variant="danger" size="sm" onClick={handleDisconnect}>
            <LogOut className="h-3.5 w-3.5" /> Disconnect
          </Button>
        </div>

        <div className="space-y-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.05] p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
            <CheckCircle2 className="h-4 w-4" /> Cryptographically verified session
          </div>
          <p className="break-all font-mono text-[11.5px] leading-relaxed text-white">
            {wallet.publicKey}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
            <span className="rounded-md bg-obsidian-950/70 px-2 py-1 font-mono">
              {truncateAddress(wallet.publicKey, 10, 8)}
            </span>
            <button
              onClick={() => {
                navigator.clipboard
                  ?.writeText(wallet.publicKey)
                  .then(() => notify('Wallet address copied.', 'success'))
                  .catch(() => {});
              }}
              className="text-sky-400 hover:underline"
            >
              Copy address
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-obsidian-950/60 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Coins className="h-4 w-4 text-emerald-400" /> On-chain Testnet balances
            </div>
            <Button variant="ghost" size="sm" loading={balanceLoading} onClick={loadBalances}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </div>
          {balanceError ? (
            <p className="mt-2 text-xs text-amber-300/90">{balanceError}</p>
          ) : balanceLoading && !balances ? (
            <div className="mt-3 flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading Horizon balances…
            </div>
          ) : balances?.unfunded ? (
            <p className="mt-2 text-xs text-slate-400">
              This wallet has not been funded on Stellar Testnet yet. InvoicePilot activates it
              automatically via Friendbot before your next Testnet transaction, or you can fund it
              manually at{' '}
              <a
                className="text-sky-400 hover:underline"
                href={`https://friendbot.stellar.org/?addr=${encodeURIComponent(wallet.publicKey)}`}
                target="_blank"
                rel="noreferrer"
              >
                friendbot.stellar.org
              </a>
              .
            </p>
          ) : balances ? (
            <div className="mt-3 space-y-2">
              {balances.balances.map((b) => (
                <div
                  key={`${b.asset}-${b.issuer || 'native'}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-800/70 bg-obsidian-900/60 px-3.5 py-2.5 text-xs"
                >
                  <span className="font-medium text-white">{b.asset}</span>
                  <span className="font-mono text-slate-200 tabular-nums">{b.balance}</span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </GlassCard>

      <form onSubmit={saveProfile} className="glass-card rounded-2xl p-5 sm:p-6">
        <div className="flex items-center gap-2">
          <UserCog className="h-4 w-4 text-sky-400" />
          <h2 className="font-display text-base font-bold text-white">Profile details</h2>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Optional profile metadata attached to your verified wallet. No email address is
          required or stored.
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="field-label">Username</label>
            <input
              className="field-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="studio_name"
            />
          </div>
          <div>
            <label className="field-label">Workspace role</label>
            <select
              className="field-select"
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              <option value="freelancer">Freelancer</option>
              <option value="client">Client</option>
            </select>
          </div>
          <div>
            <label className="field-label">Company (optional)</label>
            <input
              className="field-input"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Vance Studio"
            />
          </div>
          <div>
            <label className="field-label">Avatar URL (optional)</label>
            <input
              type="url"
              className="field-input"
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://…"
            />
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between gap-3">
          <StatusBadge status={user?.role || 'freelancer'} />
          <Button type="submit" variant="primary" size="sm" loading={saving}>
            Save profile
          </Button>
        </div>
      </form>

      <GlassCard className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
        <div className="text-xs leading-relaxed text-slate-300">
          <p className="font-semibold text-white">Key custody &amp; wallet security</p>
          <p className="mt-1">
            InvoicePilot never requests seed phrases or private keys and never stores wallet
            secrets. Authentication challenges are short-lived and single-use. Signing out
            revokes the server session; switching wallets requires disconnecting and verifying
            the new wallet address.
          </p>
          <p className="mt-2 inline-flex items-center gap-1.5 text-slate-400">
            <KeyRound className="h-3.5 w-3.5 text-emerald-400" />
            Supported providers today include Freighter, Albedo and xBull through the Stellar
            Wallets Kit.
          </p>
        </div>
      </GlassCard>
    </div>
  );
}
