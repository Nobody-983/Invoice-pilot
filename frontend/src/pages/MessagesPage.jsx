import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import {
  MessageSquare,
  Send,
  RefreshCw,
  ArrowLeft,
  AlertTriangle,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { api, apiErrorMessage } from '../services/api';
import { formatDateTime, truncateAddress, cn } from '../utils/format';
import { Button, EmptyState, GlassCard, PageHeader, Skeleton } from '../components/ui/Primitives';

export default function MessagesPage() {
  const {
    conversations,
    refreshConversations,
    sendConversationMessage,
    user,
    dataLoading,
  } = useApp();
  const location = useLocation();
  const [activeId, setActiveId] = useState(location.state?.conversationId || null);
  const [messages, setMessages] = useState([]);

  const [activeConversation, setActiveConversation] = useState(null);
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const bottomRef = useRef(null);

  const loadThread = useCallback(
    async (conversationId, { silent = false } = {}) => {
      if (!conversationId) return;
      if (!silent) setLoadingThread(true);
      try {
        const res = await api.getConversationMessages(conversationId);
        setMessages(res.messages || []);
        setActiveConversation(res.conversation || null);
        setError('');
      } catch (err) {
        if (!silent) setError(apiErrorMessage(err, 'Could not load messages'));
      } finally {
        if (!silent) setLoadingThread(false);
      }
    },
    []
  );

  useEffect(() => {
    if (location.state?.conversationId) {
      setActiveId(location.state.conversationId);
      setMobileThreadOpen(true);
    }
  }, [location.state?.conversationId]);

  useEffect(() => {
    if (!activeId && conversations.length) {
      setActiveId(conversations[0].id);
    }
  }, [conversations, activeId]);

  useEffect(() => {
    if (!activeId) return;
    loadThread(activeId);
  }, [activeId, loadThread]);

  useEffect(() => {
    if (!activeId) return;
    const timer = setInterval(() => {
      loadThread(activeId, { silent: true });
      refreshConversations();
    }, 10000);
    return () => clearInterval(timer);
  }, [activeId, loadThread, refreshConversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshConversations();
      if (activeId) await loadThread(activeId, { silent: true });
    } finally {
      setRefreshing(false);
    }
  };

  const handleSelect = (id) => {
    setActiveId(id);
    setMobileThreadOpen(true);
    setMessages([]);
  };

  const handleSend = async (e) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body || !activeId) return;
    setSending(true);
    setError('');
    try {
      const msg = await sendConversationMessage(activeId, body);
      setDraft('');
      if (msg) {
        setMessages((prev) => [...prev, msg]);
      } else {
        await loadThread(activeId, { silent: true });
      }
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not send message'));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Direct communication"
        title="Messages"
        description="One shared persistent conversation connects each employer and freelancer across all of their projects. Only the two wallets in a pair can read or send messages."
        actions={
          <Button variant="secondary" size="sm" loading={refreshing} onClick={handleRefresh}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        }
      />

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          {error}
        </div>
      )}

      {dataLoading && conversations.length === 0 ? (
        <div className="grid gap-4 lg:grid-cols-12">
          <Skeleton className="h-80 lg:col-span-4" />
          <Skeleton className="h-80 lg:col-span-8" />
        </div>
      ) : conversations.length === 0 ? (
        <EmptyState
          icon={MessageSquare}
          title="No conversations yet"
          description="Open a project workspace and click “Message” to start the shared employer–freelancer conversation. Every project between the same two wallets uses the same conversation."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          <GlassCard
            className={cn(
              '!p-0 lg:col-span-4',
              mobileThreadOpen ? 'hidden lg:block' : 'block'
            )}
          >
            <div className="border-b divider-soft px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                Conversations ({conversations.length})
              </p>
            </div>
            <div className="max-h-[560px] divide-y divide-slate-800/70 overflow-y-auto">
              {conversations.map((c) => (
                <button
                  key={c.id}
                  onClick={() => handleSelect(c.id)}
                  className={cn(
                    'w-full px-4 py-3.5 text-left transition-colors',
                    activeId === c.id
                      ? 'bg-emerald-500/[0.08]'
                      : 'hover:bg-white/[0.03]'
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-white">
                      {c.other?.username || 'InvoicePilot user'}
                    </span>
                    {c.unreadCount > 0 && (
                      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                        {c.unreadCount}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    {c.other?.role === 'client' ? 'Employer' : 'Freelancer'} ·{' '}
                    <span className="font-mono">{truncateAddress(c.other?.wallet, 5, 4)}</span>
                  </p>
                  <p className="mt-1.5 line-clamp-1 text-xs text-slate-500">
                    {c.lastMessage || 'No messages yet'}
                  </p>
                  {c.lastMessageAt && (
                    <p className="mt-1 text-[10px] text-slate-600">
                      {formatDateTime(c.lastMessageAt)}
                    </p>
                  )}
                </button>
              ))}
            </div>
          </GlassCard>

          <GlassCard
            className={cn(
              'flex min-h-[540px] flex-col !p-0 lg:col-span-8',
              mobileThreadOpen ? 'flex' : 'hidden lg:flex'
            )}
          >
            {activeId || activeConversation ? (
              <>
                <div className="flex items-center justify-between gap-3 border-b divider-soft px-5 py-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <button
                      onClick={() => setMobileThreadOpen(false)}
                      className="rounded-lg border border-slate-800 p-1.5 text-slate-300 lg:hidden"
                      aria-label="Back to conversations"
                    >
                      <ArrowLeft className="h-4 w-4" />
                    </button>
                    <div className="min-w-0">
                      <h2 className="truncate font-display text-base font-bold text-white">
                        {activeConversation?.other?.username ||
                          conversations.find((c) => c.id === activeId)?.other?.username ||
                          'Conversation'}
                      </h2>
                      <p className="truncate font-mono text-[10.5px] text-slate-400">
                        {truncateAddress(
                          activeConversation?.other?.wallet ||
                            conversations.find((c) => c.id === activeId)?.other?.wallet,
                          10,
                          6
                        )}{' '}
                        · shared across all projects
                      </p>
                    </div>
                  </div>
                  <span className="hidden items-center gap-1.5 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[10px] text-emerald-300 sm:inline-flex">
                    <ShieldCheck className="h-3 w-3" /> Private
                  </span>
                </div>

                <div className="flex-1 space-y-3 overflow-y-auto bg-obsidian-950/40 p-5">
                  {loadingThread ? (
                    <div className="flex items-center justify-center gap-2 py-10 text-xs text-slate-400">
                      <Loader2 className="h-4 w-4 animate-spin" /> Loading messages…
                    </div>
                  ) : messages.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-500">
                      No messages yet. Send the first message to discuss your projects.
                    </div>
                  ) : (
                    messages.map((m) => {
                      const mine = m.mine ?? m.senderWallet === user?.wallet_address;
                      return (
                        <div
                          key={m.id}
                          className={cn('flex', mine ? 'justify-end' : 'justify-start')}
                        >
                          <div
                            className={cn(
                              'max-w-[85%] rounded-2xl border px-3.5 py-2.5 text-xs leading-relaxed',
                              mine
                                ? 'border-emerald-500/25 bg-emerald-500/[0.1] text-emerald-50'
                                : 'border-slate-800 bg-obsidian-900/80 text-slate-200'
                            )}
                          >
                            <div className="mb-1 flex items-center gap-2 text-[10px] text-slate-400">
                              <span className="font-semibold text-slate-300">
                                {mine ? 'You' : m.senderName || 'Counterparty'}
                              </span>
                              <span>{formatDateTime(m.createdAt)}</span>
                            </div>
                            <p className="whitespace-pre-wrap break-words">{m.body}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={bottomRef} />
                </div>

                <form onSubmit={handleSend} className="flex gap-2 border-t divider-soft p-4">
                  <textarea
                    rows={1}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSend(e);
                      }
                    }}
                    maxLength={4000}
                    placeholder="Write a message…"
                    className="field-textarea !mt-0 min-h-[42px] flex-1 resize-none text-sm"
                  />
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={sending}
                    disabled={!draft.trim()}
                  >
                    <Send className="h-3.5 w-3.5" /> Send
                  </Button>
                </form>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (!activeId) return;
                    api
                      .messageAssistant({
                        conversationId: activeId,
                        projectId: null,
                        messageBody: 'Draft a professional message about our project.',
                        action: 'draft',
                      })
                      .then((data) => {
                        alert('Message Assistant Response:\n' + JSON.stringify(data, null, 2));
                      })
                      .catch((err) => {
                        alert('Message assistant request failed: ' + err.message);
                      });
                  }}
                  >
                    <Sparkles className="h-3.5 w-3.5" /> AI Message Assistant
                  </Button>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center p-8 text-xs text-slate-500">
                Select a conversation to view messages.
              </div>
            )}
          </GlassCard>
        </div>
      )}
    </div>
  );
}
