import React, { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  UploadCloud,
  ExternalLink,
  CheckCircle2,
  RotateCcw,
  ShieldAlert,
  Hash,
  ArrowLeft,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { baseUnitsToDisplay, formatDate } from '../utils/format';
import { Button, GlassCard, StatusBadge } from '../components/ui/Primitives';

export default function DeliveryReviewPage() {
  const { id } = useParams();
  const {
    projects,
    roleView,
    submitMilestone,
    requestMilestoneRevision,
    approveAndReleaseMilestone,
    openDispute,
    confirm,
  } = useApp();

  const project = projects.find((p) => p.id === id) || projects[0];
  const [summary, setSummary] = useState('');
  const [previewUrl, setPreviewUrl] = useState('https://preview.invoicepilot.demo/build-v1');
  const [revisionNote, setRevisionNote] = useState('');
  const [activeRevisionId, setActiveRevisionId] = useState(null);

  if (!project) return null;

  const reviewableMilestones = project.milestones.filter(
    (m) => !['LOCKED', 'DRAFT'].includes(m.status)
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <Link
          to={`/projects/${project.id}`}
          className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to {project.title}
        </Link>
        <h1 className="mt-1 text-2xl font-bold text-white">Delivery & Approval Workspace</h1>
        <p className="text-sm text-slate-400">
          Freelancers submit hashed evidence & live previews. Clients inspect deliverables before releasing Soroban escrow funds.
        </p>
      </div>

      <div className="space-y-4">
        {reviewableMilestones.map((m) => {
          const canSubmit =
            roleView === 'freelancer' &&
            ['IN_PROGRESS', 'REVISION_REQUESTED'].includes(m.status);
          const canReview = roleView === 'client' && m.status === 'SUBMITTED';

          return (
            <GlassCard key={m.id} className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-sky-400">MILESTONE #{m.index}</span>
                    <StatusBadge status={m.status} />
                  </div>
                  <h2 className="mt-1 text-lg font-semibold text-white">{m.title}</h2>
                  <p className="text-xs text-slate-400">{m.acceptanceCriteria}</p>
                </div>
                <div className="text-right">
                  <p className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
                    {baseUnitsToDisplay(m.amount, project.asset)}
                  </p>
                  <p className="text-xs text-slate-400">
                    Revisions: {m.revisionsUsed}/{project.agreementTerms.revisionAllowance}
                  </p>
                </div>
              </div>

              {m.deliverable && (
                <div className="rounded-xl border border-slate-800 bg-obsidian-950/75 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-white">Submitted Evidence</span>
                    <span className="text-slate-400">
                      Submitted {formatDate(m.deliverable.submittedAt)}
                    </span>
                  </div>
                  <p className="text-sm text-slate-300">{m.deliverable.summary}</p>
                  <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                    {m.deliverable.previewUrl && (
                      <a
                        href={m.deliverable.previewUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                      >
                        Open Live Preview <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    <span className="inline-flex items-center gap-1 font-mono text-slate-400">
                      <Hash className="h-3.5 w-3.5 text-emerald-400" />
                      {m.deliverable.evidenceHash.slice(0, 20)}...
                    </span>
                  </div>
                </div>
              )}

              {m.revisionFeedback && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <strong>Client Revision Note:</strong> {m.revisionFeedback}
                </div>
              )}

              {/* Freelancer submission form */}
              {canSubmit && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await submitMilestone(project.id, m.id, {
                      summary: summary || 'Completed milestone deliverables ready for verification.',
                      previewUrl,
                    });
                    setSummary('');
                  }}
                  className="space-y-3 rounded-xl border border-sky-500/25 bg-sky-500/5 p-4"
                >
                  <p className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                    Submit Delivery Evidence
                  </p>
                  <textarea
                    rows={2}
                    required
                    placeholder="Summarize what was built, test results, and preview notes..."
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-obsidian-950 p-3 text-sm text-white"
                  />
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="url"
                      required
                      value={previewUrl}
                      onChange={(e) => setPreviewUrl(e.target.value)}
                      placeholder="https://staging-preview.example.com"
                      className="flex-1 rounded-xl border border-slate-700 bg-obsidian-950 px-3 py-2 text-sm text-white"
                    />
                    <Button type="submit" variant="primary" size="sm">
                      <UploadCloud className="h-4 w-4" />
                      Hash & Submit Deliverable
                    </Button>
                  </div>
                </form>
              )}

              {/* Client review actions */}
              {canReview && (
                <div className="space-y-3 border-t border-slate-800 pt-3">
                  {activeRevisionId === m.id && (
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        placeholder="Describe required adjustments..."
                        value={revisionNote}
                        onChange={(e) => setRevisionNote(e.target.value)}
                        className="flex-1 rounded-xl border border-slate-700 bg-obsidian-950 px-3 py-2 text-sm text-white"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          requestMilestoneRevision(project.id, m.id, revisionNote || 'Please adjust per acceptance criteria.');
                          setActiveRevisionId(null);
                          setRevisionNote('');
                        }}
                      >
                        Send Revision
                      </Button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() =>
                        openDispute({
                          projectId: project.id,
                          milestoneId: m.id,
                          reason: 'Delivery disputed during client review.',
                        })
                      }
                    >
                      <ShieldAlert className="h-4 w-4" />
                      Dispute
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={m.revisionsUsed >= project.agreementTerms.revisionAllowance}
                      onClick={() => setActiveRevisionId(m.id)}
                    >
                      <RotateCcw className="h-4 w-4" />
                      Request Revision
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'Approve & Release Milestone Payment',
                          message: `Release ${baseUnitsToDisplay(m.amount, project.asset)} to ${project.freelancerName}?`,
                          confirmLabel: 'Approve & Release',
                        });
                        if (ok) approveAndReleaseMilestone(project.id, m.id);
                      }}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Approve & Release
                    </Button>
                  </div>
                </div>
              )}
            </GlassCard>
          );
        })}
      </div>
    </div>
  );
}
