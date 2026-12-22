import { query } from '../../db/pool.js';
import { AppError } from '../../middleware/errorHandler.js';

/**
 * Same read-access rule as GET /api/projects/:id: the freelancer, the linked
 * client user, the client wallet address, or platform resolver/admin roles.
 */
export function canAccessProject(project, user) {
  if (!project || !user) return false;
  if (user.role === 'resolver' || user.role === 'admin') return true;
  return (
    project.freelancer_id === user.id ||
    project.client_id === user.id ||
    project.client_wallet_address === user.wallet_address
  );
}

/**
 * Loads a project row and enforces read authorization. Used by read-only AI
 * routes before any project data is sent to a provider.
 */
export async function getAuthorizedProject(projectId, user) {
  const { rows } = await query('SELECT * FROM projects WHERE id = $1', [projectId]);
  if (!rows.length) throw new AppError(404, 'Project not found');
  const project = rows[0];
  if (!canAccessProject(project, user)) {
    throw new AppError(403, 'Access denied to this project');
  }
  return project;
}
