import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle2,
  AlertTriangle,
  Info,
  XCircle,
  X,
  FlaskConical,
  Loader2,
} from 'lucide-react';
import { cn } from '../../utils/format';

const STATUS_STYLES = {
  COMPLETED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  RELEASED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  PAID: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  FINALIZED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  FUNDED: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  IN_PROGRESS: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  APPROVED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  SUBMITTED: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  AWAITING_APPROVAL: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  PROPOSED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  CREATED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  PENDING_AGREEMENT: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  REVISION_REQUESTED: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  MEDIATION: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  NEGOTIATION: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  DISPUTED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  OVERDUE: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  REFUNDABLE: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  REFUNDED: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  RESOLVED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  LOCKED: 'bg-slate-700/30 text-slate-400 border-slate-600/30',
  DRAFT: 'bg-slate-700/30 text-slate-400 border-slate-600/30',
};

export function StatusBadge({ status, className = '' }) {
  const style = STATUS_STYLES[status] || 'bg-slate-700/40 text-slate-300 border-slate-600/40';
  const label = String(status || 'UNKNOWN').replace(/_/g, ' ');
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide uppercase',
        style,
        className
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-85" />
      {label}
    </span>
  );
}

export function Button({
  children,
  variant = 'primary',
  size = 'md',
  className = '',
  disabled = false,
  loading = false,
  type = 'button',
  ...props
}) {
  const variants = {
    primary:
      'bg-emerald-500 text-slate-950 font-semibold hover:bg-emerald-400 shadow-glow disabled:opacity-50',
    stellar:
      'bg-sky-500 text-slate-950 font-semibold hover:bg-sky-400 disabled:opacity-50',
    secondary:
      'bg-obsidian-800 text-slate-100 border border-slate-700/70 hover:bg-obsidian-700 hover:border-slate-500/60 disabled:opacity-50',
    ghost: 'text-slate-300 hover:text-white hover:bg-white/5 disabled:opacity-50',
    danger:
      'bg-rose-500/15 text-rose-300 border border-rose-500/35 hover:bg-rose-500/25 disabled:opacity-50',
  };

  const sizes = {
    sm: 'px-3 py-1.5 text-xs rounded-lg',
    md: 'px-4 py-2 text-sm rounded-xl',
    lg: 'px-6 py-3 text-sm rounded-xl',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center gap-2 font-medium transition-all duration-150 focus:outline-none focus:ring-2 focus:ring-emerald-400/50 cursor-pointer disabled:cursor-not-allowed',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

export function GlassCard({ children, className = '', ...props }) {
  return (
    <div className={cn('glass-card rounded-2xl p-5', className)} {...props}>
      {children}
    </div>
  );
}

export function StatCard({ label, value, sublabel, icon: Icon, accent = 'emerald', trend }) {
  const accents = {
    emerald: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
    stellar: 'text-sky-400 bg-sky-500/10 border-sky-500/20',
    amber: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
    rose: 'text-rose-400 bg-rose-500/10 border-rose-500/20',
  };

  return (
    <GlassCard className="flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-slate-400">{label}</p>
          <p className="mt-2 font-mono text-2xl font-semibold tracking-tight text-white tabular-nums">
            {value}
          </p>
        </div>
        {Icon && (
          <div className={cn('flex h-10 w-10 items-center justify-center rounded-xl border', accents[accent])}>
            <Icon className="h-5 w-5" />
          </div>
        )}
      </div>
      {(sublabel || trend) && (
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>{sublabel}</span>
          {trend && <span className="font-mono text-emerald-400">{trend}</span>}
        </div>
      )}
    </GlassCard>
  );
}

export function DemoFixtureBanner() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
      <div className="flex items-center gap-2">
        <FlaskConical className="h-4 w-4 text-amber-400 shrink-0" />
        <span>
          <strong>Phase 1 Preview Mode:</strong> Displaying isolated demo fixtures. Real PostgreSQL persistence & Stellar Testnet escrow signing activate in Phases 2–4.
        </span>
      </div>
      <span className="rounded-md bg-amber-500/20 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-amber-300">
        TESTNET TARGET
      </span>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <GlassCard className="flex flex-col items-center justify-center py-12 text-center">
      {Icon && (
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700/70 bg-obsidian-800 text-slate-400">
          <Icon className="h-6 w-6" />
        </div>
      )}
      <h3 className="text-base font-semibold text-white">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-slate-400">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </GlassCard>
  );
}

export function ConfirmModal({ state }) {
  if (!state) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="glass-panel w-full max-w-md rounded-2xl p-6"
      >
        <h3 className="text-lg font-semibold text-white">{state.title || 'Confirm Action'}</h3>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">{state.message}</p>
        <div className="mt-6 flex items-center justify-end gap-3">
          <Button variant="secondary" onClick={state.onCancel}>
            {state.cancelLabel || 'Cancel'}
          </Button>
          <Button variant={state.danger ? 'danger' : 'primary'} onClick={state.onConfirm}>
            {state.confirmLabel || 'Confirm'}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}

export function ToastContainer({ toasts, onDismiss }) {
  const icons = {
    success: <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />,
    warning: <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />,
    error: <XCircle className="h-4 w-4 text-rose-400 shrink-0" />,
    info: <Info className="h-4 w-4 text-sky-400 shrink-0" />,
  };

  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            className="glass-panel flex items-start gap-3 rounded-xl p-3.5 text-sm text-slate-100 shadow-2xl"
          >
            <div className="mt-0.5">{icons[t.type] || icons.info}</div>
            <div className="flex-1 text-xs leading-relaxed text-slate-200">{t.message}</div>
            <button
              onClick={() => onDismiss(t.id)}
              className="text-slate-400 hover:text-white"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
