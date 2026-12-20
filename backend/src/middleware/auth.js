import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { query } from '../db/pool.js';
import { AppError } from './errorHandler.js';

export async function requireAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      throw new AppError(401, 'Stellar wallet session token required');
    }
    const token = header.slice(7).trim();
    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      throw new AppError(401, 'Invalid or expired session token');
    }
    if (!payload.jti || !payload.sub) {
      throw new AppError(401, 'Invalid session token');
    }

    // Authoritative check: session must be active (not revoked, not expired)
    // and the user's identity is always re-read from PostgreSQL.
    const { rows } = await query(
      `SELECT u.id, u.wallet_address, u.username, u.avatar_url, u.role, u.company, u.created_at, u.updated_at,
              s.jti, s.expires_at AS session_expires_at
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.jti = $1 AND s.user_id = $2 AND s.revoked_at IS NULL AND s.expires_at > NOW()`,
      [payload.jti, payload.sub]
    );
    if (!rows.length) {
      throw new AppError(401, 'Session is no longer valid. Reconnect your Stellar wallet.');
    }
    const row = rows[0];
    const { jti, session_expires_at, ...user } = row;
    req.user = user;
    req.session = { jti, expiresAt: session_expires_at };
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
