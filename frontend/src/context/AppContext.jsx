import React, { createContext, useContext, useState, useMemo, useCallback, useEffect } from 'react';
import {
  api,
  apiErrorMessage,
  getToken,
  setToken,
} from '../services/api';
import {
  connectWallet as connectStellarWallet,
  signTransactionWithWallet,
  disconnectWallet as disconnectStellarWallet,
  ensureDevWalletFunded,
  ensureTestnetAccountFunded,
  isDevSigner,
} from '../services/wallet';
import { displayToBaseUnits } from '../utils/format';
import { canonicalSha256 } from '../utils/hash';

const AppContext = createContext(null);
const PROVIDER_KEY = 'invoicepilot_wallet_provider';

async function waitForConfirmedTx(initial) {
  let submitted = initial;
  if (submitted?.status === 'SUCCESS') return submitted;
  for (let i = 0; i < 8 && submitted.status === 'PENDING'; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const verified = await api.verifyTransaction(submitted.txHash);
      if (verified.verified) {
        return { ...submitted, status: 'SUCCESS', verification: verified };
      }
    } catch {
      // still pending on a later ledger
    }
  }
  if (submitted.status !== 'SUCCESS') {
    throw new Error(
      `Transaction ${submitted.txHash} is still pending on Stellar Testnet. Check the explorer and retry.`
    );
  }
  return submitted;
}

function emptyWallet() {
  return {
    connected: false,
    publicKey: null,
    network: 'TESTNET',
    provider: null,
    verified: false,
  };
}

function normalizeProject(p) {
  const escrow = p.escrow || null;
  const latestAgreement = p.latestAgreement || null;
  const escrowStatus =
    escrow?.status ||
    (p.status === 'AGREEMENT_FINALIZED'
      ? 'CREATED'
      : p.status === 'FUNDED'
      ? 'FUNDED'
      : p.status || 'PENDING_AGREEMENT');

  return {
    id: p.id,
    title: p.title,
    description: p.description,
    freelancerId: p.freelancer_id,
    freelancerWalletAddress: p.freelancer_wallet_address || null,
    clientId: p.client_id,
    clientName: p.client_name,
    clientWalletAddress: p.client_wallet_address,
    freelancerName: p.freelancer_name || p.freelancer_username || 'Freelancer',
    asset: p.asset_code,
    network: p.network,
    totalAmount: p.total_amount_units,
    status: p.status,
    jobOrigin: p.job_origin || 'FREELANCER_PROPOSED',
    freelancerAcceptedAt: p.freelancer_accepted_at || null,
    escrowStatus,
    escrow,
    agreementId: latestAgreement?.id || null,
    agreementVersion: latestAgreement?.version || 1,
    agreementStatus: latestAgreement?.status || 'PROPOSED',
    agreementHash: latestAgreement?.agreement_hash || '',
    agreementTerms: latestAgreement?.terms_json || {},
    latestAgreement,
    contractAddress: escrow?.contract_id || null,
    createdAt: p.created_at,
    deadline: p.deadline_at,
    handoverFreelancerConfirmed: p.handover_freelancer_confirmed,
    handoverClientConfirmed: p.handover_client_confirmed,
    revisions: p.revisions || [],
    deadlineExtensions: p.deadline_extensions || p.deadlineExtensions || [],
    milestones: (p.milestones || []).map((m) => ({
      id: m.id,
      index: m.milestone_index,
      title: m.title,
      acceptanceCriteria: m.acceptance_criteria,
      amount: m.amount_units,
      dueDate: m.due_at,
      status: m.status,
      revisionsUsed: m.revisions_used || 0,
      submittedAt: m.submitted_at,
      approvedAt: m.approved_at,
      releasedAt: m.released_at,
      reviewWindowExpiresAt: m.review_window_expires_at || null,
      reviewWindowExpired: Boolean(m.reviewWindowExpired),
      revisions: (m.revisions || []).map((r) => ({
        id: r.id,
        reason: r.reason,
        status: r.status,
        requestedBy: r.requested_by,
        requestedByUsername: r.requested_by_username,
        createdAt: r.created_at,
      })),
      extensions: (m.extensions || []).map(normalizeExtension),
      deliverable: m.deliverable
        ? {
            id: m.deliverable.id,
            summary: m.deliverable.summary,
            previewUrl: m.deliverable.preview_url,
            evidenceUrls: m.deliverable.evidence_urls || [],
            repoUrl: m.deliverable.repo_url || null,
            deployUrl: m.deliverable.deploy_url || null,
            completionNotes: m.deliverable.completion_notes || null,
            handoverNotes: m.deliverable.handover_notes,
            evidenceHash: m.deliverable.evidence_hash,
            status: m.deliverable.status || 'SUBMITTED',
            submittedAt: m.deliverable.submitted_at,
            files: m.deliverable.files || [],
            submissionId: m.deliverable.id,
          }
        : null,
      submissions: (m.submissions || []).map((d) => ({
        id: d.id,
        summary: d.summary,
        previewUrl: d.preview_url,
        evidenceUrls: d.evidence_urls || [],
        repoUrl: d.repo_url || null,
        deployUrl: d.deploy_url || null,
        completionNotes: d.completion_notes || null,
        evidenceHash: d.evidence_hash,
        status: d.status || 'SUBMITTED',
        submittedAt: d.submitted_at,
        files: d.files || [],
      })),
    })),
  };
}

