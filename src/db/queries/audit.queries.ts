import crypto from 'node:crypto';
import type { AuditAction } from '../../common/types.js';
import type { DbInstance } from '../connection.js';

export interface InsertAuditLogParams {
  nonprofitId: string;
  actorStaffId: string;
  action: AuditAction;
  entityId: string;
  beforeState: Record<string, unknown> | null;
  afterState: Record<string, unknown>;
  correlationId: string;
  createdAt: string;
}

export function insertAuditLog(db: DbInstance, params: InsertAuditLogParams): void {
  const auditId = `aud_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO audit_logs (
       id, nonprofit_id, actor_staff_id, action, entity_type, entity_id,
       before_state, after_state, correlation_id, created_at
     ) VALUES (?, ?, ?, ?, 'assistance_request', ?, ?, ?, ?, ?)`,
  ).run(
    auditId,
    params.nonprofitId,
    params.actorStaffId,
    params.action,
    params.entityId,
    params.beforeState ? JSON.stringify(params.beforeState) : null,
    JSON.stringify(params.afterState),
    params.correlationId,
    params.createdAt,
  );
}
