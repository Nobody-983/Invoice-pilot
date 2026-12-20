import { Router } from 'express';
import { query } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';

const router = Router();

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const unreadOnly = req.query.unreadOnly === '1' || req.query.unreadOnly === 'true';
    const { rows } = await query(
      `SELECT n.*, p.title AS project_title
       FROM notifications n
       LEFT JOIN projects p ON p.id = n.project_id
       WHERE n.user_id = $1 ${unreadOnly ? 'AND n.read_at IS NULL' : ''}
       ORDER BY n.created_at DESC
       LIMIT 100`,
      [req.user.id]
    );
    const countRes = await query(
      'SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = $1 AND read_at IS NULL',
      [req.user.id]
    );
    res.json({
      notifications: rows,
      unreadCount: countRes.rows[0].count,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/read', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await query(
      `UPDATE notifications SET read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND user_id = $2
       RETURNING *`,
      [req.params.id, req.user.id]
    );
    if (!rows.length) throw new AppError(404, 'Notification not found');
    res.json({ notification: rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post('/read-all', requireAuth, async (req, res, next) => {
  try {
    await query(
      'UPDATE notifications SET read_at = NOW() WHERE user_id = $1 AND read_at IS NULL',
      [req.user.id]
    );
    res.json({ read: true });
  } catch (err) {
    next(err);
  }
});

export default router;
