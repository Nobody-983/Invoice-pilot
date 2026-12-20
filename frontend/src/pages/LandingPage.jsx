import React, { Suspense, lazy } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  ShieldCheck,
  ArrowRight,
  Lock,
  FileCheck2,
  TrendingUp,
  Scale,
  CheckCircle2,
  Sparkles,
  Wallet,
  Layers,
} from 'lucide-react';
import { Button, GlassCard } from '../components/ui/Primitives';

const EscrowVaultHero = lazy(() => import('../components/three/EscrowVaultHero'));

export default function LandingPage() {
  const pillars = [
    {
      icon: FileCheck2,
      title: 'Mutual Agreement Hash',
      desc: 'Both parties review, revise, and accept identical project terms. A SHA-256 fingerprint locks the agreement before funding.',
      accent: 'text-sky-400 bg-sky-500/10 border-sky-500/20',
    },
    {
      icon: Lock,
      title: 'Full Stellar On-Chain Escrow',
      desc: 'Clients deposit 100% of project USDC or XLM into a Soroban smart contract upfront. Funds stay secured until milestones pass review.',
      accent: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
    },
    {
      icon: TrendingUp,
      title: 'Financial Intelligence First',
      desc: 'Real-time cashflow visibility: secured revenue, expected payouts, overdue invoices, and confirmed blockchain ledger metrics.',
      accent: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
    },
    {
      icon: Scale,
      title: 'Hybrid Dispute & Timeout Rules',
      desc: 'On-time submissions protect freelancers from unfair auto-refunds; negotiation and resolver split settlements settle disputes cleanly.',
      accent: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
    },
  ];

  const steps = [
    { num: '01', title: 'Propose & Lock Terms', text: 'Define milestones, deadlines, revision limits, and handover rules. Both parties accept v1.' },
    { num: '02', title: 'Fund Soroban Vault', text: 'Client connects Stellar wallet and transfers total USDC/XLM into the audited escrow contract.' },
    { num: '03', title: 'Deliver & Verify', text: 'Freelancer submits live previews, screenshots, and hashed evidence without leaking source early.' },
    { num: '04', title: 'Release & Handover', text: 'Approved milestones trigger deterministic on-chain payouts, followed by confirmed code handover.' },
  ];

  return (
    <div className="min-h-screen bg-obsidian-950 text-slate-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-slate-800/70 bg-obsidian-950/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 text-slate-950">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <span className="text-lg font-bold tracking-tight text-white">InvoicePilot</span>
          </Link>

          <nav className="hidden items-center gap-7 text-sm text-slate-300 md:flex">
            <a href="#features" className="hover:text-white transition-colors">Intelligence</a>
            <a href="#workflow" className="hover:text-white transition-colors">Escrow Flow</a>
            <a href="#wallet-auth" className="hover:text-white transition-colors">Wallet Auth</a>
          </nav>

          <div className="flex items-center gap-3">
            <Link to="/login">
              <Button variant="ghost" size="sm">Connect Wallet</Button>
            </Link>
            <Link to="/dashboard">
              <Button variant="primary" size="sm">
                Launch App
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden py-14 sm:py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-12">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45 }}
            className="space-y-6 lg:col-span-6"
          >
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-300">
              <Sparkles className="h-3.5 w-3.5" />
              Financial Intelligence + Stellar Soroban Escrow
            </div>

            <h1 className="text-4xl font-extrabold tracking-tight text-white sm:text-5xl lg:text-[3.4rem] lg:leading-[1.08]">
              Get paid on every milestone.{' '}
              <span className="bg-gradient-to-r from-emerald-400 via-teal-300 to-sky-400 bg-clip-text text-transparent">
                Never chase an invoice again.
              </span>
            </h1>

            <p className="max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
              InvoicePilot combines real-time freelance financial intelligence with non-custodial
              Stellar smart contract escrow. Sign in with your Stellar wallet only — no email or
              password — then issue premium invoices, lock mutual agreements and release USDC or
              XLM deterministically.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <Link to="/login">
                <Button variant="primary" size="lg">
                  <Wallet className="h-4 w-4" />
                  Connect Stellar Wallet
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <a href="#workflow">
                <Button variant="secondary" size="lg">
                  See how escrow works
                </Button>
              </a>
            </div>

            {/* Live Intelligence KPI Strip */}
            <div className="grid grid-cols-3 gap-4 border-t border-slate-800/80 pt-6">
              <div>
                <p className="font-mono text-xl font-bold text-white tabular-nums">100%</p>
                <p className="text-xs text-slate-400">Upfront Escrow Custody</p>
              </div>
              <div>
                <p className="font-mono text-xl font-bold text-emerald-400 tabular-nums">USDC · XLM</p>
                <p className="text-xs text-slate-400">Stellar Testnet Assets</p>
              </div>
              <div>
                <p className="font-mono text-xl font-bold text-sky-400 tabular-nums">~5s</p>
                <p className="text-xs text-slate-400">Ledger Settlement</p>
              </div>
            </div>
          </motion.div>

          {/* 3D Escrow Vault Hero */}
          <motion.div
            initial={{ opacity: 0, scale: 0.97 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.55, delay: 0.1 }}
            className="lg:col-span-6"
          >
            <Suspense
              fallback={
                <div className="flex h-[420px] items-center justify-center rounded-3xl border border-slate-800 bg-obsidian-900">
                  <span className="font-mono text-xs text-slate-400">Initializing 3D Vault...</span>
                </div>
              }
            >
              <EscrowVaultHero />
            </Suspense>
          </motion.div>
        </div>
      </section>

      {/* Core Pillars */}
      <section id="features" className="border-t border-slate-800/60 py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <p className="font-mono text-xs uppercase tracking-widest text-emerald-400">
              Built for Independent Professionals & Clients
            </p>
            <h2 className="mt-2 text-3xl font-bold tracking-tight text-white sm:text-4xl">
              Financial clarity backed by programmable trust
            </h2>
          </div>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {pillars.map((p) => {
              const Icon = p.icon;
              return (
                <GlassCard key={p.title} className="flex flex-col gap-4">
                  <div className={`flex h-11 w-11 items-center justify-center rounded-xl border ${p.accent}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-white">{p.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-400">{p.desc}</p>
                  </div>
                </GlassCard>
              );
            })}
          </div>
        </div>
      </section>

      {/* Wallet-only authentication band */}
      <section id="wallet-auth" className="border-t border-slate-800/60 py-14">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <GlassCard className="flex flex-wrap items-center justify-between gap-6 border-emerald-500/20 !p-6 sm:!p-8">
            <div className="max-w-2xl">
              <p className="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-emerald-400">
                Wallet-only identity · SEP-10
              </p>
              <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-white">
                No email. No password. Just cryptographic proof of your Stellar wallet.
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-slate-400">
                Connect Freighter (or another supported Stellar wallet), sign a single-use
                challenge transaction, and the backend verifies your signature against Stellar
                Testnet before issuing a revocable session. Seed phrases and private keys are
                never requested or stored.
              </p>
            </div>
            <Link to="/login">
              <Button variant="primary" size="lg">
                <Wallet className="h-4 w-4" /> Connect Stellar Wallet
              </Button>
            </Link>
          </GlassCard>
        </div>
      </section>

      {/* 4-Step Escrow Flow */}
      <section id="workflow" className="border-t border-slate-800/60 bg-obsidian-900/40 py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="font-mono text-xs uppercase tracking-widest text-sky-400">
                Deterministic Lifecycle
              </p>
              <h2 className="mt-2 text-3xl font-bold tracking-tight text-white">
                How protected milestones work
              </h2>
            </div>
            <Link to="/projects/new">
              <Button variant="secondary" size="sm">
                <Layers className="h-4 w-4 text-emerald-400" />
                Try Project Builder
              </Button>
            </Link>
          </div>

          <div className="mt-10 grid gap-5 md:grid-cols-4">
            {steps.map((s) => (
              <GlassCard key={s.num} className="relative flex flex-col justify-between gap-4">
                <span className="font-mono text-xs font-bold text-emerald-400">STEP {s.num}</span>
                <div>
                  <h3 className="text-base font-semibold text-white">{s.title}</h3>
                  <p className="mt-2 text-sm text-slate-400 leading-relaxed">{s.text}</p>
                </div>
                <div className="flex items-center gap-1.5 text-xs text-slate-300">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Audited state transition</span>
                </div>
              </GlassCard>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-slate-800/80 py-8">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-slate-500 sm:px-6">
          <p>InvoicePilot — Financial Intelligence & Stellar Soroban Payment Protection</p>
          <div className="flex items-center gap-4">
            <Link to="/login" className="hover:text-slate-300">Connect Wallet</Link>
            <Link to="/dashboard" className="hover:text-slate-300">Dashboard</Link>
            <Link to="/invoices" className="hover:text-slate-300">Invoice Centre</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
