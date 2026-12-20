import { query } from '../db/pool.js';

/**
 * Persist an in-app notification. `client` can be an active pg transaction
 * client so notifications commit atomically with the state change they describe.
 */
export async function createNotification(
  { userId, projectId = null, type, title, body },
  client = null
) {
  if (!userId) return null;
  const runner = client || { query };
  const { rows } = await runner.query(
    `INSERT INTO notifications (user_id, project_id, type, title, body)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [userId, projectId, type, String(title).slice(0, 160), String(body)]
  );
  return rows[0];
}

export async function findUserByWallet(walletAddress) {
  if (!walletAddress) return null;
  const { rows } = await query(
    'SELECT id, wallet_address, username, role FROM users WHERE wallet_address = $1',
    [String(walletAddress).trim().toUpperCase()]
  );
  return rows[0] || null;
}

/**
 * Resolve the registered employer (client) and freelancer for a project.
 * Employers may not have accepted an agreement yet, so client identity can be
 * either client_id or the project's client_wallet_address.
 */
export async function getProjectParties(project) {
  const [freelancerRes, clientRes] = await Promise.all([
    query('SELECT id, wallet_address, username, role FROM users WHERE id = $1', [
      project.freelancer_id,
    ]),
    project.client_id
      ? query('SELECT id, wallet_address, username, role FROM users WHERE id = $1', [
          project.client_id,
        ])
      : query('SELECT id, wallet_address, username, role FROM users WHERE wallet_address = $1', [
          project.client_wallet_address,
        ]),
  ]);
  return {
    freelancer: freelancerRes.rows[0] || null,
    client:
      clientRes.rows[0] ||
      (project.client_id || project.client_wallet_address
        ? {
            id: null,
            wallet_address: project.client_wallet_address,
            username: project.client_name,
            role: 'client',
          }
        : null),
  };
}
