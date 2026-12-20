import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getDashboard } from '../services/dashboardService.js';
import { processExpiredReviewWindows } from '../services/reviewWindowService.js';

const router = Router();

router.get('/', requireAuth, async (req, res, next) => {
  try {
    await processExpiredReviewWindows();
    const dashboard = await getDashboard(req.user);
    res.json(dashboard);
  } catch (err) {
    next(err);
  }
});

export default router;
