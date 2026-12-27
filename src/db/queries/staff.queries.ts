import type { StaffRole } from '../../common/types.js';
import type { DbInstance } from '../connection.js';

export interface StaffRow {
  id: string;
  nonprofit_id: string;
  role: StaffRole;
  display_name: string;
  is_active: number;
}

export function findStaffById(db: DbInstance, staffId: string): StaffRow | undefined {
  return db
    .prepare<[string], StaffRow>(
      `SELECT id, nonprofit_id, role, display_name, is_active
       FROM staff
       WHERE id = ?`,
    )
    .get(staffId);
}
