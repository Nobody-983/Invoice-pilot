import React, { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ShieldCheck,
  Wallet,
  CheckCircle2,
  Lock,
  ArrowRight,
  AlertCircle,
  Loader2,
  KeyRound,
  Globe,
  UserCheck,
  Briefcase,
  Eye,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import InvoicePilotHero from '../components/three/InvoicePilotHero';
import { WALLET_PROVIDERS, devWalletAvailable } from '../services/wallet';
import { Button } from '../components/ui/Primitives';

const STEPS = [
  'Connecting to your Stellar wallet…',
  'Requesting a single-use authentication challenge…',
  'Waiting for your wallet signature…',
  'Verifying signature and opening your session…',
];

const authPanelVariants = {
  hidden: { opacity: 0, x: 18 },
  visible: (i) => ({
    opacity: 1,
    x: 0,
    transition: { duration: 0.4, delay: i * 0.04, ease: 'easeOut' },
  }),
};

export function LoginPage() {
  const { connectAndAuthenticate, isAuthenticated, authLoading } = useApp();
  const navigate = useNavigate();
  const location = useLocation();
  const [busy, setBusy] = useState(null);
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const [showDev, setShowDev] = useState(false);

  useEffect(() => {
    if (!authLoading && isAuthenticated) {
      navigate(location.state?.from || '/dashboard', { replace: true });
    }
  }, [authLoading, isAuthenticated, location.state, navigate]);

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-obsidian-950">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
      </div>
    );
  }

  if (isAuthenticated) {
    return <Navigate to={location.state?.from || '/dashboard'} replace />;
  }

  const featureCards = [
    {
      title: 'Escrow custody',
      text: 'Funds are held in a Stellar Soroban contract until each milestone is verified.',
      accent: 'border-emerald-500/30',
      badge: 'USDC · XLM · Deterministic',
    },
    {
      title: 'Cryptographic identity',
      text: 'Login is a short-lived SEP-10 challenge signed by your wallet, not a password.',
      accent: 'border-sky-500/30',
      badge: 'SEP-10 · Testnet Verified',
    },
    {
      title: 'Milestone transparency',
      text: 'Every release is tied to an agreed deliverable, not to trust alone.',
      accent: 'border-amber-500/30',
      badge: 'On-chain evidence',
    },
  ];

  const handleConnect = async (providerId, label) => {
    setError('');
    setBusy(label);
    setStep(0);
    const timer = setInterval(() => {
      setStep((s) => (s < STEPS.length - 1 ? s + 1 : s));
    }, 900);
    try {
      await connectAndAuthenticate(providerId);
      clearInterval(timer);
      navigate(location.state?.from || '/dashboard', { replace: true });
    } catch (err) {
      clearInterval(timer);
      setError(err.message || 'Wallet authentication failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-obsidian-950 p-4 sm:p-6">
      <div className="grid-backdrop pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-[420px] w-[720px] -translate-x-1/2 rounded-full bg-emerald-500/[0.07] blur-3xl" />

      <div className="relative z-10 grid w-full max-w-5xl gap-8 lg:grid-cols-12 lg:items-center">
        <div className="space-y-6 lg:col-span-5">
          <Link to="/" className="inline-flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 text-slate-950 shadow-glow">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <span className="font-display text-xl font-bold tracking-tight text-white">
              InvoicePilot
            </span>
          </Link>

          <div>
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.18em] text-emerald-400">
              Wallet-only authentication
            </p>
            <h1 className="mt-3 font-display text-[34px] font-extrabold leading-[1.08] tracking-tight text-white sm:text-[40px]">
              Your Stellar wallet is{' '}
              <span className="bg-gradient-to-r from-emerald-400 via-teal-300 to-sky-400 bg-clip-text text-transparent">
                your identity.
              </span>
            </h1>
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-slate-400">
              Sign in cryptographically with Freighter or any supported Stellar wallet. No
              email, no password, no seed phrases. Your verified public address signs a
              single-use SEP-10 challenge to open a session.
            </p>
          </div>

          <div className="space-y-2.5 text-xs text-slate-300">
            <AnimatePresence mode="popLayout">
              {[
                'We never ask for seed phrases or private keys',
                'Every login signs a short-lived, single-use challenge',
                'Stellar Testnet identity is verified server-side before access',
              ].map((line) => (
                <motion.div
                  custom={line}
                  variants={authPanelVariants}
                  initial="hidden"
                  animate="visible"
                  key={line}
                  className="flex items-center gap-2.5"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <span>{line}</span>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>

          <div className="mt-10 space-y-6">
            <h2 className="font-display text-lg font-bold text-white">
              Why wallet login is different
            </h2>
            <ul className="space-y-4">
              {featureCards.map((card, idx) => (
                <motion.div
                  custom={idx + 2}
                  variants={authPanelVariants}
                  initial="hidden"
                  animate="visible"
                  key={card.title}
                  className={`rounded-xl border ${card.accent} bg-obsidian-900/70 p-4`}
                >
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10">
                      <Eye className="h-4 w-4 text-emerald-400" />
                    </div>
                    <div>
                      <p className="font-semibold text-white">{card.title}</p>
                      <p className="mt-0.5 text-xs text-slate-400">{card.text}</p>
                      <p className="mt-2 font-mono text-[10px] text-emerald-300">{card.badge}</p>
                    </div>
                  </div>
                </motion.div>
              ))}
            </ul>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <Lock className="h-3.5 w-3.5 text-emerald-400/80" />
            <span>Freighter, SEP-10 and Soroban signing remain untouched.</span>
          </div>

          <p className="mt-6 text-center text-xs text-slate-400">
            Already registered?{' '}
            <Link to="/register" className="text-emerald-400 hover:underline">
              Create an account
            </Link>
          </p>
        </div>

        <div className="mt-10 space-y-6 lg:col-span-7">
          <InvoicePilotHero />

          <motion.div
            custom={0}
            variants={authPanelVariants}
            initial="hidden"
            animate="visible"
            className="glass-panel rounded-3xl p-6 sm:p-8"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-white">
                  Connect Stellar Wallet
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Choose a wallet to authenticate on Stellar Testnet.
                </p>
              </div>
              <div className="flex items-center gap-1.5 rounded-full border border-sky-500/25 bg-sky-500/[0.08] px-2.5 py-1 font-mono text-[10px] text-sky-300">
                <Globe className="h-3 w-3" />
                TESTNET
              </div>
            </div>

            {error && (
              <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/[0.08] p-3.5 text-xs leading-relaxed text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <div>
                  <p className="font-semibold text-rose-100">Authentication not completed</p>
                  <p className="mt-0.5">{error}</p>
                </div>
              </div>
            )}

            {busy ? (
              <div className="mt-6 rounded-2xl border border-emerald-500/25 bg-emerald-500/[0.05] p-5">
                <div className="flex items-center gap-3">
                  <Loader2 className="h-5 w-5 animate-spin text-emerald-400" />
                  <div>
                    <p className="text-sm font-semibold text-white">
                      Authenticating with {busy}
                    </p>
                    <p className="mt-0.5 text-xs text-emerald-300/90">{STEPS[step]}</p>
                  </div>
                </div>
                <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-all duration-700"
                    style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
                  />
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
                  Check your wallet extension for a signature request. Approving it only signs
                  the authentication challenge — it never moves funds.
                </p>
              </div>
            ) : (
              <div className="mt-6 space-y-3">
                {WALLET_PROVIDERS.map((provider, idx) => (
                  <button
                    key={provider.id}
                    onClick={() => handleConnect(provider.id, provider.name)}
                    className="group flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-700/60 bg-obsidian-950/70 px-4 py-3.5 text-left transition-all duration-200 hover:border-emerald-500/40 hover:bg-emerald-500/[0.04]"
                  >
                    <span className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700/70 bg-obsidian-900 text-emerald-400 group-hover:border-emerald-500/30">
                        <Wallet className="h-4 w-4" />
                      </span>
                      <span>
                        <span className="flex items-center gap-2 text-sm font-semibold text-white">
                          {provider.name}
                          {idx === 0 && (
                            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[9px] uppercase tracking-wider text-emerald-300">
                              Recommended
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-400">
                          {provider.desc}
                        </span>
                      </span>
                    </span>
                    <ArrowRight className="h-4 w-4 text-slate-500 transition-transform group-hover:translate-x-0.5 group-hover:text-emerald-400" />
                  </button>
                ))}

                <button
                  onClick={() => handleConnect(undefined, 'Stellar Wallet')}
                  className="w-full rounded-xl border border-dashed border-slate-700/70 px-4 py-2.5 text-xs text-slate-400 transition hover:border-slate-500 hover:text-slate-200"
                >
                  More supported wallets…
                </button>

                {devWalletAvailable() && (
                  <div className="border-t divider-soft pt-4">
                    <button
                      onClick={() => setShowDev((v) => !v)}
                      className="text-[11px] text-slate-500 hover:text-slate-300"
                    >
                      Local development options
                    </button>
                    {showDev && (
                      <div className="mt-2.5 rounded-xl border border-amber-500/20 bg-amber-500/[0.05] p-3">
                        <p className="text-[11px] leading-relaxed text-amber-200/80">
                          Generate an in-memory ephemeral Stellar keypair to test the real
                          SEP-10 flow locally. No key is stored or transmitted; dev builds only.
                        </p>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="mt-2.5"
                          onClick={() => handleConnect('dev', 'Dev Ephemeral Wallet')}
                        >
                          <KeyRound className="h-3.5 w-3.5 text-amber-300" />
                          Connect Dev Wallet (Testnet)
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="mt-6 flex items-start gap-2 border-t divider-soft pt-4 text-[11px] leading-relaxed text-slate-500">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400/80" />
              <span>
                Session tokens are issued only after the backend verifies the wallet signature
                against the configured Stellar network. Disconnecting revokes the session.
              </span>
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}

export function RegisterPage() {
  return <Navigate to="/login" replace />;
}
