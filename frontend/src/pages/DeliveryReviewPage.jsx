import React, { useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  UploadCloud,
  ExternalLink,
  CheckCircle2,
  RotateCcw,
  ShieldAlert,
  Hash,
  ArrowLeft,
  AlertTriangle,
  Paperclip,
  Trash2,
  Download,
  GitBranch,
  Globe,
  FileText,
  Clock,
  Loader2,
  History,
  MessageSquare,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { api, apiErrorMessage } from '../services/api';
import {
  baseUnitsToDisplay,
  formatDate,
  formatDateTime,
  shortHash,
  truncateAddress,
} from '../utils/format';
import { Button, GlassCard, StatusBadge, EmptyState } from '../components/ui/Primitives';
import DeadlineExtensionPanel from '../components/extensions/DeadlineExtensionPanel';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_FILES = 5;

function fileSizeLabel(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function SubmissionFileList({ files, onDownload }) {
  if (!files || !files.length) return null;
  return (
    <div className="space-y-1.5">
      {files.map((f) => (
        <div
          key={f.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-obsidian-950/60 px-3 py-2 text-[11.5px]"
        >
          <span className="flex min-w-0 items-center gap-2 text-slate-200">
            <Paperclip className="h-3.5 w-3.5 shrink-0 text-sky-400" />
            <span className="truncate font-medium">{f.originalName}</span>
            <span className="shrink-0 text-slate-500">{fileSizeLabel(f.sizeBytes)}</span>
          </span>
          <span className="flex items-center gap-2">
            <span className="hidden font-mono text-[10px] text-slate-500 sm:inline">
              sha256 {String(f.sha256 || '').slice(0, 12)}…
            </span>
            <Button variant="secondary" size="xs" onClick={() => onDownload(f)}>
              <Download className="h-3 w-3" /> Download
            </Button>
          </span>
        </div>
      ))}
    </div>
  );
}

function SubmissionDetails({ deliverable, onDownload }) {
  if (!deliverable) return null;
  const links = [];
  if (deliverable.repoUrl) links.push({ label: 'GitHub repository', url: deliverable.repoUrl, icon: GitBranch });
  if (deliverable.deployUrl) links.push({ label: 'Live deployment', url: deliverable.deployUrl, icon: Globe });
  if (deliverable.previewUrl && deliverable.previewUrl !== deliverable.deployUrl) {
    links.push({ label: 'Live preview', url: deliverable.previewUrl, icon: Globe });
  }
  for (const url of deliverable.evidenceUrls || []) {
    links.push({ label: 'Supporting evidence', url, icon: ExternalLink });
  }

  return (
    <div className="space-y-2.5 rounded-2xl border border-slate-800/80 bg-obsidian-950/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-2 font-semibold text-white">
          <FileText className="h-3.5 w-3.5 text-emerald-400" />
          Submitted deliverable
          {deliverable.status && <StatusBadge status={deliverable.status} />}
        </span>
        <span className="text-slate-400">
          Submitted {formatDateTime(deliverable.submittedAt)}
        </span>
      </div>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-300">
        {deliverable.summary}
      </p>
      {deliverable.completionNotes && (
        <div className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3 text-xs leading-relaxed text-slate-300">
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Completion notes
          </p>
          {deliverable.completionNotes}
        </div>
      )}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {links.map((l, idx) => {
            const Icon = l.icon;
            return (
              <a
                key={`${l.url}-${idx}`}
                href={l.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-sky-500/25 bg-sky-500/[0.06] px-2.5 py-1.5 text-[11px] text-sky-300 hover:border-sky-400/40"
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{l.label}: {l.url}</span>
              </a>
            );
          })}
        </div>
      )}
      <SubmissionFileList files={deliverable.files} onDownload={onDownload} />
      <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1 font-mono">
          <Hash className="h-3.5 w-3.5 text-emerald-400" />
          {shortHash(deliverable.evidenceHash, 16, 8)}
        </span>
        {deliverable.submissionId && (
          <span className="font-mono text-slate-500">
            Submission ID: {String(deliverable.submissionId).slice(0, 8)}…
          </span>
        )}
      </div>
    </div>
  );
}

function SubmissionForm({ project, milestone, onSubmit }) {
  const { uploadMilestoneFile, deleteMilestoneFile } = useApp();
  const [summary, setSummary] = useState('');
  const [repoUrl, setRepoUrl] = useState('');
  const [deployUrl, setDeployUrl] = useState('');
  const [evidenceText, setEvidenceText] = useState('');
  const [completionNotes, setCompletionNotes] = useState('');
  const [files, setFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef(null);

  const handleFilesSelected = async (e) => {
    const selected = Array.from(e.target.files || []);
    e.target.value = '';
    if (!selected.length) return;
    setError('');
    if (files.length + selected.length > MAX_FILES) {
      setError(`You can attach at most ${MAX_FILES} files per submission.`);
      return;
    }
    setUploading(true);
    try {
      for (const file of selected) {
        if (file.size > MAX_FILE_BYTES) {
          throw new Error(`${file.name} exceeds the 8 MB file limit.`);
        }
        const uploaded = await uploadMilestoneFile(milestone.id, file);
        setFiles((prev) => [...prev, uploaded]);
      }
    } catch (err) {
      setError(apiErrorMessage(err, err.message || 'File upload failed'));
    } finally {
      setUploading(false);
    }
  };

  const handleRemoveFile = async (file) => {
    setError('');
    try {
      if (file.id) await deleteMilestoneFile(milestone.id, file.id);
      setFiles((prev) => prev.filter((f) => f.id !== file.id));
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not remove file'));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (summary.trim().length < 5) {
      setError('Describe the work completed (at least 5 characters).');
      return;
    }
    const evidenceUrls = evidenceText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const raw of [repoUrl, deployUrl, ...evidenceUrls].filter(Boolean)) {
      try {
        const u = new URL(raw);
        if (!['http:', 'https:'].includes(u.protocol)) throw new Error('protocol');
      } catch {
        setError(`Invalid URL: ${raw}. Use full https:// links.`);
        return;
      }
    }
    setBusy(true);
    try {
      await onSubmit({
        summary: summary.trim(),
        repoUrl: repoUrl.trim() || undefined,
        deployUrl: deployUrl.trim() || undefined,
        evidenceUrls,
        completionNotes: completionNotes.trim() || undefined,
        files,
      });
      setSummary('');
      setRepoUrl('');
      setDeployUrl('');
      setEvidenceText('');
      setCompletionNotes('');
      setFiles([]);
    } catch (err) {
      setError(err.message || 'Submission failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="space-y-3 rounded-2xl border border-sky-500/25 bg-sky-500/[0.04] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-sky-300">
          Submit deliverables &amp; evidence
        </p>
        <span className="text-[10px] text-slate-500">
          {milestone.revisionsUsed > 0
            ? `Resubmission after revision (${milestone.revisionsUsed} used)`
            : 'Evidence is hashed and anchored on-chain'}
        </span>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </div>
      )}

      <div>
        <label className="field-label">Description of completed work (required)</label>
        <textarea
          rows={3}
          required
          placeholder="Summarize what was built, how acceptance criteria are met, and any test results…"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          className="field-textarea !mt-0 text-sm"
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="field-label">GitHub repository link</label>
          <input
            type="url"
            placeholder="https://github.com/you/project"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            className="field-input !mt-0 !py-2 text-xs"
          />
        </div>
        <div>
          <label className="field-label">Live deployment link</label>
          <input
            type="url"
            placeholder="https://your-app.example.com"
            value={deployUrl}
            onChange={(e) => setDeployUrl(e.target.value)}
            className="field-input !mt-0 !py-2 text-xs"
          />
        </div>
      </div>

      <div>
        <label className="field-label">Supporting evidence links (one per line)</label>
        <textarea
          rows={2}
          placeholder="https://... (screenshots, docs, design files, test reports)"
          value={evidenceText}
          onChange={(e) => setEvidenceText(e.target.value)}
          className="field-textarea !mt-0 text-xs"
        />
      </div>

      <div>
        <label className="field-label">Completion notes</label>
        <textarea
          rows={2}
          placeholder="Anything the employer should know when reviewing (setup, credentials, limitations)"
          value={completionNotes}
          onChange={(e) => setCompletionNotes(e.target.value)}
          className="field-textarea !mt-0 text-xs"
        />
      </div>

      <div className="space-y-2">
        <label className="field-label">Attach files (optional · up to 5 files · max 8 MB each)</label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            disabled={uploading || files.length >= MAX_FILES}
            onChange={handleFilesSelected}
            accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.csv,.json,.zip,.doc,.docx,.xls,.xlsx,.pptx"
            className="hidden"
          />
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={uploading}
            disabled={files.length >= MAX_FILES}
            onClick={() => fileInputRef.current?.click()}
          >
            <Paperclip className="h-3.5 w-3.5" />
            {uploading ? 'Uploading…' : 'Choose files'}
          </Button>
          <span className="text-[10.5px] text-slate-500">
            PDF, images, docs, zip, csv/json. Active content (HTML/SVG/scripts) rejected.
          </span>
        </div>
        {files.length > 0 && (
          <div className="space-y-1.5">
            {files.map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-obsidian-950/70 px-3 py-2 text-[11.5px]"
              >
                <span className="flex min-w-0 items-center gap-2 text-slate-200">
                  <Paperclip className="h-3.5 w-3.5 text-sky-400" />
                  <span className="truncate">{f.originalName}</span>
                  <span className="text-slate-500">{fileSizeLabel(f.sizeBytes)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveFile(f)}
                  className="rounded p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                  aria-label="Remove attached file"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex justify-end">
        <Button type="submit" variant="primary" size="sm" loading={busy} disabled={uploading}>
          <UploadCloud className="h-3.5 w-3.5" /> Hash &amp; submit for review
        </Button>
      </div>
    </form>
  );
}

export default function DeliveryReviewPage() {
  const { id } = useParams();
  const {
    projects,
    user,
    submitMilestone,
    requestMilestoneRevision,
    approveAndReleaseMilestone,
    openDispute,
    claimRefund,
    confirm,
  } = useApp();

  const project = projects.find((p) => p.id === id);
  const [revisionNote, setRevisionNote] = useState('');
  const [activeRevisionId, setActiveRevisionId] = useState(null);
  const [busyMilestone, setBusyMilestone] = useState(null);
  const [error, setError] = useState('');

  if (!project) {
    return (
      <EmptyState
        icon={UploadCloud}
        title="Review workspace unavailable"
        description="This project does not exist or your wallet does not have access."
        action={
          <Link to="/projects">
            <Button variant="secondary" size="sm">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to projects
            </Button>
          </Link>
        }
      />
    );
  }

  const isFreelancer = user?.id === project.freelancerId;
  const isClient =
    user?.wallet_address === project.clientWalletAddress || user?.id === project.clientId;
  const terms = project.agreementTerms || {};
  const reviewableMilestones = project.milestones.filter(
    (m) => !['LOCKED', 'DRAFT'].includes(m.status)
  );

  const handleSubmit = async (m, deliverable) => {
    setError('');
    setBusyMilestone(`${m.id}-submit`);
    try {
      await submitMilestone(project.id, m.id, deliverable);
    } catch (err) {
      setError(err.message || 'Submission failed');
      throw err;
    } finally {
      setBusyMilestone(null);
    }
  };

  const handleApprove = async (m) => {
    setError('');
    const ok = await confirm({
      title: 'Approve & release milestone payment',
      message: `Sign the Soroban approve_milestone transaction to release ${baseUnitsToDisplay(
        m.amount,
        project.asset
      )} to the freelancer wallet. The backend verifies the confirmed transaction before recording release.`,
      confirmLabel: 'Sign & release on-chain',
    });
    if (!ok) return;
    setBusyMilestone(`${m.id}-approve`);
    try {
      await approveAndReleaseMilestone(project.id, m.id);
    } catch (err) {
      setError(err.message || 'Release failed');
    } finally {
      setBusyMilestone(null);
    }
  };

  const handleRevision = async (m) => {
    setError('');
    const reason = revisionNote.trim();
    if (reason.length < 5) {
      setError('A revision explanation is required (at least 5 characters).');
      return;
    }
    setBusyMilestone(`${m.id}-revision`);
    try {
      await requestMilestoneRevision(project.id, m.id, reason);
      setActiveRevisionId(null);
      setRevisionNote('');
    } catch (err) {
      setError(err.message || 'Revision request failed');
    } finally {
      setBusyMilestone(null);
    }
  };

  const handleDispute = async (m, reasonOverride = null) => {
    setError('');
    const ok = await confirm({
      title: 'Open milestone dispute?',
      message:
        'Disputed funds are frozen in the escrow contract until an authorized resolver settles them. Only previously unreleased milestone funds can be disputed.',
      confirmLabel: 'Open dispute',
      danger: true,
    });
    if (!ok) return;
    setBusyMilestone(`${m.id}-dispute`);
    try {
      await openDispute({
        projectId: project.id,
        milestoneId: m.id,
        reason:
          reasonOverride ||
          (isClient
            ? 'Delivery disputed during employer review.'
            : 'Freelancer opened a dispute for resolver mediation.'),
      });
    } catch (err) {
      setError(err.message || 'Could not open dispute');
    } finally {
      setBusyMilestone(null);
    }
  };

  const handleRefund = async (m) => {
    setError('');
    const ok = await confirm({
      title: 'Claim on-chain milestone refund?',
      message: `Sign the Soroban claim_refund transaction to return ${baseUnitsToDisplay(
        m.amount,
        project.asset
      )} to your employer wallet. Only unsubmitted milestones past deadline + grace can be refunded.`,
      confirmLabel: 'Sign & claim refund',
      danger: true,
    });
    if (!ok) return;
    setBusyMilestone(`${m.id}-refund`);
    try {
      await claimRefund(project.id, m.id);
    } catch (err) {
      setError(err.message || 'Refund failed');
    } finally {
      setBusyMilestone(null);
    }
  };

  const handleDownloadFile = async (file) => {
    try {
      const blob = await api.downloadSubmissionFile(file.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.originalName || 'attachment';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(apiErrorMessage(err, 'File download failed'));
    }
  };

  const deadlineInfo = (m) => {
    const graceMs = Number(terms.gracePeriodHours ?? 48) * 3600 * 1000;
    const dueMs = new Date(m.dueDate).getTime();
    const graceEnds = dueMs + graceMs;
    return {
      graceEnds,
      afterGrace: Date.now() > graceEnds,
      inGrace: Date.now() > dueMs && Date.now() <= graceEnds,
    };
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link
            to={`/projects/${project.id}`}
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 transition hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to {project.title}
          </Link>
          <h1 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-white">
            Delivery, submission &amp; review
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Freelancers submit deliverables, links and files with an on-chain evidence hash.
            Employers inspect evidence, approve to release escrow, or request revisions.
          </p>
        </div>
        <Link
          to="/messages"
          className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:underline"
        >
          <MessageSquare className="h-3.5 w-3.5" /> Message {isClient ? 'freelancer' : 'employer'}
        </Link>
      </div>

      {error && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          {error}
        </div>
      )}

      <div className="space-y-4">
        {reviewableMilestones.length === 0 && (
          <EmptyState
            icon={UploadCloud}
            title="No milestones available yet"
            description="Fund the escrow on-chain before submitting or reviewing milestone deliveries."
          />
        )}
        {reviewableMilestones.map((m) => {
          const info = deadlineInfo(m);
          const canSubmit =
            isFreelancer && ['IN_PROGRESS', 'REVISION_REQUESTED'].includes(m.status);
          const canReview = isClient && m.status === 'SUBMITTED';
          const busy = busyMilestone?.startsWith(m.id);
          const previousSubs = (m.submissions || []).filter((s) => s.id !== m.deliverable?.id);
          const activeRevision = m.revisions?.[0] || null;
          const latestExtensions = m.extensions || [];
          const canRefund =
            isClient &&
            ['IN_PROGRESS', 'REVISION_REQUESTED'].includes(m.status) &&
            info.afterGrace &&
            m.status !== 'SUBMITTED';
          const showExtension =
            ['LOCKED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(m.status);

          return (
            <GlassCard key={m.id} className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-sky-400">
                      Milestone #{m.index}
                    </span>
                    <StatusBadge status={m.status} />
                    {m.reviewWindowExpired && (
                      <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-300">
                        Review window expired
                      </span>
                    )}
                  </div>
                  <h2 className="mt-1.5 font-display text-lg font-bold text-white">{m.title}</h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-400">
                    {m.acceptanceCriteria}
                  </p>
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Deadline: <span className="text-slate-300">{formatDateTime(m.dueDate)}</span>
                    {' · '}Grace period {terms.gracePeriodHours ?? 48}h (grace ends{' '}
                    {formatDateTime(info.graceEnds)}
                    {')'}
                    {info.inGrace && (
                      <span className="ml-1 text-amber-300">· late submission window open</span>
                    )}
                    {info.afterGrace && m.status !== 'SUBMITTED' && (
                      <span className="ml-1 text-slate-400">· past deadline + grace</span>
                    )}
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
                    {baseUnitsToDisplay(m.amount, project.asset)}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Revisions: {m.revisionsUsed}/{terms.revisionAllowance ?? 0}
                  </p>
                </div>
              </div>

              {(m.deliverable || previousSubs.length > 0) && (
                <div className="space-y-2.5">
                  <SubmissionDetails deliverable={m.deliverable} onDownload={handleDownloadFile} />
                  {previousSubs.length > 0 && (
                    <details className="rounded-xl border border-slate-800/80 bg-obsidian-950/50 p-3">
                      <summary className="flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-slate-300">
                        <History className="h-3.5 w-3.5 text-sky-400" />
                        Submission history ({m.submissions?.length || previousSubs.length} total)
                      </summary>
                      <div className="mt-3 space-y-2.5">
                        {previousSubs.map((s) => (
                          <div key={s.id} className="space-y-2 border-t divider-soft pt-2.5">
                            <p className="text-[10px] text-slate-500">
                              Submitted {formatDateTime(s.submittedAt)} ·{' '}
                              {s.status || 'SUBMITTED'}
                            </p>
                            <SubmissionDetails deliverable={s} onDownload={handleDownloadFile} />
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}

              {m.revisions?.length > 0 && (
                <div className="space-y-1.5 rounded-xl border border-amber-500/20 bg-amber-500/[0.04] p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                    Revision history
                  </p>
                  {m.revisions.map((r) => (
                    <p key={r.id} className="text-[11px] text-slate-300">
                      {formatDateTime(r.createdAt)} — {r.requestedByUsername || 'Employer'}: “{r.reason}”
                      <span className="ml-1 text-slate-500">({r.status})</span>
                    </p>
                  ))}
                </div>
              )}

              {m.status === 'REVISION_REQUESTED' && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  Employer requested revisions
                  {activeRevision ? `: “${activeRevision.reason}”` : '.'} Resubmit updated
                  deliverables for review. The resubmission deadline is shown above.
                </div>
              )}

              {m.status === 'SUBMITTED' && m.reviewWindowExpired && (
                <div className="space-y-2 rounded-xl border border-rose-500/30 bg-rose-500/[0.08] p-3.5 text-xs text-rose-200">
                  <p className="flex items-center gap-2 font-semibold text-rose-100">
                    <Clock className="h-3.5 w-3.5" /> Employer review window expired
                  </p>
                  <p className="leading-relaxed">
                    The escrow stays locked: this on-time submission is protected from refund and
                    is not auto-paid. Both parties were notified. The freelancer can open a dispute
                    so the authorized resolver can settle it.
                  </p>
                  {isFreelancer && (
                    <div className="flex justify-end">
                      <Button
                        variant="danger"
                        size="sm"
                        loading={busyMilestone === `${m.id}-dispute`}
                        onClick={() =>
                          handleDispute(
                            m,
                            'Employer did not review an on-time submission within the agreed review window; requesting resolver mediation.'
                          )
                        }
                      >
                        <ShieldAlert className="h-3.5 w-3.5" /> Open dispute for review timeout
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {canSubmit && m.status === 'REVISION_REQUESTED' && m.reviewWindowExpiresAt && !m.reviewWindowExpired && (
                <p className="text-[11px] text-amber-300/90">
                  Resubmit before {formatDateTime(m.reviewWindowExpiresAt)} to keep escrow
                  protection.
                </p>
              )}

              {canSubmit && (
                <SubmissionForm
                  project={project}
                  milestone={m}
                  onSubmit={(deliverable) => handleSubmit(m, deliverable)}
                />
              )}

              {isFreelancer && m.status === 'SUBMITTED' && !m.reviewWindowExpired && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/20 bg-amber-500/[0.04] px-3.5 py-2.5 text-xs text-amber-200/80">
                  <span>
                    Awaiting employer review. Review window ends{' '}
                    {m.reviewWindowExpiresAt ? formatDateTime(m.reviewWindowExpiresAt) : '—'}. If
                    the employer stays silent, funds stay locked and you can open a dispute.
                  </span>
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={busy}
                    onClick={() => handleDispute(m)}
                  >
                    <ShieldAlert className="h-3 w-3" /> Dispute
                  </Button>
                </div>
              )}

              {canRefund && (
                <div className="space-y-3 rounded-2xl border border-rose-500/25 bg-rose-500/[0.04] p-4">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-300">
                    Refund eligible — deadline + grace expired with no submission
                  </p>
                  <div className="flex justify-end">
                    <Button
                      variant="danger"
                      size="sm"
                      loading={busyMilestone === `${m.id}-refund`}
                      disabled={busy}
                      onClick={() => handleRefund(m)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Claim refund on-chain
                    </Button>
                  </div>
                </div>
              )}

              {canReview && (
                <div className="space-y-3 border-t divider-soft pt-4">
                  {activeRevisionId === m.id && (
                    <div className="space-y-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.04] p-3">
                      <label className="field-label">
                        Revision explanation (required)
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Explain exactly what must change before you can approve…"
                        value={revisionNote}
                        onChange={(e) => setRevisionNote(e.target.value)}
                        className="field-textarea !mt-0 text-sm"
                      />
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setActiveRevisionId(null);
                            setRevisionNote('');
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={busyMilestone === `${m.id}-revision`}
                          disabled={revisionNote.trim().length < 5}
                          onClick={() => handleRevision(m)}
                        >
                          Send revision request
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      variant="danger"
                      size="sm"
                      disabled={busy}
                      onClick={() => handleDispute(m)}
                    >
                      <ShieldAlert className="h-3.5 w-3.5" /> Dispute
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={
                        m.revisionsUsed >= (terms.revisionAllowance ?? 0) ||
                        busy ||
                        activeRevisionId === m.id
                      }
                      onClick={() => setActiveRevisionId(m.id)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Request revision
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      loading={busyMilestone === `${m.id}-approve`}
                      disabled={busy}
                      onClick={() => handleApprove(m)}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; release on-chain
                    </Button>
                  </div>
                </div>
              )}

              {showExtension && (
                <DeadlineExtensionPanel project={project} milestone={m} />
              )}

              {latestExtensions.some((e) => e.status === 'EXECUTED') && (
                <p className="text-[10.5px] text-slate-500">
                  Deadline extension history is recorded above; on-chain deadline matches the
                  agreed new date.
                </p>
              )}
            </GlassCard>
          );
        })}
      </div>
    </div>
  );
}
