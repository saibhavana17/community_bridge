import { AppError } from '../common/errors.js';
import { type AppLogger, logEvent } from '../common/logger.js';
import type { AuthenticatedActor, StaffRole } from '../common/types.js';
import type { DbInstance } from '../db/connection.js';
import { findStaffById } from '../db/queries/staff.queries.js';

/**
 * Resolves the trusted actor identity from MCP_ACTOR_ID against the staff table.
 * Fails closed on missing, unknown, or inactive staff records.
 */
export function resolveActor(
  db: DbInstance,
  actorId: string | undefined,
  logger: AppLogger,
  correlationId: string,
  toolName?: string,
): AuthenticatedActor {
  if (!actorId || actorId.trim().length === 0) {
    logEvent(logger, 'warn', 'authorization.denied', {
      correlationId,
      toolName,
      outcome: 'denied',
      errorCode: 'IDENTITY_REQUIRED',
      reason: 'missing_actor_identity',
    });
    throw new AppError('IDENTITY_REQUIRED', 'Authenticated staff identity (MCP_ACTOR_ID) is required.');
  }

  const trimmedId = actorId.trim();
  const row = findStaffById(db, trimmedId);

  if (!row) {
    logEvent(logger, 'warn', 'authorization.denied', {
      correlationId,
      toolName,
      staffId: trimmedId,
      outcome: 'denied',
      errorCode: 'UNKNOWN_IDENTITY',
      reason: 'unknown_actor_identity',
    });
    throw new AppError('UNKNOWN_IDENTITY', 'Configured staff identity was not found.');
  }

  if (row.is_active !== 1) {
    logEvent(logger, 'warn', 'authorization.denied', {
      correlationId,
      toolName,
      staffId: row.id,
      nonprofitId: row.nonprofit_id,
      role: row.role,
      outcome: 'denied',
      errorCode: 'INACTIVE_IDENTITY',
      reason: 'inactive_staff_account',
    });
    throw new AppError('INACTIVE_IDENTITY', 'Configured staff identity is inactive.');
  }

  const actor: AuthenticatedActor = {
    staffId: row.id,
    nonprofitId: row.nonprofit_id,
    role: row.role,
    displayName: row.display_name,
  };

  logEvent(logger, 'info', 'identity.resolved', {
    correlationId,
    toolName,
    staffId: actor.staffId,
    nonprofitId: actor.nonprofitId,
    role: actor.role,
    outcome: 'success',
  });

  return actor;
}

/**
 * Explicitly enforces RBAC role permissions for an operation.
 */
export function requireRole(
  actor: AuthenticatedActor,
  allowedRoles: readonly StaffRole[],
  operation: string,
  logger: AppLogger,
  correlationId: string,
  toolName?: string,
): void {
  if (!allowedRoles.includes(actor.role)) {
    logEvent(logger, 'warn', 'authorization.denied', {
      correlationId,
      toolName,
      operation,
      staffId: actor.staffId,
      nonprofitId: actor.nonprofitId,
      role: actor.role,
      outcome: 'denied',
      errorCode: 'PERMISSION_DENIED',
      reason: `role_not_permitted_for_${operation}`,
    });
    throw new AppError(
      'PERMISSION_DENIED',
      `Role ${actor.role} is not authorized to perform ${operation}.`,
    );
  }
}
