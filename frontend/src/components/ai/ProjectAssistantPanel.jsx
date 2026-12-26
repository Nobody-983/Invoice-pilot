import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Info,
  Send,
  Sparkles,
} from 'lucide-react';
import { api } from '../../services/api';
import { Button, GlassCard } from '../ui/Primitives';
import {
  AiBadge,
  AiDisabledNotice,
  AiNotice,
  AiSpinner,
  RetryButton,
  getAiRequestError,
  useAiStatus,
} from './AiShared';
import { extractAssistantAnswer, renderAssistantMarkdown } from '../../ai/assistantResponse';

const MAX_QUESTION = 4000;
const MAX_HISTORY_MESSAGES = 10;
const MAX_HISTORY_CHARS = 30000;

const QUICK_QUESTIONS = [
  'What is the current project status?',
  'Which milestones are outstanding?',
  'What are the payment obligations and release conditions?',
  'What are the agreement review period and revision limits?',
];

function buildApiHistory(displayMessages) {
  const history = displayMessages
    .slice(-MAX_HISTORY_MESSAGES)
    .map((message) => ({ role: message.role, content: message.content }));
  let total = history.reduce((sum, message) => sum + message.content.length, 0);
  while (history.length > 1 && total > MAX_HISTORY_CHARS) {
    const removed = history.shift();
    total -= removed.content.length;
  }
  return history;
}

