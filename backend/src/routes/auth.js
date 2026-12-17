import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';

const router = Router();

const registerSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  role: z.enum(['freelancer', 'client']).default('freelancer'),
  company: z.string().max(160).optional(),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

router.post('/register', validateBody(registerSchema), async (req, res, next) => {
  try {
    const { name, email, password, role, company } = req.validatedBody;
    const normalizedEmail = email.trim().toLowerCase();

    const existing = await query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
    if (existing.rows.length > 0) {
      throw new AppError(409, 'Email is already registered');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const { rows } = await query(
      `INSERT INTO users (name, email, password_hash, role, company)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, name, email, role, company, created_at`,
      [name.trim(), normalizedEmail, passwordHash, role, company || null]
    );

    const user = rows[0];
    const token = signToken(user);
    res.status(201).json({ token, user });
  } catch (err) {
    next(err);
  }
});

router.post('/login', validateBody(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.validatedBody;
    const normalizedEmail = email.trim().toLowerCase();

    const { rows } = await query(
      'SELECT id, name, email, password_hash, role, company FROM users WHERE email = $1',
      [normalizedEmail]
    );
    if (!rows.length) {
      throw new AppError(401, 'Invalid email or password');
    }

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      throw new AppError(401, 'Invalid email or password');
    }

    const token = signToken(user);
    const { password_hash: _, ...safeUser } = user;
    res.json({ token, user: safeUser });
  } catch (err) {
    next(err);
  }
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const walletsRes = await query(
      'SELECT id, public_key, network, provider, is_primary, verified_at FROM wallets WHERE user_id = $1 ORDER BY created_at DESC',
      [req.user.id]
    );
    res.json({ user: req.user, wallets: walletsRes.rows });
  } catch (err) {
    next(err);
  }
});

export default router;
