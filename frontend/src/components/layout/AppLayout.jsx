import React, { useEffect, useState } from 'react';
import { NavLink, Link, Outlet, useNavigate, useLocation, Navigate } from 'react-router-dom';
import {
  LayoutDashboard,
  FolderKanban,
  FileText,
  MessageSquare,
  Scale,
  Wallet,
  Plus,
  ShieldCheck,
  Menu,
  X,
  LogOut,
  CheckCircle2,
  Settings,
  Loader2,
  Bell,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { truncateAddress, cn } from '../../utils/format';
import { Button } from '../ui/Primitives';

export default function AppLayout() {
  const {
    authLoading,
    isAuthenticated,
    user,
    wallet,
    logout,
    disputes,
    loadData,
    conversations,
    notifications,
    notificationsUnread,
    markNotificationRead,
    markAllNotificationsRead,
  } = useApp();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!authLoading && isAuthenticated) {
      loadData();
    }
  }, [location.pathname, authLoading, isAuthenticated, loadData]);

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-obsidian-950">
        <div className="flex flex-col items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400 to-sky-500 text-slate-950 shadow-glow">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <div className="flex items-center gap-2 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
            Verifying wallet session…
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  const openDisputesCount = disputes.filter((d) => d.status !== 'RESOLVED').length;
  const unreadMessagesCount = (conversations || []).reduce(
    (sum, c) => sum + Number(c.unreadCount || 0),
    0
  );
  const isEmployer = user?.role === 'client';

  const navItems = [
    { to: '/dashboard', label: 'Overview', icon: LayoutDashboard },
    { to: '/projects', label: isEmployer ? 'Jobs & Projects' : 'Projects & Jobs', icon: FolderKanban },
    {
      to: '/messages',
      label: 'Messages',
      icon: MessageSquare,
      badge: unreadMessagesCount > 0 ? unreadMessagesCount : null,
    },
    { to: '/invoices', label: 'Invoice Centre', icon: FileText },
    {
      to: '/disputes',
      label: 'Dispute Workspace',
      icon: Scale,
      badge: openDisputesCount > 0 ? openDisputesCount : null,
    },
    { to: '/settings', label: 'Wallet & Settings', icon: Settings },
  ];

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex min-h-screen bg-obsidian-950 text-slate-100">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-50 flex w-[248px] flex-col border-r border-slate-800/70 bg-[#070b14] backdrop-blur-2xl lg:static lg:translate-x-0 transition-transform duration-300',
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        )}
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-800/70 px-5">
          <Link to="/dashboard" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-sky-500 text-slate-950 shadow-glow">
              <ShieldCheck className="h-[18px] w-[18px]" />
            </div>
            <div>
              <span className="font-display text-[15px] font-bold tracking-tight text-white">
                InvoicePilot
              </span>
              <span className="block font-mono text-[9px] uppercase tracking-[0.18em] text-emerald-400">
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
            {isEmployer ? 'Post a New Job' : 'New Protected Project'}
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
                    'group flex items-center justify-between rounded-xl px-3 py-2.5 text-[13px] font-medium border',
                    isActive
                      ? 'border-emerald-500/25 text-emerald-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                      : 'text-slate-400 border-transparent',
                  )
                }
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </span>
                {item.badge && (
                  <span className="rounded-full bg-rose-500/20 px-2 py-0.5 font-mono text-[10px] text-rose-300">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-slate-800/70 p-4">
          <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/80 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[9px] uppercase tracking-[0.14em] text-slate-500">
                Wallet Identity
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-emerald-300">
                <CheckCircle2 className="h-2.5 w-2.5" />
                Verified
              </span>
            </div>
            <p className="mt-1.5 truncate text-[13px] font-semibold text-white">
              {user?.username || 'Stellar account'}
            </p>
            <p className="mt-0.5 truncate font-mono text-[10.5px] text-slate-400">
              {truncateAddress(user?.wallet_address, 6, 4)}
            </p>
            <span className="mt-2 inline-flex rounded-md bg-sky-500/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-sky-300">
              {user?.role}
            </span>
          </div>

          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-slate-400 transition-colors hover:bg-white/[0.04] hover:text-rose-300"
          >
            <LogOut className="h-4 w-4" />
            Disconnect Wallet
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-slate-800/70 bg-obsidian-950/80 px-4 backdrop-blur-2xl sm:px-6">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg border border-slate-800 p-2 text-slate-300 hover:text-white lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden items-center gap-2 rounded-full border border-sky-500/25 bg-sky-500/[0.08] px-3 py-1 sm:flex">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400 animate-pulse" />
              <span className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-sky-300">
                Stellar Testnet
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative">
              <button
                onClick={() => setNotifOpen((v) => !v)}
                className="relative rounded-lg border border-slate-800 p-2 text-slate-300 transition hover:text-white"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {notificationsUnread > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 font-mono text-[9px] font-bold text-white">
                    {notificationsUnread > 9 ? '9+' : notificationsUnread}
                  </span>
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 top-11 z-50 w-80 max-w-[90vw] rounded-2xl border border-slate-700/80 bg-[#0b1220] p-3 shadow-2xl">
                  <div className="flex items-center justify-between gap-2 border-b divider-soft pb-2">
                    <span className="text-xs font-semibold text-white">Notifications</span>
                    {notificationsUnread > 0 && (
                      <button
                        onClick={() => markAllNotificationsRead()}
                        className="text-[10.5px] text-emerald-400 hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="mt-2 max-h-80 space-y-1.5 overflow-y-auto">
                    {(notifications || []).length === 0 ? (
                      <p className="py-4 text-center text-[11px] text-slate-500">
                        No notifications yet.
                      </p>
                    ) : (
                      notifications.slice(0, 12).map((n) => (
                        <button
                          key={n.id}
                          onClick={() => {
                            if (!n.read_at) markNotificationRead(n.id);
                            if (n.project_id) {
                              navigate(`/projects/${n.project_id}`);
                              setNotifOpen(false);
                            }
                          }}
                          className={`block w-full rounded-xl border px-3 py-2 text-left transition ${
                            n.read_at
                              ? 'border-slate-800/70 bg-obsidian-950/40'
                              : 'border-emerald-500/20 bg-emerald-500/[0.06]'
                          }`}
                        >
                          <p className="text-[11.5px] font-semibold text-white">{n.title}</p>
                          <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-relaxed text-slate-400">
                            {n.body}
                          </p>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.08] px-3 py-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span className="font-mono text-[11px] text-emerald-200">
                {truncateAddress(wallet.publicKey)}
              </span>
            </div>
            <Button variant="ghost" size="sm" onClick={() => navigate('/settings')}>
              <Wallet className="h-3.5 w-3.5 text-slate-400" />
              <span className="hidden sm:inline">Wallet</span>
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="animate-fade-up">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
