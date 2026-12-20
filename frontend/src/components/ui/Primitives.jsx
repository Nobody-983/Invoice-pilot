import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle2,
  AlertTriangle,
  Info,
  XCircle,
  X,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { cn } from '../../utils/format';

const spring = {
  type: 'spring',
  stiffness: 320,
  damping: 26,
  mass: 0.9,
};

const swiftSpring = {
  type: 'spring',
  stiffness: 420,
  damping: 24,
  mass: 0.7,
};

const prefersReducedMotion = typeof window !== 'undefined'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const reducedVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1 },
};

const STATUS_STYLES = {
  COMPLETED: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  RELEASED: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  PAID: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  FINALIZED: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  RESOLVED: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  APPROVED: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  FUNDED: 'bg-sky-500/12 text-sky-300 border-sky-500/30',
  AWAITING_FUNDING: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
  AWAITING_ACCEPTANCE: 'bg-indigo-500/12 text-indigo-300 border-indigo-500/30',
  IN_PROGRESS: 'bg-sky-500/12 text-sky-300 border-sky-500/30',
  VIEWED: 'bg-indigo-500/12 text-indigo-300 border-indigo-500/30',
  SENT: 'bg-sky-500/12 text-sky-300 border-sky-500/30',
  SUBMITTED: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
  PARTIALLY_PAID: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
  PROPOSED: 'bg-indigo-500/12 text-indigo-300 border-indigo-500/30',
  CREATED: 'bg-indigo-500/12 text-indigo-300 border-indigo-500/30',
  PENDING_AGREEMENT: 'bg-indigo-500/12 text-indigo-300 border-indigo-500/30',
  AGREEMENT_FINALIZED: 'bg-indigo-500/12 text-indigo-300 border-indigo-500/30',
  REVISION_REQUESTED: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
  EXTENSION_AGREED: 'bg-indigo-500/12 text-indigo-300 border-indigo-500/30',
  EXECUTED: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30',
  REJECTED: 'bg-rose-500/12 text-rose-300 border-rose-500/30',
  MEDIATION: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
  NEGOTIATION: 'bg-amber-500/12 text-amber-300 border-amber-500/30',
  DISPUTED: 'bg-rose-500/12 text-rose-300 border-rose-500/30',
  OVERDUE: 'bg-rose-500/12 text-rose-300 border-rose-500/30',
  REFUNDABLE: 'bg-rose-500/12 text-rose-300 border-rose-500/30',
  REFUNDED: 'bg-slate-500/12 text-slate-300 border-slate-500/30',
  CANCELLED: 'bg-slate-500/12 text-slate-400 border-slate-500/30',
  LOCKED: 'bg-slate-700/30 text-slate-400 border-slate-600/30',
  DRAFT: 'bg-slate-700/30 text-slate-300 border-slate-600/30',
};

export function StatusBadge({ status, className = '' }) {
  const style = STATUS_STYLES[status] || 'bg-slate-700/40 text-slate-300 border-slate-600/40';
  const label = String(status || 'UNKNOWN').replace(/_/g, ' ');
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-[0.08em] uppercase whitespace-nowrap',
        style,
        className
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current opacity-90" />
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
      'bg-gradient-to-b from-emerald-400 to-emerald-500 text-slate-950 font-semibold shadow-[0_6px_20px_-6px_rgba(16,185,129,0.55),inset_0_1px_0_rgba(255,255,255,0.35)] hover:from-emerald-300 hover:to-emerald-400 active:translate-y-px',
    stellar:
      'bg-gradient-to-b from-sky-400 to-sky-500 text-slate-950 font-semibold shadow-[0_6px_20px_-6px_rgba(14,165,233,0.5),inset_0_1px_0_rgba(255,255,255,0.3)] hover:from-sky-300 hover:to-sky-400 active:translate-y-px',
    secondary:
      'bg-slate-800/70 text-slate-100 border border-slate-700/70 hover:bg-slate-700/70 hover:border-slate-500/60 active:translate-y-px',
    ghost: 'text-slate-300 hover:text-white hover:bg-white/[0.06]',
    danger:
      'bg-rose-500/10 text-rose-300 border border-rose-500/30 hover:bg-rose-500/20 active:translate-y-px',
    outline:
      'bg-transparent text-slate-200 border border-slate-700/80 hover:border-emerald-500/50 hover:text-emerald-300',
  };

  const sizes = {
    xs: 'px-2.5 py-1 text-[11px] rounded-lg gap-1.5',
    sm: 'px-3 py-1.5 text-xs rounded-lg gap-1.5',
    md: 'px-4 py-2 text-sm rounded-xl gap-2',
    lg: 'px-6 py-3 text-sm rounded-xl gap-2',
  };

  return (
    <motion.button
      type={type}
      disabled={disabled || loading}
      whileTap={disabled || loading ? undefined : { scale: prefersReducedMotion ? 1 : 0.98 }}
      className={cn(
        'inline-flex items-center justify-center font-medium transition-colors duration-200 focus-ring cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    >
      {loading && (
        <motion.span
          initial={prefersReducedMotion ? reducedVariants.hidden : { opacity: 0, rotate: 0 }}
          animate={{ opacity: 1, rotate: 360 }}
          transition={{
            opacity: { duration: 0.15 },
            rotate: { duration: 0.8, repeat: Infinity, ease: 'linear' },
          }}
          className="inline-block h-3.5 w-3.5"
        >
          <Loader2 className="h-3.5 w-3.5" />
        </motion.span>
      )}
      {children}
    </motion.button>
  );
}

export function GlassCard({ children, className = '', hover = false, ...props }) {
  return (
    <div
      className={cn('glass-card rounded-2xl p-5 sm:p-6', hover && 'glass-card-lift', className)}
      {...props}
    >
      {children}
    </div>
  );
}

export function StatCard({ label, value, sublabel, icon: Icon, accent = 'emerald', trend, className = '' }) {
  const accents = {
    emerald: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20',
    stellar: 'text-sky-400 bg-sky-500/10 border-sky-500/20',
    amber: 'text-amber-400 bg-amber-500/10 border-amber-500/20',
    rose: 'text-rose-400 bg-rose-500/10 border-rose-500/20',
    indigo: 'text-indigo-400 bg-indigo-500/10 border-indigo-500/20',
    slate: 'text-slate-300 bg-slate-500/10 border-slate-500/20',
  };

  return (
    <GlassCard hover className={cn('flex flex-col justify-between gap-3.5 !p-5', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-slate-400">
            {label}
          </p>
          <p className="mt-2 truncate font-mono text-[26px] font-semibold leading-none tracking-tight text-white tabular-nums">
            {value}
          </p>
        </div>
        {Icon && (
          <div
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border',
              accents[accent] || accents.emerald
            )}
          >
            <Icon className="h-4 w-4" />
          </div>
        )}
      </div>
      {(sublabel || trend) && (
        <div className="flex items-center justify-between gap-2 border-t divider-soft pt-3 text-[11.5px] text-slate-400">
          <span className="truncate">{sublabel}</span>
          {trend && <span className="font-mono font-medium text-emerald-400">{trend}</span>}
        </div>
      )}
    </GlassCard>
  );
}

export function EmptyState({ icon: Icon, title, description, action, className = '' }) {
  return (
    <GlassCard className={cn('flex flex-col items-center justify-center py-14 text-center', className)}>
      {Icon && (
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700/70 bg-slate-900/70 text-slate-400 shadow-inner">
          <Icon className="h-5 w-5" />
        </div>
      )}
      <h3 className="text-base font-semibold text-white">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm leading-relaxed text-slate-400">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </GlassCard>
  );
}

export function Skeleton({ className = '' }) {
  return <div className={cn('skeleton', className)} />;
}

export function PageHeader({ eyebrow, title, description, actions, className = '' }) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-4', className)}>
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-1.5 font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-emerald-400">
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-[26px] font-bold leading-tight tracking-tight text-white sm:text-[30px]">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-400">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
    </div>
  );
}

