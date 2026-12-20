import { query } from '../db/pool.js';

const ACTIVE_ESCROW_STATUSES = new Set([
  'FUNDED',
  'IN_PROGRESS',
  'SUBMITTED',
  'REVISION_REQUESTED',
  'APPROVED',
  'DISPUTED',
]);
const FINAL_MILESTONE_STATUSES = new Set(['RELEASED', 'RESOLVED', 'REFUNDED']);

function sumByAsset(rows, getAmount) {
  const totals = { USDC: 0n, XLM: 0n };
  for (const r of rows) {
    const amt = BigInt(getAmount(r) || 0);
    if (r.asset_code === 'USDC') totals.USDC += amt;
    else if (r.asset_code === 'XLM') totals.XLM += amt;
  }
  return {
    usdcUnits: totals.USDC.toString(),
    xlmUnits: totals.XLM.toString(),
  };
}

async function getUnreadAndNotifications(user) {
  const [msgRes, notifRes, recentRes, msgListRes] = await Promise.all([
    query(
      `SELECT COUNT(*)::int AS count
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       WHERE (c.participant_a_wallet = $1 OR c.participant_b_wallet = $1)
         AND m.sender_wallet <> $1 AND m.read_at IS NULL`,
      [user.wallet_address]
    ),
    query(
      'SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL',
      [user.id]
    ),
    query(
      `SELECT n.*, p.title AS project_title
       FROM notifications n
       LEFT JOIN projects p ON p.id = n.project_id
       WHERE n.user_id = $1
       ORDER BY n.created_at DESC LIMIT 8`,
      [user.id]
    ),
    query(
      `SELECT m.id, m.body, m.created_at, m.sender_wallet, c.id AS conversation_id,
              COALESCE(u.username, 'InvoicePilot user') AS sender_name
       FROM messages m
       JOIN conversations c ON c.id = m.conversation_id
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE (c.participant_a_wallet = $1 OR c.participant_b_wallet = $1)
       ORDER BY m.created_at DESC LIMIT 5`,
      [user.wallet_address]
    ),
  ]);
  return {
    unreadMessages: msgRes.rows[0].count,
    unreadNotifications: notifRes.rows[0].count,
    recentNotifications: recentRes.rows,
    recentMessages: msgListRes.rows,
  };
}

/**
 * Role-aware dashboard data computed entirely from PostgreSQL records. No
 * fabricated metrics: escrow values reflect funded escrow custody, earnings
 * reflect confirmed on-chain release transactions, and counters come from
 * actual projects/milestones/submissions.
 */