function normalizeExtension(e) {
  return {
    id: e.id,
    projectId: e.project_id,
    milestoneId: e.milestone_id,
    milestoneIndex: e.milestone_index,
    oldDeadlineAt: e.old_deadline_at,
    newDeadlineAt: e.new_deadline_at,
    reason: e.reason,
    status: e.status,
    requestedBy: e.requested_by,
    requestedByUsername: e.requested_by_username,
    requestedByWallet: e.requested_by_wallet,
    clientAcceptedAt: e.client_accepted_at,
    freelancerAcceptedAt: e.freelancer_accepted_at,
    signedByWallets: Array.isArray(e.signed_by_wallets) ? e.signed_by_wallets : [],
    onchainTxHash: e.onchain_tx_hash,
    createdAt: e.created_at,
    updatedAt: e.updated_at,
  };
}

function normalizeDispute(d) {
  const messages = Array.isArray(d.messages_json) ? d.messages_json : [];
  return {
    id: d.id,
    projectId: d.project_id,
    projectTitle: d.project_title || 'Project',
    milestoneId: d.milestone_id,
    milestoneTitle: d.milestone_title || 'Milestone',
    asset: d.asset_code || 'USDC',
    disputedAmount: d.disputed_amount_units,
    openedBy: d.opened_by,
    status: d.status,
    reason: d.reason,
    openedAt: d.created_at,
    negotiationDeadline: d.negotiation_deadline_at,
    resolution: d.resolution_type
      ? {
          freelancerPct: d.freelancer_pct,
          clientPct: d.client_pct,
          txHash: d.resolution_tx_hash,
        }
      : null,
    messages,
  };
}