export default function ProjectAssistantPanel({ project }) {
  const { status, loading: statusLoading, error: statusError, reload: reloadStatus } =
    useAiStatus();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const [retryHistory, setRetryHistory] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    if (endRef.current && typeof endRef.current.scrollIntoView === 'function') {
      endRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [messages, sending]);

  const configured = Boolean(status?.configured);

  const requestAnswer = async (history) => {
    setSending(true);
    setError(null);
    try {
      const data = await api.askProjectAssistant(project.id, { messages: history });
      const plainAnswer = extractAssistantAnswer(data);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: plainAnswer,
          suggestedNextSteps: data.suggestedNextSteps || [],
          needsClarification: Boolean(data.needsClarification),
          meta: data.meta,
          _html: renderAssistantMarkdown(plainAnswer),
        },
      ]);
      setRetryHistory(null);
    } catch (err) {
      setError(getAiRequestError(err, 'Assistant request failed'));
      setRetryHistory(history);
    } finally {
      setSending(false);
    }
  };

  const sendQuestion = async (rawText) => {
    const text = String(rawText || '').trim();
    if (!text || sending) return;
    if (text.length > MAX_QUESTION) {
      setError({ message: `Questions must be at most ${MAX_QUESTION} characters.`, code: null });
      return;
    }
    const nextMessages = [...messages, { role: 'user', content: text }];
    setMessages(nextMessages);
    setInput('');
    setRetryHistory(null);
    await requestAnswer(buildApiHistory(nextMessages));
  };

  const handleRetry = async () => {
    if (!retryHistory || sending) return;
    setError(null);
    await requestAnswer(retryHistory);
  };

  const clearChat = () => {
    setMessages([]);
    setError(null);
    setRetryHistory(null);
  };

  return (
    <GlassCard className="flex h-full flex-col space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b divider-soft pb-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-sky-500/25 bg-sky-500/10 text-sky-300">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-bold text-white">Project Assistant</h2>
              <AiBadge>Read-only</AiBadge>
            </div>
            <p className="mt-1 max-w-xl text-xs leading-relaxed text-slate-400">
              Ask questions about this project&apos;s stored record: status, milestones, payment
              obligations, agreement terms, deadlines and disputes. It cannot change anything or
              access other projects.
            </p>
          </div>
        </div>
        {configured && messages.length > 0 && (
          <Button variant="ghost" size="sm" onClick={clearChat} disabled={sending}>
            Clear chat
          </Button>
        )}
      </div>

      {statusLoading && <AiSpinner label="Checking AI availability…" />}

      {!statusLoading && statusError && (
        <AiNotice
          tone="error"
          action={<RetryButton onClick={reloadStatus} label="Check again" />}
        >
          {statusError}
        </AiNotice>
      )}

      {!statusLoading && !statusError && !configured && (
        <AiDisabledNotice feature="Project Assistant" />
      )}

      {!statusLoading && !statusError && configured && (
        <>
          <div className="flex-1 space-y-3 overflow-y-auto pr-1" style={{ maxHeight: '420px' }}>
            {messages.length === 0 && (
              <div className="space-y-3 rounded-xl border border-dashed border-slate-800/80 bg-obsidian-950/40 p-4">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <Info className="h-3.5 w-3.5 text-sky-400" />
                  Start with a question about this project. Suggested prompts:
                </div>
                <div className="flex flex-wrap gap-2">
                  {QUICK_QUESTIONS.map((question) => (
                    <button
                      key={question}
                      type="button"
                      onClick={() => sendQuestion(question)}
                      disabled={sending}
                      className="rounded-lg border border-slate-700/70 bg-slate-800/50 px-2.5 py-1.5 text-left text-[11px] text-slate-300 transition hover:border-violet-400/40 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {question}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((message, idx) => {
              if (message.role === 'user') {
                return (
                  <div key={`msg-${idx}`} className="flex justify-end">
                    <div className="max-w-[88%] rounded-2xl rounded-br-md border border-emerald-500/20 bg-emerald-500/10 px-3.5 py-2.5">
                      <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-wider text-emerald-300/80">
                        You
                      </p>
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-100">
                        {message.content}
                      </p>
                    </div>
                  </div>
                );
              }
              return (
                <div key={`msg-${idx}`} className="flex justify-start">
                  <div className="max-w-[92%] space-y-2 rounded-2xl rounded-bl-md border border-slate-800/80 bg-obsidian-950/70 px-3.5 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-sky-300/80">
                        <Bot className="h-3 w-3" /> InvoicePilot Assistant
                      </span>
                      <AiBadge className="!px-2 !py-0 !text-[9px]">AI-generated</AiBadge>
                      {message.needsClarification && (
                        <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[9.5px] font-medium text-amber-200">
                          Needs clarification
                        </span>
                      )}
                    </div>
                    {message._html ? (
                      <div className="ai-message-body text-xs leading-relaxed text-slate-200" dangerouslySetInnerHTML={{ __html: message._html }} />
                    ) : (
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
                        {message.content}
                      </p>
                    )}
                    {message.suggestedNextSteps?.length > 0 && (
                      <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-1.5 px-2.5 py-2">
                        <p className="flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-wider text-slate-500">
                          <Sparkles className="h-3 w-3" /> Suggested next steps (AI suggestions)
                        </p>
                        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed text-slate-300">
                          {message.suggestedNextSteps.map((step, stepIdx) => (
                            <li key={`step-${idx}-${stepIdx}`}>{step}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <p className="text-[9.5px] leading-relaxed text-slate-500">
                      {message.meta?.disclaimer ||
                        'Read-only AI response based on stored project records. Verify details before acting.'}
                    </p>
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-bl-md border border-slate-800/80 bg-obsidian-950/70 px-3.5 py-2.5">
                  <AiSpinner label="Reading this project's snapshot…" />
                </div>
              </div>
            )}

            {error && !sending && (
              <AiNotice
                tone="error"
                action={
                  retryHistory ? (
                    <RetryButton onClick={handleRetry} label="Retry" loading={sending} />
                  ) : null
                }
              >
                <span className="font-semibold">Assistant unavailable.</span> {error.message}
              </AiNotice>
            )}

            <div ref={endRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(input);
            }}
            className="space-y-2 border-t divider-soft pt-3"
          >
            <label className="sr-only" htmlFor="project-assistant-input">
              Ask about this project
            </label>
            <div className="flex flex-wrap items-end gap-2">
              <textarea
                id="project-assistant-input"
                rows={2}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    sendQuestion(input);
                  }
                }}
                maxLength={MAX_QUESTION}
                disabled={sending}
                placeholder="e.g. Which milestones are still outstanding?"
                className="field-textarea min-w-0 flex-1 text-xs"
              />
              <Button
                type="submit"
                variant="stellar"
                size="sm"
                loading={sending}
                disabled={sending || !input.trim()}
              >
                <Send className="h-3.5 w-3.5" /> Ask
              </Button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[10px] leading-relaxed text-slate-500">
                Read-only assistant. It cannot sign, fund, release, approve, refund, resolve
                disputes, or modify project records.
              </p>
              <span className="font-mono text-[10px] text-slate-600 tabular-nums">
                {input.length}/{MAX_QUESTION}
              </span>
            </div>
          </form>
        </>
      )}
    </GlassCard>
  );
}
