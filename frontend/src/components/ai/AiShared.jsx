import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { api, apiErrorMessage } from '../../services/api';
import { cn } from '../../utils/format';

export function useAiStatus() {
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.aiStatus();
      setStatus(data);
    } catch (err) {
      setStatus(null);
      setError(apiErrorMessage(err, 'Could not check AI availability'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { status, loading, error, reload: load };
}

export function getAiRequestError(error, fallback = 'AI request failed') {
  return {
    message: apiErrorMessage(error, fallback),
    code: error?.response?.data?.code || null,
  };
}

export function AiBadge({ children = 'AI-generated', className = '' }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border border-violet-400/30 bg-violet-500/10 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-violet-200',
        className
      )}
    >
      <Sparkles className="h-3 w-3" />
      {children}
    </span>
  );
}

const NOTICE_STYLES = {
  info: 'border-sky-500/25 bg-sky-500/[0.06] text-sky-100',
  warning: 'border-amber-500/25 bg-amber-500/[0.06] text-amber-100',
  error: 'border-rose-500/30 bg-rose-500/[0.07] text-rose-100',
  success: 'border-emerald-500/25 bg-emerald-500/[0.06] text-emerald-100',
  muted: 'border-slate-700/70 bg-obsidian-950/60 text-slate-300',
};

const NOTICE_ICONS = {
  info: Info,
  warning: AlertTriangle,
  error: AlertTriangle,
  success: CheckCircle2,
  muted: Info,
};

export function AiNotice({
  tone = 'info',
  icon,
  children,
  action = null,
  className = '',
}) {
  const Icon = icon || NOTICE_ICONS[tone] || Info;
  const iconColor = {
    info: 'text-sky-400',
    warning: 'text-amber-400',
    error: 'text-rose-400',
    success: 'text-emerald-400',
    muted: 'text-slate-400',
  }[tone];
  return (
    <div
      className={cn(
        'flex flex-wrap items-start justify-between gap-3 rounded-xl border p-3.5 text-xs leading-relaxed',
        NOTICE_STYLES[tone] || NOTICE_STYLES.info,
        className
      )}
      role={tone === 'error' ? 'alert' : undefined}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', iconColor)} />
        <div className="min-w-0">{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function AiSpinner({ label = 'Loading…', className = '' }) {
  return (
    <div className={cn('flex items-center gap-2 text-xs text-slate-400', className)}>
      <Loader2 className="h-4 w-4 animate-spin text-violet-300" />
      <span>{label}</span>
    </div>
  );
}

export function RetryButton({ onClick, label = 'Retry', loading = false, className = '' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg border border-slate-700/70 bg-slate-800/70 px-2.5 py-1.5 text-[11px] font-medium text-slate-100 transition hover:border-slate-500/60 hover:bg-slate-700/70 disabled:cursor-not-allowed disabled:opacity-50',
        className
      )}
    >
      <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
      {label}
    </button>
  );
}

export function AiDisabledNotice({ feature }) {
  return (
    <AiNotice tone="muted">
      <p className="font-semibold text-slate-200">{feature} is unavailable</p>
      <p className="mt-1 text-slate-400">
        The server has no AI provider configured (AI_PROVIDER=none). All existing InvoicePilot
        features continue to work normally; ask an administrator to configure server-side AI
        access to enable this assistant.
      </p>
    </AiNotice>
  );
}
