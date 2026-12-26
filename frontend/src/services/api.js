import axios from 'axios';

// The API base must include the /api path prefix. A build without it would
// send every request to /health, /auth/challenge, etc. on the backend root,
// which returns 404. Normalize the trailing slash and make sure the prefix
// exists so a misconfigured VITE_API_URL cannot silently break all calls.
function resolveApiBase(raw) {
  const value = (raw || 'http://localhost:4000/api').trim().replace(/\/+$/, '');
  const base = value.endsWith('/api') ? value : `${value}/api`;
  if (import.meta.env.DEV && raw && !value.endsWith('/api')) {
    console.warn(
      `[api] VITE_API_URL was missing the /api path; using ${base}. Set VITE_API_URL to https://<backend-host>/api.`
    );
  }
  return base;
}

const API_BASE = resolveApiBase(import.meta.env.VITE_API_URL);
const TOKEN_KEY = 'invoicepilot_wallet_session';

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export const apiClient = axios.create({
  baseURL: API_BASE,
  timeout: 20000,
});

apiClient.interceptors.request.use((config) => {
  const token = getToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401 && getToken()) {
      window.dispatchEvent(new CustomEvent('invoicepilot:session-expired'));
    }
    return Promise.reject(error);
  }
);

const FRIENDLY_AI_ERRORS = Object.freeze({
  AI_INVALID_RESPONSE: 'The assistant returned an unexpected answer. Please try again.',
  AI_NOT_CONFIGURED: 'Assistant features are not configured in this workspace.',
  AI_PROVIDER_ERROR: 'The AI provider could not complete the request. Please try again.',
  AI_RATE_LIMITED: 'Too many assistant requests. Please wait and try again.',
  AI_TIMEOUT: 'The assistant request timed out. Please try again.',
});

export function apiErrorMessage(error, fallback = 'Request failed') {
  const data = error?.response?.data;
  if (data?.error) {
    const code = data.code;
    if (code && FRIENDLY_AI_ERRORS[code]) {
      return data.error;
    }
    return data.error;
  }
  if (data?.details?.issues?.length) {
    return data.details.issues.map((i) => i.message).join(', ');
  }
  if (error?.code === 'ERR_NETWORK' || /Network Error/i.test(error?.message || '')) {
    return 'Cannot reach the InvoicePilot API. Check that the backend is running and CORS/frontend URL are configured.';
  }
  return error?.message || fallback;
}

