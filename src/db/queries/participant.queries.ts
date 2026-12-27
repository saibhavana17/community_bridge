import type { ParticipantRecord } from '../../common/types.js';
import type { DbInstance } from '../connection.js';

interface ParticipantRow {
  id: string;
  nonprofit_id: string;
  full_name: string;
  email: string;
  phone: string;
  status: 'ACTIVE' | 'INACTIVE';
  created_at: string;
}

function mapParticipant(row: ParticipantRow): ParticipantRecord {
  return {
    id: row.id,
    nonprofitId: row.nonprofit_id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    status: row.status,
    createdAt: row.created_at,
  };
}

export function listParticipantsByNonprofit(
  db: DbInstance,
  nonprofitId: string,
  limit: number,
): ParticipantRecord[] {
  const rows = db
    .prepare<[string, number], ParticipantRow>(
      `SELECT id, nonprofit_id, full_name, email, phone, status, created_at
       FROM participants
       WHERE nonprofit_id = ?
       ORDER BY created_at ASC, id ASC
       LIMIT ?`,
    )
    .all(nonprofitId, limit);

  return rows.map(mapParticipant);
}

export function findParticipantInNonprofit(
  db: DbInstance,
  participantId: string,
  nonprofitId: string,
): ParticipantRecord | undefined {
  const row = db
    .prepare<[string, string], ParticipantRow>(
      `SELECT id, nonprofit_id, full_name, email, phone, status, created_at
       FROM participants
       WHERE id = ? AND nonprofit_id = ?`,
    )
    .get(participantId, nonprofitId);

  return row ? mapParticipant(row) : undefined;
}