export function AppProvider({ children }) {
  const [authLoading, setAuthLoading] = useState(true);
  const [dataLoading, setDataLoading] = useState(false);
  const [user, setUser] = useState(null);
  const [wallet, setWallet] = useState(emptyWallet());
  const [projects, setProjects] = useState([]);
  const [availableJobs, setAvailableJobs] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [disputes, setDisputes] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [notificationsUnread, setNotificationsUnread] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);

  const notify = useCallback((message, type = 'info', title = null) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type, title }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const confirm = useCallback((options) => {
    return new Promise((resolve) => {
      setConfirmState({
        ...options,
        onConfirm: () => {
          setConfirmState(null);
          resolve(true);
        },
        onCancel: () => {
          setConfirmState(null);
          resolve(false);
        },
      });
    });
  }, []);

  const clearLocalSession = useCallback(async () => {
    setToken(null);
    await disconnectStellarWallet();
    setUser(null);
    setWallet(emptyWallet());
    setProjects([]);
    setAvailableJobs([]);
    setInvoices([]);
    setDisputes([]);
    setAnalytics(null);
    setDashboard(null);
    setConversations([]);
    setNotifications([]);
    setNotificationsUnread(0);
    localStorage.removeItem(PROVIDER_KEY);
  }, []);

  const refreshDashboard = useCallback(async () => {
    try {
      const res = await api.dashboardOverview();
      setDashboard(res);
    } catch {
      // dashboard refresh is non-fatal
    }
  }, []);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await api.listNotifications();
      setNotifications(res.notifications || []);
      setNotificationsUnread(res.unreadCount || 0);
    } catch {
      // non-fatal
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    try {
      const res = await api.listConversations();
      setConversations(res.conversations || []);
    } catch {
      // non-fatal
    }
  }, []);

  const loadData = useCallback(async () => {
    setDataLoading(true);
    try {
      const [projRes, invRes, dispRes, analyticsRes, dashRes, notifRes, convRes, jobsRes] =
        await Promise.all([
          api.listProjects({ limit: 50 }),
          api.listInvoices('ALL'),
          api.listDisputes(),
          api.analyticsOverview(),
          api.dashboardOverview().catch(() => null),
          api.listNotifications().catch(() => ({ notifications: [], unreadCount: 0 })),
          api.listConversations().catch(() => ({ conversations: [] })),
          api.listAvailableJobs().catch(() => ({ jobs: [] })),
        ]);
      setProjects((projRes.projects || []).map(normalizeProject));
      setInvoices(invRes.invoices || []);
      setDisputes((dispRes.disputes || []).map(normalizeDispute));
      setAnalytics(analyticsRes);
      setDashboard(dashRes);
      setNotifications(notifRes.notifications || []);
      setNotificationsUnread(notifRes.unreadCount || 0);
      setConversations(convRes.conversations || []);
      setAvailableJobs((jobsRes.jobs || []).map(normalizeProject));
    } catch (err) {
      if (err?.response?.status !== 401) {
        notify(apiErrorMessage(err, 'Failed to load workspace data'), 'error');
      }
    } finally {
      setDataLoading(false);
    }
  }, [notify]);

  const refreshProjects = useCallback(async () => {
    try {
      const res = await api.listProjects({ limit: 50 });
      setProjects((res.projects || []).map(normalizeProject));
    } catch (err) {
      if (err?.response?.status !== 401) notify(apiErrorMessage(err), 'error');
    }
  }, [notify]);

  const refreshInvoices = useCallback(async (status = 'ALL') => {
    try {
      const res = await api.listInvoices(status);
      setInvoices(res.invoices || []);
    } catch (err) {
      if (err?.response?.status !== 401) notify(apiErrorMessage(err), 'error');
    }
  }, [notify]);

  const refreshDisputes = useCallback(async () => {
    try {
      const res = await api.listDisputes();
      setDisputes((res.disputes || []).map(normalizeDispute));
    } catch (err) {
      if (err?.response?.status !== 401) notify(apiErrorMessage(err), 'error');
    }
  }, [notify]);

  const refreshAnalytics = useCallback(async () => {
    try {
      const res = await api.analyticsOverview();
      setAnalytics(res);
    } catch {
      // analytics refresh is non-fatal
    }
  }, []);

  const applyUser = useCallback((userData, providerLabel) => {
    setUser(userData);
    setWallet({
      connected: true,
      publicKey: userData.wallet_address,
      network: 'TESTNET',
      provider: providerLabel || localStorage.getItem(PROVIDER_KEY) || 'Verified Stellar Wallet',
      verified: true,
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function boot() {
      const token = getToken();
      if (!token) {
        setAuthLoading(false);
        return;
      }
      if (
        localStorage.getItem(PROVIDER_KEY) === 'Dev Ephemeral Wallet' &&
        !isDevSigner()
      ) {
        // Ephemeral dev keypairs intentionally live in memory only; after a
        // reload the session token cannot sign transactions, so require reconnect.
        await clearLocalSession();
        setAuthLoading(false);
        return;
      }
      try {
        const me = await api.me();
        if (cancelled) return;
        applyUser(me.user);
        await loadData();
      } catch {
        await clearLocalSession();
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    }
    boot();
    return () => {
      cancelled = true;
    };
  }, [applyUser, clearLocalSession, loadData]);

  useEffect(() => {
    const onExpired = () => {
      clearLocalSession();
      notify('Wallet session expired. Reconnect your Stellar wallet.', 'warning');
    };
    window.addEventListener('invoicepilot:session-expired', onExpired);
    return () => window.removeEventListener('invoicepilot:session-expired', onExpired);
  }, [clearLocalSession, notify]);

  const connectAndAuthenticate = useCallback(
    async (providerId) => {
      let connected;
      try {
        connected = await connectStellarWallet(providerId);
      } catch (err) {
        throw new Error(err.message || 'Wallet connection failed');
      }
      try {
        const challengeRes = await api.requestChallenge(connected.address);
        const signedChallenge = await signTransactionWithWallet(
          challengeRes.challenge,
          connected.address
        );
        const verified = await api.verifyChallenge({
          walletAddress: connected.address,
          signedChallenge,
          networkPassphrase: challengeRes.networkPassphrase,
        });
        setToken(verified.token);
        localStorage.setItem(PROVIDER_KEY, connected.provider);
        applyUser(verified.user, connected.provider);
        await loadData();
        notify(
          verified.isNewUser
            ? 'Wallet verified. Your InvoicePilot account is ready.'
            : 'Wallet verified. Welcome back.',
          'success'
        );
        return verified;
      } catch (err) {
        await disconnectStellarWallet();
        setWallet(emptyWallet());
        throw new Error(apiErrorMessage(err, 'Signature verification failed'));
      }
    },
    [applyUser, loadData, notify]
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // best-effort server session revocation
    }
    await clearLocalSession();
    notify('Wallet disconnected and session revoked.', 'info');
  }, [clearLocalSession, notify]);

  const updateProfile = useCallback(
    async (payload) => {
      try {
        const res = await api.updateProfile(payload);
        setUser(res.user);
        notify('Profile updated.', 'success');
        await refreshProjects();
        return res.user;
      } catch (err) {
        notify(apiErrorMessage(err, 'Profile update failed'), 'error');
        throw err;
      }
    },
    [notify, refreshProjects]
  );

  const createProject = useCallback(
    async (payload) => {
      try {
        const res = await api.createProject(payload);
        const normalized = normalizeProject(res.project);
        await loadData();
        notify('Project created with mutual agreement v1.', 'success');
        return normalized;
      } catch (err) {
        notify(apiErrorMessage(err, 'Failed to create project'), 'error');
        throw err;
      }
    },
    [notify, loadData]
  );

  const createJob = useCallback(
    async (payload) => {
      try {
        const res = await api.createJob(payload);
        const normalized = normalizeProject(res.job || res.project);
        await loadData();
        notify('Job created. Fund escrow on-chain so the freelancer can accept it.', 'success');
        return normalized;
      } catch (err) {
        notify(apiErrorMessage(err, 'Failed to create job'), 'error');
        throw err;
      }
    },
    [notify, loadData]
  );

  const acceptJob = useCallback(
    async (jobId) => {
      try {
        const res = await api.acceptJob(jobId);
        await loadData();
        notify('Funded job accepted. You can begin work and submit deliverables.', 'success');
        return normalizeProject(res.job || res.project);
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not accept job');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, loadData]
  );

  const cancelJob = useCallback(
    async (jobId) => {
      const ok = await confirm({
        title: 'Cancel this job?',
        message: 'This will mark the job as cancelled. No funds can be cancelled if escrow is already funded on-chain — this action is only available before escrow funding.',
        confirmLabel: 'Cancel job',
        cancelLabel: 'Keep job',
        danger: true,
      });
      if (!ok) return null;
      try {
        const res = await api.cancelJob(jobId);
        await loadData();
        notify('Job cancelled.', 'info');
        return res.job;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not cancel job');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, loadData, confirm]
  );

  const requestProjectDeletion = useCallback(
    async (projectId) => {
      const ok = await confirm({
        title: 'Request project deletion?',
        message:
          'Deletion requires agreement from both you and your project partner. If escrow is funded, deletion is not permitted because funds are locked on-chain. No financial records will be destroyed.',
        confirmLabel: 'Request deletion',
        cancelLabel: 'Keep project',
        danger: true,
      });
      if (!ok) return null;
      try {
        const res = await api.requestProjectDeletion(projectId);
        await loadData();
        notify('Deletion request sent. Waiting for your partner to agree.', 'info');
        return res.deletionRequest;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not request deletion');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, loadData, confirm]
  );

  const agreeProjectDeletion = useCallback(
    async (projectId) => {
      const ok = await confirm({
        title: 'Agree to project deletion?',
        message:
          'Agreeing to deletion will archive this project. Both parties must agree before the project is removed. All financial transaction history is preserved.',
        confirmLabel: 'Agree to delete',
        cancelLabel: 'Keep project',
        danger: true,
      });
      if (!ok) return null;
      try {
        const res = await api.agreeProjectDeletion(projectId);
        await loadData();
        if (res.bothAgreed) {
          notify('Project archived. Both parties agreed to deletion.', 'info');
        } else {
          notify('Your agreement recorded. Waiting for the other party.', 'info');
        }
        return res.deletionRequest;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not agree to deletion');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, loadData, confirm]
  );

  const rejectProjectDeletion = useCallback(
    async (projectId, reason = '') => {
      const ok = await confirm({
        title: 'Reject deletion request?',
        message:
          'Rejecting will cancel the deletion request. The project will remain active.',
        confirmLabel: 'Reject',
        cancelLabel: 'Go back',
        danger: false,
      });
      if (!ok) return null;
      try {
        const res = await api.rejectProjectDeletion(projectId, { rejectionReason: reason });
        await loadData();
        notify('Deletion request rejected.', 'info');
        return res;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not reject deletion');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, loadData, confirm]
  );

  const fetchProjectDeletionRequest = useCallback(
    async (projectId) => {
      try {
        const res = await api.getProjectDeletionRequest(projectId);
        return res.deletionRequest;
      } catch {
        return null;
      }
    },
    []
  );

  const uploadMilestoneFile = useCallback(async (milestoneId, file) => {
    const dataBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Could not read selected file'));
      reader.readAsDataURL(file);
    });
    const res = await api.uploadSubmissionFile(milestoneId, {
      filename: file.name,
      mimeType: file.type || '',
      dataBase64,
    });
    return res.file;
  }, []);

  const deleteMilestoneFile = useCallback(async (milestoneId, fileId) => {
    await api.deleteSubmissionFile(milestoneId, fileId);
  }, []);

  const acceptAgreement = useCallback(
    async (projectId) => {
      const project = projects.find((p) => p.id === projectId);
      const agreementId = project?.agreementId || project?.latestAgreement?.id;
      if (!agreementId) {
        notify('No agreement found for this project.', 'error');
        return;
      }
      try {
        const res = await api.acceptAgreement(agreementId);
        await refreshProjects();
        if (res.agreement?.status === 'FINALIZED') {
          notify('Agreement finalized by both parties. SHA-256 hash locked.', 'success');
        } else {
          notify('Agreement acceptance recorded. Waiting for the other party.', 'info');
        }
        await refreshAnalytics();
      } catch (err) {
        notify(apiErrorMessage(err, 'Agreement acceptance failed'), 'error');
        throw err;
      }
    },
    [projects, notify, refreshProjects, refreshAnalytics]
  );

  const requestAgreementRevision = useCallback(
    async (projectId, note) => {
      const project = projects.find((p) => p.id === projectId);
      const agreementId = project?.agreementId || project?.latestAgreement?.id;
      if (!agreementId) return;
      try {
        await api.requestAgreementRevision(agreementId, note || 'Revision requested.');
        await refreshProjects();
        notify('Revision requested for the agreement.', 'info');
      } catch (err) {
        notify(apiErrorMessage(err, 'Revision request failed'), 'error');
        throw err;
      }
    },
    [projects, notify, refreshProjects]
  );

  const requireActiveWallet = useCallback(async () => {
    if (!user?.wallet_address) throw new Error('Connect your Stellar wallet first');
    const active = isDevSigner()
      ? await ensureDevWalletFunded()
      : await ensureTestnetAccountFunded(user.wallet_address);
    if (!active) {
      throw new Error(
        `Your Stellar Testnet account is not active yet. Fund it with Friendbot (https://friendbot.stellar.org/?addr=${user.wallet_address}) and retry.`
      );
    }
  }, [user]);

  const fundEscrow = useCallback(
    async (projectId) => {
      const project = projects.find((p) => p.id === projectId);
      if (!project) throw new Error('Project not found');
      let escrow = project.escrow;
      try {
        if (!escrow) {
          const created = await api.createEscrow(projectId);
          escrow = created.escrow;
          await refreshProjects();
        }
        if (escrow.status !== 'CREATED') {
          throw new Error(`Escrow is already in state ${escrow.status}`);
        }
        await requireActiveWallet();

        // Step 1: create_escrow on Soroban (client signs)
        const preparedCreate = await api.prepareCreateEscrow(escrow.id);
        if (!preparedCreate.alreadyCreated) {
          const signedCreate = await signTransactionWithWallet(
            preparedCreate.xdr,
            user.wallet_address
          );
          const submittedCreate = await waitForConfirmedTx(
            await api.submitSignedTransaction(signedCreate)
          );
          if (submittedCreate.status !== 'SUCCESS') {
            throw new Error(
              'Escrow creation transaction is not yet confirmed on Stellar Testnet. Wait a few seconds and try funding again.'
            );
          }
        }

        // Step 2: fund_escrow transfers the asset into contract custody
        const preparedFund = await api.prepareFundEscrow(escrow.id);
        const signedFund = await signTransactionWithWallet(preparedFund.xdr, user.wallet_address);
        const submittedFund = await waitForConfirmedTx(
          await api.submitSignedTransaction(signedFund)
        );
        if (submittedFund.status !== 'SUCCESS') {
          throw new Error(
            `Funding transaction ${submittedFund.txHash} is pending. Wait for ledger confirmation and retry.`
          );
        }

        // Step 3: backend verifies the tx on-chain before recording FUNDED
        const confirmed = await api.confirmFundEscrow(
          escrow.id,
          {
            txHash: submittedFund.txHash,
            clientPublicKey: user.wallet_address,
            onchainEscrowId: Number(preparedFund.onchainEscrowId),
            contractId: preparedFund.contractId,
          },
          `fund-${escrow.id}-${submittedFund.txHash}`
        );
        await loadData();
        notify('Escrow funded on-chain and verified on Stellar Testnet.', 'success');
        return confirmed.escrow;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Escrow funding failed');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [projects, user, refreshProjects, loadData, notify, requireActiveWallet]
  );

  const submitMilestone = useCallback(
    async (projectId, milestoneId, deliverable) => {
      try {
        const project = projects.find((p) => p.id === projectId);
        const files = deliverable.files || [];
        const payload = {
          summary: deliverable.summary,
          previewUrl: deliverable.previewUrl || undefined,
          evidenceUrls: deliverable.evidenceUrls || [],
          repoUrl: deliverable.repoUrl || undefined,
          deployUrl: deliverable.deployUrl || undefined,
          completionNotes: deliverable.completionNotes || undefined,
          handoverNotes: deliverable.handoverNotes || undefined,
          fileIds: files.map((f) => f.id),
        };
        let txHash;
        if (project?.escrow?.contract_id || import.meta.env.VITE_ESCROW_CONTRACT_ID) {
          await requireActiveWallet();
          const evidenceHash = await canonicalSha256({
            milestoneId,
            summary: payload.summary,
            previewUrl: payload.previewUrl || null,
            evidenceUrls: payload.evidenceUrls,
            repoUrl: payload.repoUrl || null,
            deployUrl: payload.deployUrl || null,
            files: files.map((f) => ({ name: f.originalName, sha256: f.sha256 })),
          });
          const prepared = await api.prepareSubmitMilestone(milestoneId, evidenceHash);
          const signed = await signTransactionWithWallet(prepared.xdr, user.wallet_address);
          const submitted = await waitForConfirmedTx(await api.submitSignedTransaction(signed));
          txHash = submitted.txHash;
        }
        const res = await api.submitMilestone(milestoneId, {
          ...payload,
          ...(txHash ? { txHash } : {}),
        });
        await Promise.all([loadData(), refreshDashboard()]);
        notify('Deliverable submission verified on-chain and sent for employer review.', 'success');
        return res.deliverable;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Deliverable submission failed');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [projects, user, notify, loadData, refreshDashboard, requireActiveWallet]
  );

  const requestMilestoneRevision = useCallback(
    async (projectId, milestoneId, reason) => {
      try {
        const project = projects.find((p) => p.id === projectId);
        let txHash;
        if (project?.escrow?.contract_id || import.meta.env.VITE_ESCROW_CONTRACT_ID) {
          await requireActiveWallet();
          const prepared = await api.prepareMilestoneRevision(milestoneId);
          const signed = await signTransactionWithWallet(prepared.xdr, user.wallet_address);
          const submitted = await waitForConfirmedTx(await api.submitSignedTransaction(signed));
          txHash = submitted.txHash;
        }
        await api.requestMilestoneRevision(milestoneId, reason, txHash);
        await refreshProjects();
        notify('Revision requested for milestone.', 'warning');
      } catch (err) {
        const msg = apiErrorMessage(err, 'Revision request failed');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [projects, user, notify, refreshProjects, requireActiveWallet]
  );

  const approveAndReleaseMilestone = useCallback(
    async (projectId, milestoneId) => {
      try {
        await requireActiveWallet();
        const prepared = await api.prepareApproveMilestone(milestoneId);
        const signed = await signTransactionWithWallet(prepared.xdr, user.wallet_address);
        const submitted = await waitForConfirmedTx(await api.submitSignedTransaction(signed));
        const res = await api.approveMilestone(
          milestoneId,
          { txHash: submitted.txHash },
          `release-${milestoneId}-${submitted.txHash}`
        );
        await loadData();
        notify('Milestone released on-chain and verified on Stellar Testnet.', 'success');
        return res.milestone;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Milestone release failed');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [user, loadData, notify, requireActiveWallet]
  );

  const openDispute = useCallback(
    async ({ projectId, milestoneId, reason }) => {
      try {
        const project = projects.find((p) => p.id === projectId);
        let txHash;
        if (project?.escrow?.contract_id || import.meta.env.VITE_ESCROW_CONTRACT_ID) {
          await requireActiveWallet();
          const prepared = await api.prepareOpenDispute({ projectId, milestoneId });
          const signed = await signTransactionWithWallet(prepared.xdr, user.wallet_address);
          const submitted = await waitForConfirmedTx(await api.submitSignedTransaction(signed));
          txHash = submitted.txHash;
        }
        const res = await api.openDispute({
          projectId,
          milestoneId,
          reason,
          ...(txHash ? { txHash } : {}),
        });
        await Promise.all([refreshDisputes(), refreshProjects(), refreshAnalytics()]);
        notify('Dispute opened. Disputed milestone funds are frozen.', 'warning');
        return normalizeDispute(res.dispute);
      } catch (err) {
        const msg = apiErrorMessage(err, 'Failed to open dispute');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [projects, user, notify, refreshDisputes, refreshProjects, refreshAnalytics, requireActiveWallet]
  );

  const addDisputeMessage = useCallback(
    async (disputeId, body) => {
      try {
        await api.addDisputeMessage(disputeId, body);
        await refreshDisputes();
      } catch (err) {
        notify(apiErrorMessage(err, 'Could not send message'), 'error');
        throw err;
      }
    },
    [notify, refreshDisputes]
  );

  const resolveDispute = useCallback(
    async (disputeId, payload) => {
      try {
        const freelancerPct = Number(payload.freelancerPct);
        let txHash = payload.txHash;
        if (!txHash) {
          await requireActiveWallet();
          const prepared = await api.prepareResolveDispute(disputeId, { freelancerPct });
          const signed = await signTransactionWithWallet(prepared.xdr, user.wallet_address);
          const submitted = await waitForConfirmedTx(await api.submitSignedTransaction(signed));
          txHash = submitted.txHash;
        }
        await api.resolveDispute(
          disputeId,
          { freelancerPct, txHash },
          `resolve-${disputeId}-${txHash}`
        );
        await loadData();
        notify('Dispute resolution recorded after on-chain verification.', 'success');
      } catch (err) {
        const msg = apiErrorMessage(err, 'Dispute resolution failed');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [user, loadData, notify, requireActiveWallet]
  );

  const claimRefund = useCallback(
    async (projectId, milestoneId) => {
      try {
        const project = projects.find((p) => p.id === projectId);
        if (!project?.escrow) throw new Error('Escrow not found for this project');
        await requireActiveWallet();
        const prepared = await api.prepareMilestoneRefund(milestoneId);
        const signed = await signTransactionWithWallet(prepared.xdr, user.wallet_address);
        const submitted = await waitForConfirmedTx(await api.submitSignedTransaction(signed));
        const res = await api.refundEscrow(
          project.escrow.id,
          { txHash: submitted.txHash, milestoneId },
          `refund-${milestoneId}-${submitted.txHash}`
        );
        await loadData();
        notify('Milestone refunded on-chain and verified on Stellar Testnet.', 'success');
        return res.escrow;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Milestone refund failed');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [projects, user, loadData, notify, requireActiveWallet]
  );

  const confirmHandover = useCallback(
    async (projectId) => {
      try {
        await api.confirmHandover(projectId);
        await refreshProjects();
        notify('Handover confirmation recorded.', 'success');
      } catch (err) {
        const msg = apiErrorMessage(err, 'Handover confirmation failed');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, refreshProjects]
  );

  // ---------------- General messaging & notifications ----------------
  const openConversationForProject = useCallback(
    async (projectId) => {
      try {
        const res = await api.ensureConversation(projectId);
        await refreshConversations();
        return res.conversation;
      } catch (err) {
        notify(apiErrorMessage(err, 'Could not open conversation'), 'error');
        throw err;
      }
    },
    [notify, refreshConversations]
  );

  const sendConversationMessage = useCallback(
    async (conversationId, body) => {
      try {
        const res = await api.sendConversationMessage(conversationId, body);
        await refreshConversations();
        await refreshNotifications();
        return res.message;
      } catch (err) {
        notify(apiErrorMessage(err, 'Could not send message'), 'error');
        throw err;
      }
    },
    [notify, refreshConversations, refreshNotifications]
  );

  const markNotificationRead = useCallback(
    async (notificationId) => {
      try {
        await api.markNotificationRead(notificationId);
        await refreshNotifications();
        await refreshDashboard();
      } catch (err) {
        notify(apiErrorMessage(err, 'Could not mark notification read'), 'error');
      }
    },
    [notify, refreshNotifications, refreshDashboard]
  );

  const markAllNotificationsRead = useCallback(async () => {
    try {
      await api.markAllNotificationsRead();
      await refreshNotifications();
      await refreshDashboard();
    } catch (err) {
      notify(apiErrorMessage(err, 'Could not mark notifications read'), 'error');
    }
  }, [notify, refreshNotifications, refreshDashboard]);

  // ---------------- Mutual deadline extensions ----------------
  const proposeExtension = useCallback(
    async (milestoneId, payload) => {
      try {
        const res = await api.proposeExtension(milestoneId, payload);
        await loadData();
        notify('Deadline extension proposed. Waiting for the other party to agree.', 'info');
        return normalizeExtension(res.extension);
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not propose deadline extension');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, loadData]
  );

  const respondExtension = useCallback(
    async (extensionId, accept) => {
      try {
        const res = await api.respondExtension(extensionId, accept);
        await loadData();
        notify(
          accept
            ? 'Extension acceptance recorded. Both parties must sign the on-chain transaction.'
            : 'Deadline extension rejected.',
          accept ? 'success' : 'info'
        );
        return normalizeExtension(res.extension);
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not respond to extension');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, loadData]
  );

  const cancelExtension = useCallback(
    async (extensionId) => {
      try {
        await api.cancelExtension(extensionId);
        await loadData();
        notify('Deadline extension request cancelled.', 'info');
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not cancel extension');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, loadData]
  );

  const signExtension = useCallback(
    async (extensionId) => {
      try {
        await requireActiveWallet();
        const prepared = await api.prepareExtension(extensionId);
        if (!prepared?.xdr) throw new Error('Backend did not return a transaction to sign');
        const signedXdr = await signTransactionWithWallet(
          prepared.xdr,
          user.wallet_address,
          { validUntilLedgerSeq: prepared.validUntilLedgerSeq }
        );
        const res = await api.signExtension(extensionId, signedXdr);

        if (res.pending && res.txHash) {
          // Wait briefly for ledger confirmation and finalize the DB state.
          let confirmed = null;
          for (let i = 0; i < 6; i++) {
            await new Promise((r) => setTimeout(r, 2000));
            try {
              confirmed = await api.confirmExtension(extensionId, res.txHash);
              break;
            } catch {
              // still pending on a later ledger
            }
          }
          await loadData();
          if (confirmed?.executed) {
            notify('Deadline extension verified on-chain and applied.', 'success');
            return { ...confirmed, executed: true };
          }
          notify(
            `Extension transaction ${res.txHash} is still pending on Stellar Testnet. Confirm it shortly.`,
            'warning'
          );
          return { ...res, executed: false };
        }

        await loadData();
        if (res.executed) {
          notify('Deadline extension signed by both parties and verified on-chain.', 'success');
        } else {
          notify(
            `Your signature was recorded. Waiting for ${res.needsSignatureFrom || 'the other party'} to sign.`,
            'info'
          );
        }
        return res;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not sign deadline extension');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [user, loadData, notify, requireActiveWallet]
  );

  // ---------------- Invoice centre ----------------
  const upsertInvoice = useCallback((invoice) => {
    setInvoices((prev) => {
      const idx = prev.findIndex((i) => i.id === invoice.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...prev[idx], ...invoice };
        return next;
      }
      return [invoice, ...prev];
    });
  }, []);

  const createInvoice = useCallback(
    async (payload) => {
      try {
        const res = await api.createInvoice(payload);
        upsertInvoice(res.invoice);
        await refreshAnalytics();
        notify(`Invoice ${res.invoice.invoiceNumber} saved as draft.`, 'success');
        return res.invoice;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not create invoice');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, refreshAnalytics, upsertInvoice]
  );

  const updateInvoice = useCallback(
    async (id, payload) => {
      try {
        const res = await api.updateInvoice(id, payload);
        upsertInvoice(res.invoice);
        await refreshAnalytics();
        notify('Draft invoice updated.', 'success');
        return res.invoice;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not update invoice');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, refreshAnalytics, upsertInvoice]
  );

  const sendInvoice = useCallback(
    async (id) => {
      try {
        const res = await api.sendInvoice(id);
        upsertInvoice(res.invoice);
        await refreshAnalytics();
        notify('Invoice issued and share link generated.', 'success');
        return res;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not send invoice');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, refreshAnalytics, upsertInvoice]
  );

  const cancelInvoice = useCallback(
    async (id) => {
      try {
        const res = await api.cancelInvoice(id);
        upsertInvoice(res.invoice);
        await refreshAnalytics();
        notify('Invoice cancelled.', 'info');
        return res.invoice;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Could not cancel invoice');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, refreshAnalytics, upsertInvoice]
  );

  const recordInvoicePayment = useCallback(
    async (id, payload) => {
      try {
        const res = await api.recordInvoicePayment(id, payload);
        upsertInvoice(res.invoice);
        await refreshAnalytics();
        notify('On-chain payment verified and recorded.', 'success');
        return res.invoice;
      } catch (err) {
        const msg = apiErrorMessage(err, 'Payment verification failed');
        notify(msg, 'error');
        throw new Error(msg);
      }
    },
    [notify, refreshAnalytics, upsertInvoice]
  );

  const fetchInvoiceDetail = useCallback(async (id) => {
    const res = await api.getInvoice(id);
    upsertInvoice(res.invoice);
    return res.invoice;
  }, [upsertInvoice]);

  const intelligence = useMemo(() => {
    const m = analytics?.metrics || {};
    return {
      metrics: m,
      securedUsdc: BigInt(m.securedUsdcUnits || '0'),
      securedXlm: BigInt(m.securedXlmUnits || '0'),
      releasedUsdc: BigInt(m.releasedUsdcUnits || '0'),
      releasedXlm: BigInt(m.releasedXlmUnits || '0'),
      expectedUsdc: BigInt(m.expectedUsdcUnits || '0'),
      expectedXlm: BigInt(m.expectedXlmUnits || '0'),
      awaitingApprovalUsdc: BigInt(m.awaitingApprovalUsdcUnits || '0'),
      nextExpectedUsdc: BigInt(m.nextExpectedUsdcUnits || '0'),
      outstandingUsdc: BigInt(m.outstandingUsdcUnits || '0'),
      outstandingXlm: BigInt(m.outstandingXlmUnits || '0'),
      overdueUsdc: BigInt(m.overdueUsdcUnits || '0'),
      overdueCount: m.overdueCount || 0,
      invoicesIssuedCount: m.invoicesIssuedCount || 0,
      invoicesPaidCount: m.invoicesPaidCount || 0,
      invoicesDraftCount: m.invoicesDraftCount || 0,
      activeProjectsCount: m.activeProjectsCount || 0,
      insights: analytics?.insights || [],
      revenueSeries: analytics?.revenueSeries || [],
      revenueHistory: analytics?.revenueHistory || [],
      upcomingMilestones: analytics?.upcomingMilestones || [],
      recentTransactions: analytics?.recentTransactions || [],
      activeProjects: analytics?.activeProjects || [],
    };
  }, [analytics]);

  const value = {
    authLoading,
    dataLoading,
    isAuthenticated: Boolean(user && getToken()),
    user,
    wallet,
    connectAndAuthenticate,
    logout,
    updateProfile,
    loadData,
    refreshProjects,
    refreshInvoices,
    refreshDisputes,
    refreshAnalytics,
    fetchInvoiceDetail,
    projects,
    availableJobs,
    invoices,
    disputes,
    analytics,
    intelligence,
    dashboard,
    conversations,
    notifications,
    notificationsUnread,
    refreshDashboard,
    refreshNotifications,
    refreshConversations,
    openConversationForProject,
    sendConversationMessage,
    markNotificationRead,
    markAllNotificationsRead,
    proposeExtension,
    respondExtension,
    cancelExtension,
    signExtension,
    createJob,
    acceptJob,
    cancelJob,
    requestProjectDeletion,
    agreeProjectDeletion,
    rejectProjectDeletion,
    fetchProjectDeletionRequest,
    uploadMilestoneFile,
    deleteMilestoneFile,
    createProject,
    acceptAgreement,
    requestAgreementRevision,
    fundEscrow,
    submitMilestone,
    requestMilestoneRevision,
    approveAndReleaseMilestone,
    openDispute,
    addDisputeMessage,
    resolveDispute,
    claimRefund,
    confirmHandover,
    createInvoice,
    updateInvoice,
    sendInvoice,
    cancelInvoice,
    recordInvoicePayment,
    notify,
    toasts,
    dismissToast,
    confirmState,
    confirm,
    displayToBaseUnits,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
