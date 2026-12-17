import React, { useState } from 'react';
import { NavLink, Link, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FolderKanban,
  FileText,
  BarChart3,
  Scale,
  Wallet,
  Plus,
  ShieldCheck,
  Menu,
  X,
  LogOut,
  Users,
  CheckCircle2,
  Clock,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { truncateAddress, cn } from '../../utils/format';
import { Button, DemoFixtureBanner } from '../ui/Primitives';

export default function AppLayout() {
  const {
    user,
    roleView,
    switchRole,
    wallet,
    connectDemoWallet,
    disconnectWallet,
    logout,
    disputes,
  } = useApp();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();

  const openDisputesCount = disputes.filter((d) => d.status !== 'RESOLVED').length;

  const navItems = [
    {
      to: roleView === 'client' ? '/client' : '/dashboard',
      label: roleView === 'client' ? 'Client Overview' : 'Financial Overview',
      icon: LayoutDashboard,
    },
    {
      to: '/projects/prj_atlas_01',
      label: 'Project Workspace',
      icon: FolderKanban,
    },
    {
      to: '/projects/prj_atlas_01/timeline',
      label: 'Milestone Timeline',
      icon: Clock,
    },
    {
      to: '/projects/prj_atlas_01/review',
      label: 'Delivery Review',
      icon: CheckCircle2,
    },
    {
      to: '/invoices',
      label: 'Invoice Centre',
      icon: FileText,
    },
    {
      to: '/analytics',
      label: 'Financial Analytics',
      icon: BarChart3,
    },
    {
      to: '/disputes',
      label: 'Dispute Workspace',
      icon: Scale,
      badge: openDisputesCount > 0 ? openDisputesCount : null,
    },
    {
      to: '/settings',
      label: 'Wallet & Settings',
      icon: Wallet,
    },
  ];

  const handleRoleToggle = () => {
    const next = roleView === 'freelancer' ? 'client' : 'freelancer';
    switchRole(next);
    navigate(next === 'client' ? '/client' : '/dashboard');
  };

  return (
    <div className="flex min-h-screen bg-obsidian-950 text-slate-100">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-slate-800/80 bg-obsidian-900/95 backdrop-blur-xl transition-transform duration-200 lg:static lg:translate-x-0',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800/80 px-5">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 text-slate-950 shadow-glow">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-white">InvoicePilot</span>
              <span className="block font-mono text-[10px] uppercase tracking-widest text-emerald-400">
                Stellar Escrow
              </span>
            </div>
          </Link>
          <button
            onClick={() => setSidebarOpen(false)}
            className="text-slate-400 hover:text-white lg:hidden"
            aria-label="Close sidebar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-4">
          <Button
            variant="primary"
            className="w-full justify-center"
            onClick={() => {
              setSidebarOpen(false);
              navigate('/projects/new');
            }}
          >
            <Plus className="h-4 w-4" />
            New Protected Project
          </Button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) =>
                  cn(
                    'flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
                    isActive
                      ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/25'
                      : 'text-slate-400 hover:bg-white/5 hover:text-slate-100 border border-transparent'
                  )
                }
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.badge && (
                  <span className="rounded-full bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] text-rose-300">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Role & Session Footer */}
        <div className="border-t border-slate-800/80 p-4 space-y-3">
          <div className="rounded-xl border border-slate-800 bg-obsidian-950/80 p-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] uppercase tracking-wider text-slate-400">
                Active Persona
              </span>
              <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase text-sky-300">
                {roleView}
              </span>
            </div>
            <p className="mt-1 truncate text-sm font-semibold text-white">{user?.name}</p>
            <p className="truncate text-xs text-slate-400">{user?.email}</p>
            <button
              onClick={handleRoleToggle}
              className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700/70 bg-obsidian-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-obsidian-700"
            >
              <Users className="h-3.5 w-3.5 text-sky-400" />
              Switch to {roleView === 'freelancer' ? 'Client' : 'Freelancer'} View
            </button>
          </div>

          <button
            onClick={() => {
              logout();
              navigate('/login');
            }}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-slate-400 hover:bg-white/5 hover:text-rose-300"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-800/80 bg-obsidian-950/85 px-4 backdrop-blur-xl sm:px-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg border border-slate-800 p-2 text-slate-300 hover:text-white lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden sm:flex items-center gap-2 rounded-full border border-sky-500/25 bg-sky-500/10 px-3 py-1">
              <span className="h-2 w-2 rounded-full bg-sky-400" />
              <span className="font-mono text-[11px] font-medium text-sky-300">
                STELLAR TESTNET
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {wallet.connected ? (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span className="font-mono text-xs text-emerald-200">
                  {truncateAddress(wallet.publicKey)}
                </span>
                <button
                  onClick={disconnectWallet}
                  className="ml-1 text-[11px] text-slate-400 hover:text-white"
                  title="Disconnect wallet"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => connectDemoWallet('Freighter (Preview)')}
              >
                <Wallet className="h-3.5 w-3.5 text-emerald-400" />
                Connect Wallet
              </Button>
            )}
          </div>
        </header>

        <main className="flex-1 space-y-6 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <DemoFixtureBanner />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
