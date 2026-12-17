import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getFinancialOverview } from '../services/analyticsService.js';

const router = Router();

router.get('/overview', requireAuth, async (req, res, next) => {
  try {
    const data = await getFinancialOverview(req.user);
    res.json(data);
  } catch (err) {
    next(err);
  }
});

export default router;
