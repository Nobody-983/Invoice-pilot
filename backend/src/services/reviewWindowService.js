import { query, withTransaction } from '../db/pool.js';
import { createNotification } from './notificationService.js';

/**
 * Detect on-time submissions whose employer review window has expired without
 * employer action. The contract keeps funds locked (an on-time submission can
 * never be refunded), so InvoicePilot does not auto-pay or auto-refund: both
 * parties are notified and the freelancer can open a dispute to freeze funds
 * for resolver mediation. Runs idempotently via review_window_notified_at.
 */
export async function processExpiredReviewWindows() {
  const { rows } = await query(
    `SELECT m.id, m.title, m.project_id, m.review_window_expires_at,
            p.title AS project_title, p.freelancer_id, p.client_id, p.client_wallet_address
     FROM milestones m
     JOIN projects p ON p.id = m.project_id
     WHERE m.status = 'SUBMITTED'
       AND m.review_window_expires_at IS NOT NULL
       AND m.review_window_expires_at < NOW()
       AND m.review_window_notified_at IS NULL
     LIMIT 50`
  );

  let processed = 0;
  for (const m of rows) {
    try {
      await withTransaction(async (client) => {
        const claim = await client.query(
          `UPDATE milestones
           SET review_window_notified_at = NOW(), updated_at = NOW()
           WHERE id = $1 AND review_window_notified_at IS NULL
           RETURNING id`,
          [m.id]
        );
        if (!claim.rows.length) return;

        let clientUserId = m.client_id;
        if (!clientUserId && m.client_wallet_address) {
          const cRes = await client.query(
            'SELECT id FROM users WHERE wallet_address = $1',
            [m.client_wallet_address]
          );
          clientUserId = cRes.rows[0]?.id || null;
        }

        await createNotification(
          {
            userId: m.freelancer_id,
            projectId: m.project_id,
            type: 'REVIEW_WINDOW_EXPIRED',
            title: 'Employer review window expired',
            body: `Your on-time submission for "${m.title}" (${m.project_title}) was not reviewed within the agreed window. Escrow stays locked; you can open a dispute to request resolver mediation.`,
          },
          client
        );
        if (clientUserId) {
          await createNotification(
            {
              userId: clientUserId,
              projectId: m.project_id,
              type: 'REVIEW_WINDOW_EXPIRED',
              title: 'Review window expired',
              body: `The review window for "${m.title}" (${m.project_title}) has expired. Funds remain locked in escrow. Please review the submission or open/await a dispute for resolution.`,
            },
            client
          );
        }
        processed += 1;
      });
    } catch (err) {
      // A single failing milestone must not block dashboard/project requests.
      console.error('[review-window] processing failed:', err.message);
    }
  }
  return processed;
}
