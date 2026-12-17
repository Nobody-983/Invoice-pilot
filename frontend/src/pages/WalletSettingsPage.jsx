import React from 'react';
import { Wallet, ShieldAlert, CheckCircle2, Globe } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Button, GlassCard } from '../components/ui/Primitives';

export default function WalletSettingsPage() {
  const { wallet, connectDemoWallet, disconnectWallet, user, roleView } = useApp();

  const providers = [
    { name: 'Freighter', desc: 'Official Stellar browser extension wallet' },
    { name: 'Albedo', desc: 'Web-based Stellar signing portal' },
    { name: 'xBull', desc: 'Multi-platform Stellar wallet' },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Stellar Wallet & Security Settings</h1>
        <p className="mt-1 text-sm text-slate-400">
          Connect your non-custodial Stellar wallet. InvoicePilot never asks for or stores private keys or seed phrases.
        </p>
      </div>

      <GlassCard className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-sky-500/30 bg-sky-500/10 text-sky-400">
              <Globe className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">Active Network: Stellar Testnet</h2>
              <p className="font-mono text-xs text-slate-400">
                Test SDF Network ; September 2015
              </p>
            </div>
          </div>
          <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 font-mono text-xs text-sky-300">
            TESTNET ONLY
          </span>
        </div>
      </GlassCard>

      <GlassCard className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Connected Wallet</h2>
          {wallet.connected && (
            <Button variant="danger" size="sm" onClick={disconnectWallet}>
              Disconnect
            </Button>
          )}
        </div>

        {wallet.connected ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              {wallet.provider} · {roleView.toUpperCase()}
            </div>
            <p className="break-all font-mono text-xs text-white">{wallet.publicKey}</p>
            <p className="text-[11px] text-amber-200">
              Phase 1 Preview Key — real Stellar Wallets Kit browser extension signing connects in Phase 3.
            </p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            {providers.map((p) => (
              <button
                key={p.name}
                onClick={() => connectDemoWallet(`${p.name} (Preview)`)}
                className="flex flex-col justify-between rounded-xl border border-slate-800 bg-obsidian-950/70 p-4 text-left hover:border-emerald-500/40 transition"
              >
                <Wallet className="h-5 w-5 text-emerald-400" />
                <div className="mt-3">
                  <p className="text-sm font-semibold text-white">{p.name}</p>
                  <p className="mt-0.5 text-xs text-slate-400">{p.desc}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </GlassCard>

      <GlassCard className="flex items-start gap-3 border-slate-800">
        <ShieldAlert className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
        <div className="text-xs leading-relaxed text-slate-300">
          <p className="font-semibold text-white">Account Security & Key Custody</p>
          <p className="mt-1">
            Signed in as <strong>{user?.name}</strong> ({user?.email}). All financial actions require explicit wallet signature confirmation and backend verification of Stellar ledger state.
          </p>
        </div>
      </GlassCard>
    </div>
  );
}