export async function getDashboard(user) {
  const isEmployer = user.role === 'client' || user.role === 'admin';
  const common = await getUnreadAndNotifications(user);

  if (isEmployer) {
    const scope = '(p.client_id = $1 OR p.client_wallet_address = $2)';
    const scopeParams = [user.id, user.wallet_address];

    const [projectsRes, upcomingRes, txRes] = await Promise.all([
      query(
        `SELECT p.id, p.title, p.status, p.job_origin, p.freelancer_accepted_at,
                p.total_amount_units, p.asset_code, p.deadline_at, p.created_at,
                e.status AS escrow_status, e.total_amount_units AS escrow_total,
                e.released_amount_units, e.refunded_amount_units,
                COUNT(m.id)::int AS milestone_count,
                COUNT(m.id) FILTER (WHERE m.status IN ('RELEASED','RESOLVED','REFUNDED'))::int AS final_milestones,
                COUNT(m.id) FILTER (WHERE m.status = 'SUBMITTED')::int AS pending_reviews
         FROM projects p
         LEFT JOIN escrows e ON e.project_id = p.id
         LEFT JOIN milestones m ON m.project_id = p.id
         WHERE ${scope}
         GROUP BY p.id, e.status, e.total_amount_units, e.released_amount_units, e.refunded_amount_units
         ORDER BY p.created_at DESC`,
        scopeParams
      ),
      query(
        `SELECT m.id, m.title, m.status, m.amount_units, m.due_at, m.review_window_expires_at,
                p.id AS project_id, p.title AS project_title, p.asset_code
         FROM milestones m
         JOIN projects p ON p.id = m.project_id
         JOIN escrows e ON e.project_id = p.id
         WHERE ${scope}
           AND m.status NOT IN ('RELEASED','RESOLVED','REFUNDED')
           AND e.status IN ('FUNDED','IN_PROGRESS','SUBMITTED','REVISION_REQUESTED','APPROVED')
         ORDER BY m.due_at ASC
         LIMIT 6`,
        scopeParams
      ),
      query(
        `SELECT t.id, t.tx_hash, t.tx_type, t.asset_code, t.amount_units, t.status,
                t.confirmed_at, t.created_at, p.title AS project_title
         FROM transactions t JOIN projects p ON p.id = t.project_id
         WHERE ${scope}
         ORDER BY t.created_at DESC LIMIT 8`,
        scopeParams
      ),
    ]);

    const rows = projectsRes.rows;
    let pendingReviews = 0;
    let completedJobs = 0;
    let activeJobs = 0;
    let awaitingAcceptance = 0;
    let totalJobs = rows.length;

    const fundedRows = [];
    for (const p of rows) {
      pendingReviews += p.pending_reviews || 0;
      const isFinal =
        ['COMPLETED', 'RESOLVED', 'REFUNDED', 'CANCELLED'].includes(p.status) ||
        (p.milestone_count > 0 && p.final_milestones === p.milestone_count && p.escrow_status);
      if (isFinal) completedJobs += 1;
      const activeEscrow =
        ACTIVE_ESCROW_STATUSES.has(p.escrow_status) ||
        ['FUNDED', 'IN_PROGRESS', 'SUBMITTED', 'REVISION_REQUESTED', 'DISPUTED', 'AGREEMENT_FINALIZED'].includes(
          p.status
        );
      if (!isFinal && activeEscrow) activeJobs += 1;
      if (
        p.job_origin === 'EMPLOYER_REQUEST' &&
        !p.freelancer_accepted_at &&
        p.escrow_status === 'FUNDED'
      ) {
        awaitingAcceptance += 1;
      }
      if (ACTIVE_ESCROW_STATUSES.has(p.escrow_status)) {
        const remaining =
          BigInt(p.escrow_total || p.total_amount_units) -
          BigInt(p.released_amount_units || 0) -
          BigInt(p.refunded_amount_units || 0);
        if (remaining > 0n) {
          fundedRows.push({
            asset_code: p.asset_code,
            remaining,
          });
        }
      }
    }

    const fundedEscrow = sumByAsset(fundedRows, (r) => r.remaining);

    return {
      role: 'employer',
      metrics: {
        totalJobs,
        activeJobs,
        completedJobs,
        pendingReviews,
        jobsAwaitingAcceptance: awaitingAcceptance,
      },
      fundedEscrow,
      earnings: { usdcUnits: '0', xlmUnits: '0' },
      upcomingDeadlines: upcomingRes.rows,
      recentTransactions: txRes.rows,
      ...common,
    };
  }

  // Freelancer dashboard
  const [projectsRes, upcomingRes, txRes, earningsRes, specificRes] = await Promise.all([
    query(
      `SELECT p.id, p.title, p.status, p.job_origin, p.freelancer_accepted_at,
              p.total_amount_units, p.asset_code, p.deadline_at, p.created_at,
              e.status AS escrow_status,
              COUNT(m.id)::int AS milestone_count,
              COUNT(m.id) FILTER (WHERE m.status IN ('RELEASED','RESOLVED','REFUNDED'))::int AS final_milestones,
              COUNT(m.id) FILTER (WHERE m.status IN ('IN_PROGRESS','REVISION_REQUESTED'))::int AS pending_submissions,
              COUNT(m.id) FILTER (WHERE m.status = 'REVISION_REQUESTED')::int AS revision_requests
       FROM projects p
       LEFT JOIN escrows e ON e.project_id = p.id
       LEFT JOIN milestones m ON m.project_id = p.id
       WHERE p.freelancer_id = $1
       GROUP BY p.id, e.status
       ORDER BY p.created_at DESC`,
      [user.id]
    ),
    query(
      `SELECT m.id, m.title, m.status, m.amount_units, m.due_at, m.review_window_expires_at,
              p.id AS project_id, p.title AS project_title, p.asset_code
       FROM milestones m
       JOIN projects p ON p.id = m.project_id
       JOIN escrows e ON e.project_id = p.id
       WHERE p.freelancer_id = $1
         AND (p.job_origin <> 'EMPLOYER_REQUEST' OR p.freelancer_accepted_at IS NOT NULL)
         AND m.status NOT IN ('RELEASED','RESOLVED','REFUNDED')
         AND e.status IN ('FUNDED','IN_PROGRESS','SUBMITTED','REVISION_REQUESTED','APPROVED')
       ORDER BY m.due_at ASC
       LIMIT 6`,
      [user.id]
    ),
    query(
      `SELECT t.id, t.tx_hash, t.tx_type, t.asset_code, t.amount_units, t.status,
              t.confirmed_at, t.created_at, p.title AS project_title
       FROM transactions t JOIN projects p ON p.id = t.project_id
       WHERE p.freelancer_id = $1
       ORDER BY t.created_at DESC LIMIT 8`,
      [user.id]
    ),
    query(
      `SELECT t.asset_code, COALESCE(SUM(t.amount_units), 0) AS total
       FROM transactions t JOIN projects p ON p.id = t.project_id
       WHERE p.freelancer_id = $1
         AND t.tx_type IN ('RELEASE_MILESTONE','RESOLVE_DISPUTE')
         AND t.status = 'CONFIRMED'
       GROUP BY t.asset_code`,
      [user.id]
    ),
    query(
      `SELECT
         COUNT(*) FILTER (
           WHERE m.status = 'IN_PROGRESS' AND e.status IN ('FUNDED','IN_PROGRESS','REVISION_REQUESTED')
             AND (p.job_origin <> 'EMPLOYER_REQUEST' OR p.freelancer_accepted_at IS NOT NULL)
         )::int AS pending_submissions,
         COUNT(*) FILTER (WHERE m.status = 'REVISION_REQUESTED')::int AS revision_requests,
         COUNT(*) FILTER (WHERE m.status = 'SUBMITTED')::int AS awaiting_review
       FROM milestones m
       JOIN projects p ON p.id = m.project_id
       LEFT JOIN escrows e ON e.project_id = p.id
       WHERE p.freelancer_id = $1`,
      [user.id]
    ),
  ]);

  const rows = projectsRes.rows;
  let availableJobs = 0;
  let acceptedProjects = 0;
  let activeProjects = 0;
  let completedProjects = 0;
  let pendingSubmissionsFromProjects = 0;

  for (const p of rows) {
    const isAvailable =
      p.job_origin === 'EMPLOYER_REQUEST' &&
      !p.freelancer_accepted_at &&
      p.escrow_status === 'FUNDED';
    if (isAvailable) {
      availableJobs += 1;
      continue;
    }
    acceptedProjects += 1;
    const isFinal =
      ['COMPLETED', 'RESOLVED', 'REFUNDED', 'CANCELLED'].includes(p.status) ||
      (p.milestone_count > 0 && p.final_milestones === p.milestone_count && p.escrow_status);
    if (isFinal) completedProjects += 1;
    const activeEscrow =
      ACTIVE_ESCROW_STATUSES.has(p.escrow_status) ||
      ['FUNDED', 'IN_PROGRESS', 'SUBMITTED', 'REVISION_REQUESTED', 'DISPUTED'].includes(p.status);
    if (!isFinal && activeEscrow) activeProjects += 1;
    pendingSubmissionsFromProjects += p.pending_submissions || 0;
  }

  const earnings = {
    USDC: 0n,
    XLM: 0n,
  };
  for (const r of earningsRes.rows) {
    if (r.asset_code === 'USDC') earnings.USDC += BigInt(r.total);
    else if (r.asset_code === 'XLM') earnings.XLM += BigInt(r.total);
  }
  const specific = specificRes.rows[0] || {};

  return {
    role: 'freelancer',
    metrics: {
      availableJobs,
      acceptedProjects,
      activeProjects,
      completedProjects,
      pendingSubmissions: specific.pending_submissions ?? pendingSubmissionsFromProjects,
      revisionRequests: specific.revision_requests || 0,
      awaitingReview: specific.awaiting_review || 0,
    },
    earnings: {
      usdcUnits: earnings.USDC.toString(),
      xlmUnits: earnings.XLM.toString(),
    },
    fundedEscrow: { usdcUnits: '0', xlmUnits: '0' },
    upcomingDeadlines: upcomingRes.rows,
    recentTransactions: txRes.rows,
    ...common,
  };
}
