import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { query } from '../db/pool.js';
import { AppError } from './errorHandler.js';

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email, role: user.role },
    config.jwtSecret,
    { expiresIn: '7d' }
  );
}

export async function requireAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      throw new AppError(401, 'Authentication token required');
    }
    const token = header.slice(7).trim();
    const payload = jwt.verify(token, config.jwtSecret);

    // Always re-read authoritative user & role from DB; never trust client claims
    const { rows } = await query(
      'SELECT id, name, email, role, company FROM users WHERE id = $1',
      [payload.sub]
    );
    if (!rows.length) {
      throw new AppError(401, 'Invalid or expired session');
    }
    req.user = rows[0];
    next();
  } catch (err) {
    if (err instanceof AppError) return next(err);
    return next(new AppError(401, 'Invalid authentication token'));
  }
}

export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return next(new AppError(403, 'Insufficient permissions for this action'));
    }
    next();
  };
}
