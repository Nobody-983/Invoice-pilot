import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { query, withTransaction } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { AppError, validateBody } from '../middleware/errorHandler.js';
import { createNotification } from '../services/notificationService.js';

const router = Router();

const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many messages. Please slow down.' },
});

function pairKeyFor(walletA, walletB) {
  return [walletA, walletB].sort().join('|');
}

function otherWalletFor(conversation, userWallet) {
  return conversation.participant_a_wallet === userWallet
    ? conversation.participant_b_wallet
    : conversation.participant_a_wallet;
}

async function loadConversationForUser(conversationId, user) {
  const { rows } = await query(
    `SELECT c.*, 
            COALESCE(ua.username, 'Employer') AS a_username,
            COALESCE(ub.username, 'Freelancer') AS b_username,
            ua.role AS a_role, ub.role AS b_role
     FROM conversations c
     LEFT JOIN users ua ON ua.wallet_address = c.participant_a_wallet
     LEFT JOIN users ub ON ub.wallet_address = c.participant_b_wallet
     WHERE c.id = $1`,
    [conversationId]
  );
  if (!rows.length) throw new AppError(404, 'Conversation not found');
  const conv = rows[0];
  const isParticipant =
    conv.participant_a_wallet === user.wallet_address ||
    conv.participant_b_wallet === user.wallet_address;
  if (!isParticipant) throw new AppError(403, 'Access denied to this conversation');
  return conv;
}

function formatConversationRow(row, userWallet) {
  const other =
    row.participant_a_wallet === userWallet
      ? {
          wallet: row.participant_b_wallet,
          username: row.b_username || 'Freelancer',
          role: row.b_role || 'freelancer',
        }
      : {
          wallet: row.participant_a_wallet,
          username: row.a_username || 'Employer',
          role: row.a_role || 'client',
        };
  return {
    id: row.id,
    pairKey: row.pair_key,
    other,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastMessage: row.last_message || null,
    lastMessageAt: row.last_message_at || null,
    unreadCount: Number(row.unread_count || 0),
  };
}