export function NowalletNotice({ children }) {
  return (
    <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.07] px-4 py-3 text-xs leading-relaxed text-amber-200/90">
      {children}
    </div>
  );
}

export function ConfirmModal({ state }) {
  if (!state) return null;
  return (
    <motion.div
      initial={prefersReducedMotion ? reducedVariants.hidden : { opacity: 0 }}
      animate={prefersReducedMotion ? reducedVariants.visible : { opacity: 1 }}
      exit={prefersReducedMotion ? reducedVariants.hidden : { opacity: 0 }}
      transition={{ duration: 0.25 }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={prefersReducedMotion ? reducedVariants.hidden : { opacity: 0, scale: 0.96, y: 12 }}
        animate={prefersReducedMotion ? reducedVariants.visible : { opacity: 1, scale: 1, y: 0 }}
        exit={prefersReducedMotion ? reducedVariants.hidden : { opacity: 0, scale: 0.96, y: 8 }}
        transition={prefersReducedMotion ? { duration: 0.15 } : spring}
        className="glass-panel w-full max-w-md rounded-2xl p-6"
      >
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">{state.title || 'Confirm Action'}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-300">{state.message}</p>
          </div>
        </div>
        <div className="mt-6 flex items-center justify-end gap-2.5">
          <Button variant="secondary" size="sm" onClick={state.onCancel}>
            {state.cancelLabel || 'Cancel'}
          </Button>
          <Button variant={state.danger ? 'danger' : 'primary'} size="sm" onClick={state.onConfirm}>
            {state.confirmLabel || 'Confirm'}
          </Button>
        </div>
      </motion.div>
    </motion.div>
  );
}

export function ToastContainer({ toasts, onDismiss }) {
  const icons = {
    success: <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />,
    warning: <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />,
    error: <XCircle className="h-4 w-4 shrink-0 text-rose-400" />,
    info: <Info className="h-4 w-4 shrink-0 text-sky-400" />,
  };

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0">
      <AnimatePresence mode="popLayout">
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={prefersReducedMotion ? reducedVariants.hidden : { opacity: 0, y: 20, scale: 0.95 }}
            animate={prefersReducedMotion ? reducedVariants.visible : { opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? reducedVariants.hidden : { opacity: 0, y: 12, scale: 0.95 }}
            transition={prefersReducedMotion ? { duration: 0.15 } : { type: 'spring', stiffness: 350, damping: 30, mass: 0.8 }}
            className="glass-panel pointer-events-auto flex items-start gap-3 rounded-xl p-3.5 text-sm text-slate-100 shadow-2xl"
          >
            <div className="mt-0.5">{icons[t.type] || icons.info}</div>
            <div className="flex-1 text-xs leading-relaxed text-slate-200">{t.message}</div>
            <button
              onClick={() => onDismiss(t.id)}
              className="text-slate-400 transition-colors hover:text-white"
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
