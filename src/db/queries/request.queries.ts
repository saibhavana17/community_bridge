import { formatCentsToDollars } from '../../common/money.js';
import type { AssistanceRequestRecord, RequestStatus } from '../../common/types.js';
import type { DbInstance } from '../connection.js';

interface AssistanceRequestRow {
  id: string;
  nonprofit_id: string;
  participant_id: string;
  funding_source_id: string;
  amount_cents: number;
  purpose: string;
  notes: string | null;
  status: RequestStatus;
  created_by_staff_id: string;
  approved_by_staff_id: string | null;
  approved_at: string | null;
  rejected_by_staff_id: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  paid_by_staff_id: string | null;
  paid_at: string | null;
  payment_reference: string | null;
  created_at: string;
  updated_at: string;
}

function mapRequest(row: AssistanceRequestRow): AssistanceRequestRecord {
  return {
    id: row.id,
    nonprofitId: row.nonprofit_id,
    participantId: row.participant_id,
    fundingSourceId: row.funding_source_id,
    amount: formatCentsToDollars(row.amount_cents),
    amountCents: row.amount_cents,
    currency: 'USD',
    purpose: row.purpose,
    notes: row.notes,
    status: row.status,
    createdByStaffId: row.created_by_staff_id,
    approvedByStaffId: row.approved_by_staff_id,
    approvedAt: row.approved_at,
    rejectedByStaffId: row.rejected_by_staff_id,
    rejectedAt: row.rejected_at,
    rejectionReason: row.rejection_reason,
    paidByStaffId: row.paid_by_staff_id,
    paidAt: row.paid_at,
    paymentReference: row.payment_reference,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface RequestListFilters {
  nonprofitId: string;
  status?: RequestStatus;
  fundingSourceId?: string;
  participantId?: string;
  limit: number;
}

export function listRequestsByNonprofit(
  db: DbInstance,
  filters: RequestListFilters,
): AssistanceRequestRecord[] {
  // Static column predicates only; all user-supplied values are bound parameters.
  const conditions: string[] = ['nonprofit_id = ?'];
  const params: Array<string | number> = [filters.nonprofitId];

  if (filters.status !== undefined) {
    conditions.push('status = ?');
    params.push(filters.status);
  }
  if (filters.fundingSourceId !== undefined) {
    conditions.push('funding_source_id = ?');
    params.push(filters.fundingSourceId);
  }
  if (filters.participantId !== undefined) {
    conditions.push('participant_id = ?');
    params.push(filters.participantId);
  }
  params.push(filters.limit);

  const rows = db
    .prepare<Array<string | number>, AssistanceRequestRow>(
      `SELECT id, nonprofit_id, participant_id, funding_source_id, amount_cents, purpose, notes, status,
              created_by_staff_id, approved_by_staff_id, approved_at, rejected_by_staff_id, rejected_at,
              rejection_reason, paid_by_staff_id, paid_at, payment_reference, created_at, updated_at
       FROM assistance_requests
       WHERE ${conditions.join(' AND ')}
       ORDER BY created_at DESC, id ASC
       LIMIT ?`,
    )
    .all(...params);

  return rows.map(mapRequest);
}

export function findRequestInNonprofit(
  db: DbInstance,
  requestId: string,
  nonprofitId: string,
): AssistanceRequestRecord | undefined {
  const row = db
    .prepare<[string, string], AssistanceRequestRow>(
      `SELECT id, nonprofit_id, participant_id, funding_source_id, amount_cents, purpose, notes, status,
              created_by_staff_id, approved_by_staff_id, approved_at, rejected_by_staff_id, rejected_at,
              rejection_reason, paid_by_staff_id, paid_at, payment_reference, created_at, updated_at
       FROM assistance_requests
       WHERE id = ? AND nonprofit_id = ?`,
    )
    .get(requestId, nonprofitId);

  return row ? mapRequest(row) : undefined;
}

export interface InsertRequestParams {
  id: string;
  nonprofitId: string;
  participantId: string;
  fundingSourceId: string;
  amountCents: number;
  purpose: string;
  notes: string | null;
  createdByStaffId: string;
  createdAt: string;
}

export function insertAssistanceRequest(db: DbInstance, params: InsertRequestParams): void {
  db.prepare(
    `INSERT INTO assistance_requests (
       id, nonprofit_id, participant_id, funding_source_id, amount_cents, purpose, notes,
       status, created_by_staff_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
  ).run(
    params.id,
    params.nonprofitId,
    params.participantId,
    params.fundingSourceId,
    params.amountCents,
    params.purpose,
    params.notes,
    params.createdByStaffId,
    params.createdAt,
    params.createdAt,
  );
}

export function markRequestApproved(
  db: DbInstance,
  params: { requestId: string; nonprofitId: string; staffId: string; approvedAt: string },
): number {
  const result = db
    .prepare(
      `UPDATE assistance_requests
       SET status = 'APPROVED',
           approved_by_staff_id = ?,
           approved_at = ?,
           updated_at = ?
       WHERE id = ? AND nonprofit_id = ? AND status = 'PENDING'`,
    )
    .run(params.staffId, params.approvedAt, params.approvedAt, params.requestId, params.nonprofitId);
  return result.changes;
}

export function markRequestRejected(
  db: DbInstance,
  params: { requestId: string; nonprofitId: string; staffId: string; reason: string | null; rejectedAt: string },
): number {
  const result = db
    .prepare(
      `UPDATE assistance_requests
       SET status = 'REJECTED',
           rejected_by_staff_id = ?,
           rejected_at = ?,
           rejection_reason = ?,
           updated_at = ?
       WHERE id = ? AND nonprofit_id = ? AND status = 'PENDING'`,
    )
    .run(params.staffId, params.rejectedAt, params.reason, params.rejectedAt, params.requestId, params.nonprofitId);
  return result.changes;
}

export function markRequestPaid(
  db: DbInstance,
  params: { requestId: string; nonprofitId: string; staffId: string; paymentReference: string | null; paidAt: string },
): number {
  const result = db
    .prepare(
      `UPDATE assistance_requests
       SET status = 'PAID',
           paid_by_staff_id = ?,
           paid_at = ?,
           payment_reference = ?,
           updated_at = ?
       WHERE id = ? AND nonprofit_id = ? AND status = 'APPROVED'`,
    )
    .run(params.staffId, params.paidAt, params.paymentReference, params.paidAt, params.requestId, params.nonprofitId);
  return result.changes;
}