/**
 * GET /api/conversations
 * One shared conversation per employer/freelancer wallet pair.
 */
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const wallet = req.user.wallet_address;
    const { rows } = await query(
      `SELECT c.*,
              COALESCE(ua.username, 'Employer') AS a_username,
              COALESCE(ub.username, 'Freelancer') AS b_username,
              ua.role AS a_role, ub.role AS b_role,
              lm.body AS last_message,
              lm.created_at AS last_message_at,
              (SELECT COUNT(*)::int FROM messages m
               WHERE m.conversation_id = c.id AND m.read_at IS NULL
                 AND m.sender_wallet <> $1) AS unread_count
       FROM conversations c
       LEFT JOIN users ua ON ua.wallet_address = c.participant_a_wallet
       LEFT JOIN users ub ON ub.wallet_address = c.participant_b_wallet
       LEFT JOIN LATERAL (
         SELECT body, created_at FROM messages
         WHERE conversation_id = c.id
         ORDER BY created_at DESC LIMIT 1
       ) lm ON TRUE
       WHERE c.participant_a_wallet = $1 OR c.participant_b_wallet = $1
       ORDER BY COALESCE(lm.created_at, c.updated_at) DESC`,
      [wallet]
    );
    res.json({
      conversations: rows.map((r) => formatConversationRow(r, wallet)),
      totalUnread: rows.reduce((sum, r) => sum + Number(r.unread_count || 0), 0),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/conversations
 * Find or create the single conversation between the employer and freelancer
 * of a shared project. Idempotent by sorted wallet pair.
 */
router.post(
  '/',
  requireAuth,
  validateBody(z.object({ projectId: z.string().uuid() })),
  async (req, res, next) => {
    try {
      const { rows } = await query(
        `SELECT p.*, fu.wallet_address AS freelancer_wallet
         FROM projects p
         JOIN users fu ON fu.id = p.freelancer_id
         WHERE p.id = $1`,
        [req.validatedBody.projectId]
      );
      if (!rows.length) throw new AppError(404, 'Project not found');
      const p = rows[0];
      const isParty =
        p.freelancer_id === req.user.id ||
        p.client_id === req.user.id ||
        p.client_wallet_address === req.user.wallet_address;
      if (!isParty) throw new AppError(403, 'Only project participants can start a conversation');

      const walletA = p.freelancer_wallet.trim().toUpperCase();
      const walletB = p.client_wallet_address.trim().toUpperCase();
      if (walletA === walletB) {
        throw new AppError(400, 'Employer and freelancer wallets must be different');
      }
      const pairKey = pairKeyFor(walletA, walletB);

      const conv = await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO conversations (pair_key, participant_a_wallet, participant_b_wallet)
           VALUES ($1, $2, $3)
           ON CONFLICT (pair_key) DO NOTHING`,
          [pairKey, walletA, walletB]
        );
        const convRes = await client.query(
          `SELECT c.*,
                  COALESCE(ua.username, 'Employer') AS a_username,
                  COALESCE(ub.username, 'Freelancer') AS b_username,
                  ua.role AS a_role, ub.role AS b_role
           FROM conversations c
           LEFT JOIN users ua ON ua.wallet_address = c.participant_a_wallet
           LEFT JOIN users ub ON ub.wallet_address = c.participant_b_wallet
           WHERE c.pair_key = $1`,
          [pairKey]
        );
        return convRes.rows[0];
      });

      res.status(200).json({ conversation: formatConversationRow(conv, req.user.wallet_address) });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/conversations/:id/messages
 * Returns message history and marks incoming messages as read for this user.
 */
router.get('/:id/messages', requireAuth, async (req, res, next) => {
  try {
    const conv = await loadConversationForUser(req.params.id, req.user);
    const otherWallet = otherWalletFor(conv, req.user.wallet_address);

    await query(
      `UPDATE messages SET read_at = NOW()
       WHERE conversation_id = $1 AND sender_wallet <> $2 AND read_at IS NULL`,
      [conv.id, req.user.wallet_address]
    );

    const { rows } = await query(
      `SELECT m.*, u.username AS sender_username, u.role AS sender_role
       FROM messages m
       LEFT JOIN users u ON u.id = m.sender_id
       WHERE m.conversation_id = $1
       ORDER BY m.created_at ASC
       LIMIT 500`,
      [conv.id]
    );

    res.json({
      conversation: {
        ...formatConversationRow({ ...conv, unread_count: 0 }, req.user.wallet_address),
        otherWallet,
      },
      messages: rows.map((m) => ({
        id: m.id,
        conversationId: m.conversation_id,
        senderId: m.sender_id,
        senderWallet: m.sender_wallet,
        senderName: m.sender_username || (m.sender_role === 'client' ? 'Employer' : 'Freelancer'),
        body: m.body,
        readAt: m.read_at,
        createdAt: m.created_at,
        mine: m.sender_wallet === req.user.wallet_address,
      })),
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/conversations/:id/read
 */
router.post('/:id/read', requireAuth, async (req, res, next) => {
  try {
    const conv = await loadConversationForUser(req.params.id, req.user);
    await query(
      `UPDATE messages SET read_at = NOW()
       WHERE conversation_id = $1 AND sender_wallet <> $2 AND read_at IS NULL`,
      [conv.id, req.user.wallet_address]
    );
    res.json({ read: true });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/conversations/:id/messages
 */
router.post(
  '/:id/messages',
  requireAuth,
  messageLimiter,
  validateBody(z.object({ body: z.string().trim().min(1).max(4000) })),
  async (req, res, next) => {
    try {
      const conv = await loadConversationForUser(req.params.id, req.user);
      const otherWallet = otherWalletFor(conv, req.user.wallet_address);

      const message = await withTransaction(async (client) => {
        const ins = await client.query(
          `INSERT INTO messages (conversation_id, sender_id, sender_wallet, body)
           VALUES ($1, $2, $3, $4)
           RETURNING *`,
          [conv.id, req.user.id, req.user.wallet_address, req.validatedBody.body]
        );
        await client.query(
          `UPDATE conversations SET updated_at = NOW() WHERE id = $1`,
          [conv.id]
        );

        const recipientRes = await client.query(
          'SELECT id FROM users WHERE wallet_address = $1',
          [otherWallet]
        );
        const recipientId = recipientRes.rows[0]?.id || null;
        if (recipientId) {
          await createNotification(
            {
              userId: recipientId,
              projectId: null,
              type: 'NEW_MESSAGE',
              title: `New message from ${req.user.username || 'InvoicePilot user'}`,
              body: req.validatedBody.body.slice(0, 300),
            },
            client
          );
        }
        return ins.rows[0];
      });

      res.status(201).json({
        message: {
          id: message.id,
          conversationId: message.conversation_id,
          senderId: message.sender_id,
          senderWallet: message.sender_wallet,
          senderName: req.user.username || 'You',
          body: message.body,
          readAt: message.read_at,
          createdAt: message.created_at,
          mine: true,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
