import { query } from '../db/pool.js';

const STROOPS_PER_UNIT = 10_000_000n;

function formatWholeDollars(units) {
  return (BigInt(units) / STROOPS_PER_UNIT).toLocaleString('en-US');
}

export async function getFinancialOverview(user) {
  const isClient = user.role === 'client';
  const userCol = isClient ? 'p.client_id' : 'p.freelancer_id';

  // 1. Confirmed released payments from verified blockchain transactions (never fabricate)
  const releasedRes = await query(
    `SELECT COALESCE(SUM(t.amount_units), 0) AS total, t.asset_code, BOOL_OR(t.is_demo) AS has_demo
     FROM transactions t
     JOIN projects p ON p.id = t.project_id
     WHERE (${userCol} = $1 OR p.client_email = $2)
       AND t.tx_type IN ('RELEASE_MILESTONE', 'RESOLVE_DISPUTE')
       AND t.status = 'CONFIRMED'
     GROUP BY t.asset_code`,
    [user.id, user.email]
  );

  let releasedUsdcUnits = 0n;
  let releasedXlmUnits = 0n;
  for (const row of releasedRes.rows) {
    if (row.asset_code === 'USDC') releasedUsdcUnits += BigInt(row.total);
    if (row.asset_code === 'XLM') releasedXlmUnits += BigInt(row.total);
  }

  // 2. Active secured escrow funds
  const escrowsRes = await query(
    `SELECT e.asset_code, e.total_amount_units, e.released_amount_units, e.refunded_amount_units, e.status, e.is_demo
     FROM escrows e
     JOIN projects p ON p.id = e.project_id
     WHERE (${userCol} = $1 OR p.client_email = $2)
       AND e.status IN ('FUNDED', 'IN_PROGRESS', 'SUBMITTED', 'REVISION_REQUESTED', 'DISPUTED')`,
    [user.id, user.email]
  );

  let securedUsdcUnits = 0n;
  let securedXlmUnits = 0n;
  for (const row of escrowsRes.rows) {
    const remaining =
      BigInt(row.total_amount_units) -
      BigInt(row.released_amount_units) -
      BigInt(row.refunded_amount_units);
    if (remaining > 0n) {
      if (row.asset_code === 'USDC') securedUsdcUnits += remaining;
      if (row.asset_code === 'XLM') securedXlmUnits += remaining;
    }
  }

  // 3. Milestones awaiting approval & next expected payout
  const milestonesRes = await query(
    `SELECT m.amount_units, m.status, m.due_at, p.asset_code
     FROM milestones m
     JOIN projects p ON p.id = m.project_id
     WHERE (${userCol} = $1 OR p.client_email = $2)
     ORDER BY m.due_at ASC`,
    [user.id, user.email]
  );

  let awaitingApprovalUsdcUnits = 0n;
  let nextExpectedUsdcUnits = 0n;
  let approvedUninvoicedCount = 0;

  for (const m of milestonesRes.rows) {
    const amt = BigInt(m.amount_units);
    if (m.asset_code === 'USDC') {
      if (m.status === 'SUBMITTED') awaitingApprovalUsdcUnits += amt;
      if (['IN_PROGRESS', 'SUBMITTED'].includes(m.status) && nextExpectedUsdcUnits === 0n) {
        nextExpectedUsdcUnits = amt;
      }
    }
    if (m.status === 'APPROVED') approvedUninvoicedCount += 1;
  }

  // 4. Invoices summary
  const invoicesRes = await query(
    `SELECT status, asset_code, amount_units
     FROM invoices
     WHERE freelancer_id = $1 OR client_id = $1`,
    [user.id]
  );

  let outstandingUsdcUnits = 0n;
  let overdueCount = 0;
  for (const inv of invoicesRes.rows) {
    if (inv.status !== 'PAID' && inv.asset_code === 'USDC') {
      outstandingUsdcUnits += BigInt(inv.amount_units);
    }
    if (inv.status === 'OVERDUE') overdueCount += 1;
  }

  // 5. Recent verified transactions
  const recentTxRes = await query(
    `SELECT t.id, t.tx_hash, t.tx_type, t.asset_code, t.amount_units, t.status, t.confirmed_at, t.is_demo, p.title AS project_title
     FROM transactions t
     JOIN projects p ON p.id = t.project_id
     WHERE (${userCol} = $1 OR p.client_email = $2)
     ORDER BY t.created_at DESC
     LIMIT 10`,
    [user.id, user.email]
  );

  // Rule-based intelligent insights
  const insights = [];
  if (securedUsdcUnits > 0n) {
    insights.push({
      id: 'secured_usdc',
      tone: 'emerald',
      text: `You have $${formatWholeDollars(securedUsdcUnits)} secured in active USDC project escrows.`,
    });
  }
  if (awaitingApprovalUsdcUnits > 0n) {
    insights.push({
      id: 'awaiting_approval',
      tone: 'amber',
      text: `You have $${formatWholeDollars(awaitingApprovalUsdcUnits)} awaiting client milestone approval.`,
    });
  }
  if (nextExpectedUsdcUnits > 0n) {
    insights.push({
      id: 'next_expected',
      tone: 'stellar',
      text: `Your next expected USDC payment is $${formatWholeDollars(nextExpectedUsdcUnits)}.`,
    });
  }
  if (overdueCount > 0) {
    insights.push({
      id: 'overdue_invoices',
      tone: 'rose',
      text: `${overdueCount} invoice${overdueCount > 1 ? 's are' : ' is'} overdue.`,
    });
  }
  if (approvedUninvoicedCount > 0) {
    insights.push({
      id: 'uninvoiced',
      tone: 'amber',
      text: `You have ${approvedUninvoicedCount} completed milestone(s) not yet invoiced.`,
    });
  }

  return {
    metrics: {
      releasedUsdcUnits: releasedUsdcUnits.toString(),
      releasedXlmUnits: releasedXlmUnits.toString(),
      securedUsdcUnits: securedUsdcUnits.toString(),
      securedXlmUnits: securedXlmUnits.toString(),
      awaitingApprovalUsdcUnits: awaitingApprovalUsdcUnits.toString(),
      nextExpectedUsdcUnits: nextExpectedUsdcUnits.toString(),
      outstandingUsdcUnits: outstandingUsdcUnits.toString(),
      overdueCount,
      approvedUninvoicedCount,
    },
    insights,
    recentTransactions: recentTxRes.rows,
  };
}
