import React, { createContext, useContext, useState, useMemo, useCallback } from 'react';
import {
  DEMO_USERS,
  DEMO_PROJECTS,
  DEMO_INVOICES,
  DEMO_DISPUTES,
  DEMO_REVENUE_SERIES,
  IS_DEMO_FIXTURE,
} from '../fixtures/demoData';
import { computeSha256Hex, displayToBaseUnits } from '../utils/format';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [roleView, setRoleView] = useState('freelancer'); // 'freelancer' | 'client'
  const [user, setUser] = useState(DEMO_USERS.freelancer);
  const [isAuthenticated, setIsAuthenticated] = useState(true); // Demo session for Phase 1
  const [projects, setProjects] = useState(DEMO_PROJECTS);
  const [invoices, setInvoices] = useState(DEMO_INVOICES);
  const [disputes, setDisputes] = useState(DEMO_DISPUTES);
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);

  // Wallet state (Phase 3 will replace with real Stellar Wallets Kit / Freighter)
  const [wallet, setWallet] = useState({
    connected: false,
    publicKey: null,
    network: 'TESTNET',
    provider: null,
    isDemoPreview: true,
  });

  const notify = useCallback((message, type = 'info', title = null) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, message, type, title }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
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

  const switchRole = useCallback(
    (nextRole) => {
      setRoleView(nextRole);
      setUser(nextRole === 'client' ? DEMO_USERS.client : DEMO_USERS.freelancer);
      notify(
        `Switched workspace preview to ${nextRole === 'client' ? 'Client (Marcus Chen)' : 'Freelancer (Elena Vance)'}.`,
        'info'
      );
    },
    [notify]
  );

  const loginDemo = useCallback(
    (email, role = 'freelancer') => {
      setRoleView(role);
      setUser({
        ...(role === 'client' ? DEMO_USERS.client : DEMO_USERS.freelancer),
        email: email || (role === 'client' ? DEMO_USERS.client.email : DEMO_USERS.freelancer.email),
      });
      setIsAuthenticated(true);
      notify('Signed into InvoicePilot demo workspace.', 'success');
    },
    [notify]
  );

  const registerDemo = useCallback(
    ({ name, email, role }) => {
      setRoleView(role);
      setUser({
        id: `usr_${Date.now()}`,
        name,
        email,
        role,
        walletAddress: null,
        network: 'TESTNET',
      });
      setIsAuthenticated(true);
      notify('Account created in Phase-1 demo workspace.', 'success');
    },
    [notify]
  );

  const logout = useCallback(() => {
    setIsAuthenticated(false);
    setWallet({ connected: false, publicKey: null, network: 'TESTNET', provider: null, isDemoPreview: true });
    notify('Signed out.', 'info');
  }, [notify]);

  const connectDemoWallet = useCallback(
    (provider = 'Freighter (Preview)') => {
      const targetKey =
        roleView === 'client'
          ? DEMO_USERS.client.walletAddress
          : DEMO_USERS.freelancer.walletAddress;
      setWallet({
        connected: true,
        publicKey: targetKey,
        network: 'TESTNET',
        provider,
        isDemoPreview: true,
      });
      notify(`Wallet preview connected on Stellar Testnet (${provider}).`, 'success');
    },
    [roleView, notify]
  );

  const disconnectWallet = useCallback(() => {
    setWallet({ connected: false, publicKey: null, network: 'TESTNET', provider: null, isDemoPreview: true });
    notify('Wallet disconnected.', 'info');
  }, [notify]);

  const createProject = useCallback(
    async (payload) => {
      const milestones = payload.milestones.map((m, idx) => ({
        id: `ms_${Date.now()}_${idx + 1}`,
        index: idx + 1,
        title: m.title,
        acceptanceCriteria: m.acceptanceCriteria,
        amount: displayToBaseUnits(m.amount),
        dueDate: m.dueDate,
        status: 'DRAFT',
        revisionsUsed: 0,
      }));
      const totalAmount = milestones
        .reduce((acc, m) => acc + BigInt(m.amount), 0n)
        .toString();

      const hash = await computeSha256Hex({
        title: payload.title,
        asset: payload.asset,
        totalAmount,
        milestones,
      });

      const newProject = {
        id: `prj_${Date.now()}`,
        title: payload.title,
        clientName: payload.clientName,
        clientEmail: payload.clientEmail,
        freelancerName: user.name,
        asset: payload.asset,
        network: 'TESTNET',
        totalAmount,
        escrowStatus: 'PENDING_AGREEMENT',
        agreementVersion: 1,
        agreementStatus: 'PROPOSED',
        agreementHash: hash,
        contractAddress: null,
        isDemoFixture: true,
        createdAt: new Date().toISOString(),
        deadline: payload.deadline,
        description: payload.description,
        agreementTerms: payload.agreementTerms,
        milestones,
      };

      setProjects((prev) => [newProject, ...prev]);
      notify('Project & agreement draft created.', 'success');
      return newProject;
    },
    [user, notify]
  );

  const acceptAgreement = useCallback(
    async (projectId) => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return;
      const hash = await computeSha256Hex({
        id: target.id,
        version: target.agreementVersion,
        totalAmount: target.totalAmount,
        terms: target.agreementTerms,
        milestones: target.milestones.map((m) => ({ title: m.title, amount: m.amount, dueDate: m.dueDate })),
      });
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId
            ? { ...p, agreementStatus: 'FINALIZED', agreementHash: hash, escrowStatus: 'CREATED' }
            : p
        )
      );
      notify('Agreement finalized & SHA-256 hash locked.', 'success');
    },
    [projects, notify]
  );

  const requestAgreementRevision = useCallback(
    (projectId, note) => {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId
            ? {
                ...p,
                agreementStatus: 'REVISION_REQUESTED',
                agreementVersion: p.agreementVersion + 1,
                revisionNote: note,
              }
            : p
        )
      );
      notify('Agreement modification requested (new version created).', 'warning');
    },
    [notify]
  );

  const fundEscrowDemo = useCallback(
    (projectId) => {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId
            ? {
                ...p,
                escrowStatus: 'FUNDED',
                milestones: p.milestones.map((m, idx) => ({
                  ...m,
                  status: idx === 0 ? 'IN_PROGRESS' : 'LOCKED',
                })),
              }
            : p
        )
      );
      notify(
        'Demo fixture updated to FUNDED. Real Stellar Testnet token transfer activates in Phase 3/4.',
        'info'
      );
    },
    [notify]
  );

  const submitMilestone = useCallback(
    async (projectId, milestoneId, deliverable) => {
      const evidenceHash = await computeSha256Hex(deliverable);
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== projectId) return p;
          return {
            ...p,
            escrowStatus: 'IN_PROGRESS',
            milestones: p.milestones.map((m) =>
              m.id === milestoneId
                ? {
                    ...m,
                    status: 'SUBMITTED',
                    deliverable: {
                      ...deliverable,
                      evidenceHash,
                      submittedAt: new Date().toISOString(),
                    },
                  }
                : m
            ),
          };
        })
      );
      notify('Deliverable evidence submitted with SHA-256 integrity hash.', 'success');
    },
    [notify]
  );

  const requestMilestoneRevision = useCallback(
    (projectId, milestoneId, reason) => {
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== projectId) return p;
          return {
            ...p,
            milestones: p.milestones.map((m) =>
              m.id === milestoneId
                ? {
                    ...m,
                    status: 'REVISION_REQUESTED',
                    revisionsUsed: (m.revisionsUsed || 0) + 1,
                    revisionFeedback: reason,
                  }
                : m
            ),
          };
        })
      );
      notify('Revision requested for milestone.', 'warning');
    },
    [notify]
  );

  const approveAndReleaseMilestone = useCallback(
    (projectId, milestoneId) => {
      setProjects((prev) =>
        prev.map((p) => {
          if (p.id !== projectId) return p;
          const updatedMilestones = p.milestones.map((m, idx, arr) => {
            if (m.id === milestoneId) {
              return { ...m, status: 'RELEASED', releasedTxHash: `demo_tx_${Date.now()}` };
            }
            const prevReleased = idx > 0 && arr[idx - 1].id === milestoneId;
            if (prevReleased && m.status === 'LOCKED') {
              return { ...m, status: 'IN_PROGRESS' };
            }
            return m;
          });
          const allDone = updatedMilestones.every((m) => m.status === 'RELEASED');
          return {
            ...p,
            escrowStatus: allDone ? 'COMPLETED' : 'IN_PROGRESS',
            milestones: updatedMilestones,
          };
        })
      );
      notify('Milestone approved (Demo fixture — real Soroban payout wired in Phase 4).', 'success');
    },
    [notify]
  );

  const openDispute = useCallback(
    ({ projectId, milestoneId, reason }) => {
      const proj = projects.find((p) => p.id === projectId);
      const ms = proj?.milestones.find((m) => m.id === milestoneId);
      if (!proj || !ms) return;

      const newDispute = {
        id: `dsp_${Date.now()}`,
        projectId,
        projectTitle: proj.title,
        milestoneId,
        milestoneTitle: ms.title,
        asset: proj.asset,
        disputedAmount: ms.amount,
        openedBy: `${user.name} (${roleView})`,
        status: 'NEGOTIATION',
        reason,
        openedAt: new Date().toISOString(),
        negotiationDeadline: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
        isDemoFixture: true,
        messages: [
          {
            id: `msg_${Date.now()}`,
            author: `${user.name} (${roleView})`,
            role: roleView,
            timestamp: new Date().toISOString(),
            body: reason,
          },
        ],
      };

      setDisputes((prev) => [newDispute, ...prev]);
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId
            ? {
                ...p,
                escrowStatus: 'DISPUTED',
                milestones: p.milestones.map((m) =>
                  m.id === milestoneId ? { ...m, status: 'DISPUTED' } : m
                ),
              }
            : p
        )
      );
      notify('Dispute opened. Disputed milestone funds are frozen.', 'warning');
      return newDispute;
    },
    [projects, user, roleView, notify]
  );

  const addDisputeMessage = useCallback((disputeId, body) => {
    setDisputes((prev) =>
      prev.map((d) =>
        d.id === disputeId
          ? {
              ...d,
              messages: [
                ...d.messages,
                {
                  id: `msg_${Date.now()}`,
                  author: `${user.name} (${roleView})`,
                  role: roleView,
                  timestamp: new Date().toISOString(),
                  body,
                },
              ],
            }
          : d
      )
    );
  }, [user, roleView]);

  const resolveDisputeDemo = useCallback(
    (disputeId, resolution) => {
      const target = disputes.find((d) => d.id === disputeId);
      setDisputes((prev) =>
        prev.map((d) =>
          d.id === disputeId ? { ...d, status: 'RESOLVED', resolution } : d
        )
      );
      if (target) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === target.projectId
              ? {
                  ...p,
                  escrowStatus: 'RESOLVED',
                  milestones: p.milestones.map((m) =>
                    m.id === target.milestoneId ? { ...m, status: 'RESOLVED' } : m
                  ),
                }
              : p
          )
        );
      }
      notify('Dispute marked resolved (Demo fixture — on-chain resolver tx wired in Phase 4).', 'success');
    },
    [disputes, notify]
  );

  // Derived Financial Intelligence Metrics (purely rule-based from state)
  const intelligence = useMemo(() => {
    let releasedUsdc = 0n;
    let securedUsdc = 0n;
    let awaitingApprovalUsdc = 0n;
    let nextExpectedUsdc = 0n;
    let completedNotInvoicedCount = 0;

    projects.forEach((p) => {
      const multiplier = p.asset === 'USDC' ? 1n : 0n; // Keep USDC metrics exact; XLM tracked separately
      p.milestones.forEach((m) => {
        const amt = BigInt(m.amount) * multiplier;
        if (m.status === 'RELEASED') {
          releasedUsdc += amt;
        } else if (['FUNDED', 'IN_PROGRESS', 'SUBMITTED', 'LOCKED', 'REVISION_REQUESTED'].includes(m.status)) {
          if (['FUNDED', 'IN_PROGRESS', 'DISPUTED', 'RESOLVED'].includes(p.escrowStatus)) {
            securedUsdc += amt;
          }
        }
        if (m.status === 'SUBMITTED') {
          awaitingApprovalUsdc += amt;
        }
        if ((m.status === 'IN_PROGRESS' || m.status === 'SUBMITTED') && nextExpectedUsdc === 0n && amt > 0n) {
          nextExpectedUsdc = amt;
        }
        if (m.status === 'APPROVED' && !invoices.some((i) => i.milestoneTitle === m.title)) {
          completedNotInvoicedCount += 1;
        }
      });
    });

    const overdueInvoices = invoices.filter((i) => i.status === 'OVERDUE');
    const outstandingTotal = invoices
      .filter((i) => i.status !== 'PAID')
      .reduce((acc, i) => acc + BigInt(i.amount), 0n);

    const insights = [];
    if (securedUsdc > 0n) {
      insights.push({
        id: 'ins_secured',
        tone: 'emerald',
        text: `You have $${(securedUsdc / 10_000_000n).toLocaleString()} secured in active USDC project escrows.`,
      });
    }
    if (awaitingApprovalUsdc > 0n) {
      insights.push({
        id: 'ins_awaiting',
        tone: 'amber',
        text: `You have $${(awaitingApprovalUsdc / 10_000_000n).toLocaleString()} awaiting client milestone approval.`,
      });
    }
    if (nextExpectedUsdc > 0n) {
      insights.push({
        id: 'ins_next',
        tone: 'stellar',
        text: `Your next expected USDC milestone release is $${(nextExpectedUsdc / 10_000_000n).toLocaleString()}.`,
      });
    }
    if (overdueInvoices.length > 0) {
      insights.push({
        id: 'ins_overdue',
        tone: 'rose',
        text: `${overdueInvoices.length} invoice${overdueInvoices.length > 1 ? 's are' : ' is'} overdue and require follow-up.`,
      });
    }

    return {
      releasedUsdc,
      securedUsdc,
      awaitingApprovalUsdc,
      nextExpectedUsdc,
      outstandingTotal,
      overdueCount: overdueInvoices.length,
      completedNotInvoicedCount,
      insights,
      revenueSeries: DEMO_REVENUE_SERIES,
    };
  }, [projects, invoices]);

  const value = {
    isDemoFixture: IS_DEMO_FIXTURE,
    roleView,
    switchRole,
    user,
    isAuthenticated,
    loginDemo,
    registerDemo,
    logout,
    wallet,
    connectDemoWallet,
    disconnectWallet,
    projects,
    invoices,
    disputes,
    intelligence,
    createProject,
    acceptAgreement,
    requestAgreementRevision,
    fundEscrowDemo,
    submitMilestone,
    requestMilestoneRevision,
    approveAndReleaseMilestone,
    openDispute,
    addDisputeMessage,
    resolveDisputeDemo,
    toasts,
    notify,
    dismissToast,
    confirmState,
    confirm,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