export const api = {
  health: () => apiClient.get('/health').then((r) => r.data),
  stellarConfig: () => apiClient.get('/config/stellar').then((r) => r.data),
  stellarNetwork: () => apiClient.get('/stellar/network').then((r) => r.data),

  // Wallet-only SEP-10 authentication
  requestChallenge: (walletAddress) =>
    apiClient.post('/auth/challenge', { walletAddress }).then((r) => r.data),
  verifyChallenge: (payload) => apiClient.post('/auth/verify', payload).then((r) => r.data),
  logout: () => apiClient.post('/auth/logout').then((r) => r.data),
  me: () => apiClient.get('/auth/me').then((r) => r.data),
  updateProfile: (payload) => apiClient.patch('/auth/profile', payload).then((r) => r.data),

  listWallets: () => apiClient.get('/wallets').then((r) => r.data),
  walletBalances: (publicKey) =>
    apiClient.get(`/wallets/${publicKey}/balances`).then((r) => r.data),

  listProjects: (params = {}) =>
    apiClient.get('/projects', { params }).then((r) => r.data),
  getProject: (id) => apiClient.get(`/projects/${id}`).then((r) => r.data),
  createProject: (payload) => apiClient.post('/projects', payload).then((r) => r.data),
  confirmHandover: (id) => apiClient.post(`/projects/${id}/handover`).then((r) => r.data),

  proposeAgreement: (projectId, payload) =>
    apiClient.post(`/projects/${projectId}/agreement`, payload).then((r) => r.data),
  requestAgreementRevision: (agreementId, revisionNote) =>
    apiClient.patch(`/agreements/${agreementId}`, { revisionNote }).then((r) => r.data),
  acceptAgreement: (agreementId) =>
    apiClient.post(`/agreements/${agreementId}/accept`).then((r) => r.data),

  createEscrow: (projectId) =>
    apiClient.post(`/projects/${projectId}/escrow`).then((r) => r.data),
  getEscrowBalance: (escrowId) =>
    apiClient.get(`/escrows/${escrowId}/balance`).then((r) => r.data),
  prepareCreateEscrow: (escrowId) =>
    apiClient.post(`/escrows/${escrowId}/prepare-create`, {}).then((r) => r.data),
  prepareFundEscrow: (escrowId) =>
    apiClient.post(`/escrows/${escrowId}/prepare-fund`, {}).then((r) => r.data),
  confirmFundEscrow: (escrowId, payload, idempotencyKey) =>
    apiClient
      .post(`/escrows/${escrowId}/fund`, payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      })
      .then((r) => r.data),
  refundEscrow: (escrowId, payload, idempotencyKey) =>
    apiClient
      .post(`/escrows/${escrowId}/refund`, payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      })
      .then((r) => r.data),

  submitMilestone: (milestoneId, payload) =>
    apiClient.post(`/milestones/${milestoneId}/submit`, payload).then((r) => r.data),
  requestMilestoneRevision: (milestoneId, reason, txHash) =>
    apiClient
      .post(`/milestones/${milestoneId}/revision`, { reason, ...(txHash ? { txHash } : {}) })
      .then((r) => r.data),
  prepareSubmitMilestone: (milestoneId, evidenceHash) =>
    apiClient
      .post(`/milestones/${milestoneId}/prepare-submit`, { evidenceHash })
      .then((r) => r.data),
  prepareApproveMilestone: (milestoneId) =>
    apiClient.post(`/milestones/${milestoneId}/prepare-approve`, {}).then((r) => r.data),
  prepareMilestoneRevision: (milestoneId) =>
    apiClient.post(`/milestones/${milestoneId}/prepare-revision`, {}).then((r) => r.data),
  prepareMilestoneRefund: (milestoneId) =>
    apiClient.post(`/milestones/${milestoneId}/prepare-refund`, {}).then((r) => r.data),
  prepareOpenDispute: (payload) =>
    apiClient.post('/disputes/prepare-open', payload).then((r) => r.data),
  prepareResolveDispute: (disputeId, payload) =>
    apiClient.post(`/disputes/${disputeId}/prepare-resolve`, payload).then((r) => r.data),
  approveMilestone: (milestoneId, payload, idempotencyKey) =>
    apiClient
      .post(`/milestones/${milestoneId}/approve`, payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      })
      .then((r) => r.data),

  submitSignedTransaction: (signedXdr) =>
    apiClient.post('/stellar/submit', { signedXdr }).then((r) => r.data),
  verifyTransaction: (hash) => apiClient.get(`/stellar/tx/${hash}`).then((r) => r.data),

  listDisputes: () => apiClient.get('/disputes').then((r) => r.data),
  getDispute: (id) => apiClient.get(`/disputes/${id}`).then((r) => r.data),
  openDispute: (payload) => apiClient.post('/disputes', payload).then((r) => r.data),
  addDisputeMessage: (id, body) =>
    apiClient.post(`/disputes/${id}/messages`, { body }).then((r) => r.data),
  resolveDispute: (id, payload, idempotencyKey) =>
    apiClient
      .post(`/disputes/${id}/resolve`, payload, {
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
      })
      .then((r) => r.data),

  // Jobs (employer-created funded work)
  createJob: (payload) => apiClient.post('/jobs', payload).then((r) => r.data),
  listAvailableJobs: () => apiClient.get('/jobs/available').then((r) => r.data),
  acceptJob: (id) => apiClient.post(`/jobs/${id}/accept`).then((r) => r.data),

  cancelJob: (id) => apiClient.post(`/jobs/${id}/cancel`).then((r) => r.data),

  // Mutual project deletion
  requestProjectDeletion: (projectId) =>
    apiClient.post(`/projects/${projectId}/deletion-request`).then((r) => r.data),
  agreeProjectDeletion: (projectId) =>
    apiClient.post(`/projects/${projectId}/deletion-request/agree`).then((r) => r.data),
  rejectProjectDeletion: (projectId, payload = {}) =>
    apiClient
      .post(`/projects/${projectId}/deletion-request/reject`, payload)
      .then((r) => r.data),
  getProjectDeletionRequest: (projectId) =>
    apiClient.get(`/projects/${projectId}/deletion-request`).then((r) => r.data),

  // Work submissions & files
  uploadSubmissionFile: (milestoneId, payload) =>
    apiClient.post(`/milestones/${milestoneId}/files`, payload).then((r) => r.data),
  deleteSubmissionFile: (milestoneId, fileId) =>
    apiClient.delete(`/milestones/${milestoneId}/files/${fileId}`).then((r) => r.data),
  listMilestoneSubmissions: (milestoneId) =>
    apiClient.get(`/milestones/${milestoneId}/submissions`).then((r) => r.data),
  listProjectSubmissions: (projectId) =>
    apiClient.get(`/projects/${projectId}/submissions`).then((r) => r.data),
  downloadSubmissionFile: (fileId) =>
    apiClient
      .get(`/submissions/files/${fileId}/download`, { responseType: 'blob' })
      .then((r) => r.data),

  // General messaging (one conversation per employer/freelancer pair)
  listConversations: () => apiClient.get('/conversations').then((r) => r.data),
  ensureConversation: (projectId) =>
    apiClient.post('/conversations', { projectId }).then((r) => r.data),
  getConversationMessages: (conversationId) =>
    apiClient.get(`/conversations/${conversationId}/messages`).then((r) => r.data),
  sendConversationMessage: (conversationId, body) =>
    apiClient.post(`/conversations/${conversationId}/messages`, { body }).then((r) => r.data),
  markConversationRead: (conversationId) =>
    apiClient.post(`/conversations/${conversationId}/read`).then((r) => r.data),

  // Notifications & role dashboard
  listNotifications: () => apiClient.get('/notifications').then((r) => r.data),
  markNotificationRead: (id) =>
    apiClient.post(`/notifications/${id}/read`).then((r) => r.data),
  markAllNotificationsRead: () =>
    apiClient.post('/notifications/read-all').then((r) => r.data),
  dashboardOverview: () => apiClient.get('/dashboard').then((r) => r.data),

  // Mutual deadline extensions (two-party Soroban signing)
  proposeExtension: (milestoneId, payload) =>
    apiClient.post(`/milestones/${milestoneId}/extensions`, payload).then((r) => r.data),
  getExtension: (id) => apiClient.get(`/extensions/${id}`).then((r) => r.data),
  respondExtension: (id, accept) =>
    apiClient.post(`/extensions/${id}/respond`, { accept }).then((r) => r.data),
  cancelExtension: (id) => apiClient.post(`/extensions/${id}/cancel`).then((r) => r.data),
  prepareExtension: (id) => apiClient.post(`/extensions/${id}/prepare`).then((r) => r.data),
  signExtension: (id, signedXdr) =>
    apiClient.post(`/extensions/${id}/sign`, { signedXdr }).then((r) => r.data),
  confirmExtension: (id, txHash) =>
    apiClient.post(`/extensions/${id}/confirm`, { txHash }).then((r) => r.data),

  // Invoice centre
  listInvoices: (status = 'ALL') =>
    apiClient.get('/invoices', { params: { status } }).then((r) => r.data),
  getInvoice: (id) => apiClient.get(`/invoices/${id}`).then((r) => r.data),
  createInvoice: (payload) => apiClient.post('/invoices', payload).then((r) => r.data),
  updateInvoice: (id, payload) =>
    apiClient.patch(`/invoices/${id}`, payload).then((r) => r.data),
  sendInvoice: (id) => apiClient.post(`/invoices/${id}/send`).then((r) => r.data),
  cancelInvoice: (id) => apiClient.post(`/invoices/${id}/cancel`).then((r) => r.data),
  recordInvoicePayment: (id, payload) =>
    apiClient.post(`/invoices/${id}/payments`, payload).then((r) => r.data),
  listInvoicePayments: (id) =>
    apiClient.get(`/invoices/${id}/payments`).then((r) => r.data),
  getInvoicePdfBlob: (id, inline = false) =>
    apiClient
      .get(`/invoices/${id}/pdf`, {
        params: inline ? { inline: 1 } : {},
        responseType: 'blob',
      })
      .then((r) => r.data),
  getSharedInvoice: (token) => apiClient.get(`/invoices/share/${token}`).then((r) => r.data),
  getSharedInvoicePdfBlob: (token) =>
    apiClient
      .get(`/invoices/share/${token}/pdf`, { responseType: 'blob' })
      .then((r) => r.data),

  analyticsOverview: () => apiClient.get('/analytics/overview').then((r) => r.data),

  // InvoicePilot 2.0 AI intelligence (server-side keys; read-only endpoints)
  aiStatus: () => apiClient.get('/ai/status').then((r) => r.data),
  analyzeAgreement: (payload) =>
    apiClient.post('/ai/agreements/analyze', payload).then((r) => r.data),
  suggestMilestones: (payload) =>
    apiClient.post('/ai/milestones/suggest', payload).then((r) => r.data),
  analyzeProjectRisk: (projectId) =>
    apiClient.post(`/ai/risk/projects/${projectId}/analyze`, {}).then((r) => r.data),
  askProjectAssistant: (projectId, payload) =>
    apiClient.post(`/ai/projects/${projectId}/assistant`, payload).then((r) => r.data),

  // Phase 6: Dispute Assistant - read-only AI help for evidence organization
  // and drafting dispute explanations. AI never decides outcomes or modifies escrow.
  disputeAssistant: (payload) =>
    apiClient.post('/disputes/assistant', payload).then((r) => r.data),

  // Phase 7: Message Assistant - read-only AI help for drafting messages
  // and improving communication. AI never sends messages automatically.
  messageAssistant: (payload) =>
    apiClient.post('/messages/assistant', payload).then((r) => r.data),
};
