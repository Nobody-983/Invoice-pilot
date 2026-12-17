import { query } from '../db/pool.js';

export async function idempotencyMiddleware(req, res, next) {
  const key = req.headers['idempotency-key'];
  if (!key || !req.user?.id) return next();

  const endpoint = `${req.method}:${req.baseUrl}${req.path}`;
  try {
    const existing = await query(
      'SELECT response_status, response_body FROM idempotency_keys WHERE key = $1 AND user_id = $2',
      [String(key), req.user.id]
    );
    if (existing.rows.length > 0) {
      const cached = existing.rows[0];
      return res.status(cached.response_status).json(cached.response_body);
    }

    const originalJson = res.json.bind(res);
    res.json = (body) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        query(
          `INSERT INTO idempotency_keys (key, user_id, endpoint, response_status, response_body)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (key) DO NOTHING`,
          [String(key), req.user.id, endpoint, res.statusCode, JSON.stringify(body)]
        ).catch((e) => console.error('[Idempotency save failed]', e.message));
      }
      return originalJson(body);
    };

    next();
  } catch (err) {
    next(err);
  }
}
