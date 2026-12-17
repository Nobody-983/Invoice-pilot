import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const statusFilter = req.query.status;
    const params = [req.user.id];
    let where = '(freelancer_id = $1 OR client_id = $1)';
    if (statusFilter && statusFilter !== 'ALL') {
      params.push(statusFilter);
      where += ` AND status = $2`;
    }

    const { rows } = await query(
      `SELECT * FROM invoices WHERE ${where} ORDER BY issued_at DESC`,
      params
    );
    res.json({ invoices: rows });
  } catch (err) {
    next(err);
  }
});

export default router;
