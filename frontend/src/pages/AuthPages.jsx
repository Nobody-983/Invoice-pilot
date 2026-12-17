import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ShieldCheck, ArrowRight, UserCheck, Briefcase } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Button, GlassCard } from '../components/ui/Primitives';

export function LoginPage() {
  const { loginDemo } = useApp();
  const navigate = useNavigate();
  const [email, setEmail] = useState('elena@vance.studio');
  const [password, setPassword] = useState('••••••••••••');
  const [role, setRole] = useState('freelancer');

  const handleSubmit = (e) => {
    e.preventDefault();
    loginDemo(email, role);
    navigate(role === 'client' ? '/client' : '/dashboard');
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-obsidian-950 p-4">
      <div className="w-full max-w-md space-y-6">
        <Link to="/" className="flex items-center justify-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 text-slate-950">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <span className="text-xl font-bold text-white">InvoicePilot</span>
        </Link>

        <GlassCard className="p-6 sm:p-8">
          <h1 className="text-xl font-bold text-white">Sign in to your workspace</h1>
          <p className="mt-1 text-sm text-slate-400">
            Access financial intelligence, mutual agreements, and Stellar escrows.
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-medium uppercase tracking-wider text-slate-400">
                Role Preview (Phase 1)
              </label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRole('freelancer');
                    setEmail('elena@vance.studio');
                  }}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium transition ${
                    role === 'freelancer'
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-800 bg-obsidian-900 text-slate-400'
                  }`}
                >
                  <Briefcase className="h-4 w-4" />
                  Freelancer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRole('client');
                    setEmail('marcus@northstarlabs.io');
                  }}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-medium transition ${
                    role === 'client'
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                      : 'border-slate-800 bg-obsidian-900 text-slate-400'
                  }`}
                >
                  <UserCheck className="h-4 w-4" />
                  Client
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">Email address</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <Button type="submit" variant="primary" className="w-full py-2.5">
              Sign In
              <ArrowRight className="h-4 w-4" />
            </Button>
          </form>

          <p className="mt-5 text-center text-xs text-slate-400">
            New to InvoicePilot?{' '}
            <Link to="/register" className="text-emerald-400 hover:underline">
              Create an account
            </Link>
          </p>
        </GlassCard>
      </div>
    </div>
  );
}

export function RegisterPage() {
  const { registerDemo } = useApp();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('freelancer');

  const handleSubmit = (e) => {
    e.preventDefault();
    registerDemo({ name: name || 'New Member', email, role });
    navigate(role === 'client' ? '/client' : '/dashboard');
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-obsidian-950 p-4">
      <div className="w-full max-w-md space-y-6">
        <Link to="/" className="flex items-center justify-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 text-slate-950">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <span className="text-xl font-bold text-white">InvoicePilot</span>
        </Link>

        <GlassCard className="p-6 sm:p-8">
          <h1 className="text-xl font-bold text-white">Create your InvoicePilot account</h1>
          <p className="mt-1 text-sm text-slate-400">
            Connect your Stellar wallet later inside Settings — we never request private keys.
          </p>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRole('freelancer')}
                className={`rounded-xl border py-2 text-sm font-medium ${
                  role === 'freelancer'
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-800 bg-obsidian-900 text-slate-400'
                }`}
              >
                I am a Freelancer
              </button>
              <button
                type="button"
                onClick={() => setRole('client')}
                className={`rounded-xl border py-2 text-sm font-medium ${
                  role === 'client'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-obsidian-900 text-slate-400'
                }`}
              >
                I am a Client
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">Full Name</label>
              <input
                type="text"
                required
                placeholder="e.g. Elena Vance"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">Work Email</label>
              <input
                type="email"
                required
                placeholder="you@studio.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">Password</label>
              <input
                type="password"
                required
                minLength={8}
                placeholder="Minimum 8 characters"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-700/70 bg-obsidian-950 px-3.5 py-2.5 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <Button type="submit" variant="primary" className="w-full py-2.5">
              Create Account
              <ArrowRight className="h-4 w-4" />
            </Button>
          </form>

          <p className="mt-5 text-center text-xs text-slate-400">
            Already registered?{' '}
            <Link to="/login" className="text-emerald-400 hover:underline">
              Sign in
            </Link>
          </p>
        </GlassCard>
      </div>
    </div>
  );
}
