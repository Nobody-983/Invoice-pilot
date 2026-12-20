import { query } from '../db/pool.js';

const STROOPS_PER_UNIT = 10_000_000n;

function formatUnits(units) {
  const big = BigInt(units || 0);
  const whole = big / STROOPS_PER_UNIT;
  const frac = big % STROOPS_PER_UNIT;
  const fracStr = frac.toString().padStart(7, '0').slice(0, 2);
  return `${whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fracStr}`;
}

function toChartNumber(units) {
  const big = BigInt(units || 0);
  const whole = big / STROOPS_PER_UNIT;
  const frac = (big % STROOPS_PER_UNIT) / 100_000n;
  return Number(whole) + Number(frac) / 100;
}

function addToBucket(buckets, asset, amount) {
  if (asset === 'USDC') buckets.usdc += amount;
  else if (asset === 'XLM') buckets.xlm += amount;
}

function monthKey(date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Financial overview. Every category is computed independently and never
 * collapsed into one misleading balance:
 *  - released: confirmed on-chain RELEASE_MILESTONE / RESOLVE_DISPUTE txs
 *  - securedInEscrow: remaining funds held in active funded escrows
 *  - expected: milestone allocations not yet released
 *  - invoices: separate issued/paid/outstanding/overdue ledger
 */
export async function getFinancialOverview(user) {
  const scope = '(p.freelancer_id = $1 OR p.client_id = $1 OR p.client_wallet_address = $2)';
  const scopeParams = [user.id, user.wallet_address];

  await query(
    `UPDATE invoices SET status = 'OVERDUE', updated_at = NOW()
     WHERE status IN ('SENT', 'VIEWED') AND due_at < NOW()`
  );

  const [
    releasedRes,
    escrowsRes,
    milestonesRes,
    invoicesRes,
    recentTxRes,
    activeProjectsRes,
    monthlyTxRes,
  ] = await Promise.all([
    query(
      `SELECT t.asset_code, COALESCE(SUM(t.amount_units), 0) AS total
       FROM transactions t
       JOIN projects p ON p.id = t.project_id
       WHERE ${scope}
         AND t.tx_type IN ('RELEASE_MILESTONE', 'RESOLVE_DISPUTE')
         AND t.status = 'CONFIRMED'
       GROUP BY t.asset_code`,
      scopeParams
    ),
    query(
      `SELECT e.asset_code, e.total_amount_units, e.released_amount_units, e.refunded_amount_units
       FROM escrows e
       JOIN projects p ON p.id = e.project_id
       WHERE ${scope}
         AND e.status IN ('FUNDED', 'IN_PROGRESS', 'SUBMITTED', 'REVISION_REQUESTED', 'DISPUTED', 'APPROVED', 'RESOLVED', 'REFUNDABLE')`,
      scopeParams
    ),
    query(
      `SELECT m.id, m.title, m.amount_units, m.status, m.due_at, m.milestone_index,
              p.id AS project_id, p.title AS project_title, p.asset_code, e.status AS escrow_status
       FROM milestones m
       JOIN projects p ON p.id = m.project_id
       LEFT JOIN escrows e ON e.project_id = p.id
       WHERE ${scope}
       ORDER BY m.due_at ASC, m.milestone_index ASC`,
      scopeParams
    ),
    query(
      `SELECT i.id, i.status, i.asset_code, i.total_units, i.due_at,
              COALESCE((SELECT SUM(pay.amount_units) FROM invoice_payments pay
                        WHERE pay.invoice_id = i.id AND pay.status = 'CONFIRMED'), 0) AS paid_units
       FROM invoices i
       WHERE (i.freelancer_id = $1 OR i.client_id = $1 OR i.freelancer_wallet = $2 OR i.client_wallet = $2)`,
      scopeParams
    ),
    query(
      `SELECT t.id, t.tx_hash, t.tx_type, t.asset_code, t.amount_units, t.status,
              t.confirmed_at, t.is_demo, p.title AS project_title
       FROM transactions t
       JOIN projects p ON p.id = t.project_id
       WHERE ${scope}
       ORDER BY t.created_at DESC
       LIMIT 12`,
      scopeParams
    ),
    query(
      `SELECT p.id, p.title, p.client_name, p.asset_code, p.status, p.total_amount_units,
              p.deadline_at, e.status AS escrow_status, e.released_amount_units,
              COUNT(m.id)::int AS milestone_count,
              COUNT(m.id) FILTER (WHERE m.status = 'RELEASED')::int AS released_milestones
       FROM projects p
       LEFT JOIN escrows e ON e.project_id = p.id
       LEFT JOIN milestones m ON m.project_id = p.id
       WHERE ${scope} AND p.status NOT IN ('COMPLETED', 'RESOLVED', 'CANCELLED')
       GROUP BY p.id, e.status, e.released_amount_units
       ORDER BY p.created_at DESC`,
      scopeParams
    ),
    query(
      `SELECT TO_CHAR(COALESCE(t.confirmed_at, t.created_at) AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
              t.tx_type, t.asset_code, COALESCE(SUM(t.amount_units), 0) AS total
       FROM transactions t
       JOIN projects p ON p.id = t.project_id
       WHERE ${scope} AND t.status = 'CONFIRMED'
         AND t.tx_type IN ('RELEASE_MILESTONE', 'RESOLVE_DISPUTE', 'FUND_ESCROW')
       GROUP BY 1, 2, 3`,
      scopeParams
    ),
  ]);

  // 1. Released (verified on-chain income)
  const released = { usdc: 0n, xlm: 0n };
  for (const row of releasedRes.rows) addToBucket(released, row.asset_code, BigInt(row.total));

  // 2. Secured in active escrow custody
  const secured = { usdc: 0n, xlm: 0n };
  for (const row of escrowsRes.rows) {
    const remaining =
      BigInt(row.total_amount_units) -
      BigInt(row.released_amount_units) -
      BigInt(row.refunded_amount_units);
    if (remaining > 0n) addToBucket(secured, row.asset_code, remaining);
  }

  // 3. Expected future milestone payments
  const expected = { usdc: 0n, xlm: 0n };
  const awaitingApproval = { usdc: 0n, xlm: 0n };
  const upcomingMilestones = [];
  let nextExpectedUsdcUnits = 0n;
  let nextExpectedXlmUnits = 0n;

  for (const m of milestonesRes.rows) {
    const amt = BigInt(m.amount_units);
    const isFinal = ['RELEASED', 'REFUNDED', 'RESOLVED'].includes(m.status);
    if (!isFinal) {
      addToBucket(expected, m.asset_code, amt);
      if (m.asset_code === 'USDC' && nextExpectedUsdcUnits === 0n) nextExpectedUsdcUnits = amt;
      if (m.asset_code === 'XLM' && nextExpectedXlmUnits === 0n) nextExpectedXlmUnits = amt;
      if (upcomingMilestones.length < 8) {
        upcomingMilestones.push({
          id: m.id,
          title: m.title,
          projectId: m.project_id,
          projectTitle: m.project_title,
          assetCode: m.asset_code,
          amountUnits: m.amount_units,
          status: m.status,
          escrowStatus: m.escrow_status || 'NOT_CREATED',
          dueAt: m.due_at,
          index: m.milestone_index,
        });
      }
    }
    if (m.status === 'SUBMITTED') addToBucket(awaitingApproval, m.asset_code, amt);
  }

  // 4. Invoice ledger (issued vs paid vs outstanding vs overdue)
  let invoicesIssuedCount = 0;
  let invoicesPaidCount = 0;
  let invoicesDraftCount = 0;
  const outstanding = { usdc: 0n, xlm: 0n };
  const overdue = { usdc: 0n, xlm: 0n };
  let overdueCount = 0;
  for (const inv of invoicesRes.rows) {
    if (inv.status === 'DRAFT') {
      invoicesDraftCount += 1;
      continue;
    }
    if (inv.status !== 'CANCELLED') invoicesIssuedCount += 1;
    if (inv.status === 'PAID') invoicesPaidCount += 1;
    const balance = BigInt(inv.total_units) - BigInt(inv.paid_units);
    if (!['PAID', 'CANCELLED'].includes(inv.status) && balance > 0n) {
      addToBucket(outstanding, inv.asset_code, balance);
    }
    if (inv.status === 'OVERDUE') {
      overdueCount += 1;
      if (balance > 0n) addToBucket(overdue, inv.asset_code, balance);
    }
  }

  // 5. Revenue / escrow-funding monthly history (last 6 months)
  const byMonth = new Map();
  const now = new Date();
  const months = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = monthKey(d);
    const label = d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
    months.push(key);
    byMonth.set(key, {
      month: key,
      label,
      releasedUsdcUnits: 0n,
      securedUsdcUnits: 0n,
      releasedXlmUnits: 0n,
      securedXlmUnits: 0n,
    });
  }
  for (const row of monthlyTxRes.rows) {
    const bucket = byMonth.get(row.month);
    if (!bucket) continue;
    if (row.asset_code === 'USDC') {
      if (row.tx_type === 'FUND_ESCROW') bucket.securedUsdcUnits += BigInt(row.total);
      else bucket.releasedUsdcUnits += BigInt(row.total);
    } else if (row.asset_code === 'XLM') {
      if (row.tx_type === 'FUND_ESCROW') bucket.securedXlmUnits += BigInt(row.total);
      else bucket.releasedXlmUnits += BigInt(row.total);
    }
  }
  const revenueHistory = months.map((key) => byMonth.get(key));
  const revenueSeries = revenueHistory.map((row) => ({
    label: row.label,
    month: row.month,
    released: toChartNumber(row.releasedUsdcUnits),
    secured: toChartNumber(row.securedUsdcUnits),
  }));

  // Insights (deterministic, separated categories)
  const insights = [];
  if (secured.usdc > 0n) {
    insights.push({
      id: 'secured_usdc',
      tone: 'emerald',
      text: `${formatUnits(secured.usdc)} USDC is secured in active escrow custody (not yet released).`,
    });
  }
  if (awaitingApproval.usdc > 0n) {
    insights.push({
      id: 'awaiting_approval',
      tone: 'amber',
      text: `${formatUnits(awaitingApproval.usdc)} USDC is awaiting client milestone approval.`,
    });
  }
  if (expected.usdc > 0n) {
    insights.push({
      id: 'expected_income',
      tone: 'stellar',
      text: `${formatUnits(expected.usdc)} USDC is expected across unreleased milestones.`,
    });
  }
  if (outstanding.usdc > 0n || outstanding.xlm > 0n) {
    insights.push({
      id: 'invoices_outstanding',
      tone: 'sky',
      text: `Outstanding invoices: ${formatUnits(outstanding.usdc)} USDC and ${formatUnits(outstanding.xlm)} XLM.`,
    });
  }
  if (overdueCount > 0) {
    insights.push({
      id: 'overdue_invoices',
      tone: 'rose',
      text: `${overdueCount} invoice${overdueCount > 1 ? 's are' : ' is'} overdue.`,
    });
  }
  if (released.usdc > 0n || released.xlm > 0n) {
    insights.push({
      id: 'released_payments',
      tone: 'emerald',
      text: `Verified milestone payouts received: ${formatUnits(released.usdc)} USDC and ${formatUnits(released.xlm)} XLM.`,
    });
  }

  return {
    metrics: {
      releasedUsdcUnits: released.usdc.toString(),
      releasedXlmUnits: released.xlm.toString(),
      securedUsdcUnits: secured.usdc.toString(),
      securedXlmUnits: secured.xlm.toString(),
      expectedUsdcUnits: expected.usdc.toString(),
      expectedXlmUnits: expected.xlm.toString(),
      awaitingApprovalUsdcUnits: awaitingApproval.usdc.toString(),
      awaitingApprovalXlmUnits: awaitingApproval.xlm.toString(),
      nextExpectedUsdcUnits: nextExpectedUsdcUnits.toString(),
      nextExpectedXlmUnits: nextExpectedXlmUnits.toString(),
      invoicesIssuedCount,
      invoicesPaidCount,
      invoicesDraftCount,
      outstandingUsdcUnits: outstanding.usdc.toString(),
      outstandingXlmUnits: outstanding.xlm.toString(),
      overdueCount,
      overdueUsdcUnits: overdue.usdc.toString(),
      overdueXlmUnits: overdue.xlm.toString(),
      activeProjectsCount: activeProjectsRes.rows.length,
    },
    revenueHistory: revenueHistory.map((r) => ({
      label: r.label,
      month: r.month,
      releasedUsdcUnits: r.releasedUsdcUnits.toString(),
      securedUsdcUnits: r.securedUsdcUnits.toString(),
      releasedXlmUnits: r.releasedXlmUnits.toString(),
      securedXlmUnits: r.securedXlmUnits.toString(),
    })),
    revenueSeries,
    upcomingMilestones,
    activeProjects: activeProjectsRes.rows.map((p) => ({
      id: p.id,
      title: p.title,
      clientName: p.client_name,
      assetCode: p.asset_code,
      status: p.status,
      escrowStatus: p.escrow_status || 'NOT_CREATED',
      totalAmountUnits: p.total_amount_units,
      releasedAmountUnits: p.released_amount_units || '0',
      deadlineAt: p.deadline_at,
      milestoneCount: p.milestone_count,
      releasedMilestones: p.released_milestones,
    })),
    recentTransactions: recentTxRes.rows,
    insights,
  };
}
