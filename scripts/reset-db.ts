import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, SCHEMA_SQL_PATH } from '../src/common/config.js';
import { applySchema, type DbInstance, openDatabase } from '../src/db/connection.js';

export function seedDatabase(db: DbInstance): void {
  const seedTime = '2026-12-01T10:00:00.000Z';

  const insertNonprofit = db.prepare(
    `INSERT INTO nonprofits (id, name, slug, created_at) VALUES (?, ?, ?, ?)`,
  );
  const insertStaff = db.prepare(
    `INSERT INTO staff (id, nonprofit_id, role, display_name, email, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertParticipant = db.prepare(
    `INSERT INTO participants (id, nonprofit_id, full_name, email, phone, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertFund = db.prepare(
    `INSERT INTO funding_sources (id, nonprofit_id, name, code, allocation_cents, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertRequest = db.prepare(
    `INSERT INTO assistance_requests (
       id, nonprofit_id, participant_id, funding_source_id, amount_cents, purpose, notes, status,
       created_by_staff_id, approved_by_staff_id, approved_at, rejected_by_staff_id, rejected_at,
       rejection_reason, paid_by_staff_id, paid_at, payment_reference, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertAudit = db.prepare(
    `INSERT INTO audit_logs (
       id, nonprofit_id, actor_staff_id, action, entity_type, entity_id,
       before_state, after_state, correlation_id, created_at
     ) VALUES (?, ?, ?, ?, 'assistance_request', ?, ?, ?, ?, ?)`,
  );

  const tx = db.transaction(() => {
    // Nonprofits
    insertNonprofit.run('nonprofit-harbor', 'Harbor Aid Foundation', 'harbor-aid', seedTime);
    insertNonprofit.run('nonprofit-valley', 'Valley Care Collective', 'valley-care', seedTime);

    // Staff — Harbor Aid
    insertStaff.run('case-worker-1', 'nonprofit-harbor', 'CASE_WORKER', 'Maya Chen', 'maya.chen@harboraid.example', 1, seedTime);
    insertStaff.run('program-manager-1', 'nonprofit-harbor', 'PROGRAM_MANAGER', 'David Morales', 'david.morales@harboraid.example', 1, seedTime);
    insertStaff.run('finance-1', 'nonprofit-harbor', 'FINANCE', 'Priya Patel', 'priya.patel@harboraid.example', 1, seedTime);
    insertStaff.run('inactive-worker-1', 'nonprofit-harbor', 'CASE_WORKER', 'Jordan Lee', 'jordan.lee@harboraid.example', 0, seedTime);

    // Staff — Valley Care
    insertStaff.run('case-worker-2', 'nonprofit-valley', 'CASE_WORKER', 'Sam Rivera', 'sam.rivera@valleycare.example', 1, seedTime);
    insertStaff.run('program-manager-2', 'nonprofit-valley', 'PROGRAM_MANAGER', 'Hannah Kim', 'hannah.kim@valleycare.example', 1, seedTime);
    insertStaff.run('finance-2', 'nonprofit-valley', 'FINANCE', 'Omar Hassan', 'omar.hassan@valleycare.example', 1, seedTime);

    // Participants — Harbor Aid
    insertParticipant.run('part-harbor-1', 'nonprofit-harbor', 'Elena Alvarez', 'elena.alvarez@example.test', '555-0101', 'ACTIVE', seedTime);
    insertParticipant.run('part-harbor-2', 'nonprofit-harbor', 'Marcus Brooks', 'marcus.brooks@example.test', '555-0102', 'ACTIVE', seedTime);
    insertParticipant.run('part-harbor-3', 'nonprofit-harbor', 'Sofia Nguyen', 'sofia.nguyen@example.test', '555-0103', 'ACTIVE', seedTime);

    // Participants — Valley Care
    insertParticipant.run('part-valley-1', 'nonprofit-valley', 'Daniel Ortiz', 'daniel.ortiz@example.test', '555-0201', 'ACTIVE', seedTime);
    insertParticipant.run('part-valley-2', 'nonprofit-valley', 'Grace Okafor', 'grace.okafor@example.test', '555-0202', 'ACTIVE', seedTime);

    // Funding sources — Harbor Aid
    insertFund.run('fund-harbor-rent', 'nonprofit-harbor', 'Emergency Rent & Utilities', 'HRU-2026', 1_000_000, 1, seedTime);
    insertFund.run('fund-harbor-transit', 'nonprofit-harbor', 'Rapid Transit Support', 'HTR-2026', 100_000, 1, seedTime);

    // Funding sources — Valley Care
    insertFund.run('fund-valley-housing', 'nonprofit-valley', 'Valley Housing Stabilization', 'VHS-2026', 500_000, 1, seedTime);

    // Assistance requests — Harbor Aid
    // PAID ($300.00)
    insertRequest.run(
      'req-harbor-paid-1', 'nonprofit-harbor', 'part-harbor-1', 'fund-harbor-rent',
      30_000, 'Emergency electric utility shutoff prevention', 'Verified utility notice', 'PAID',
      'case-worker-1',
      'program-manager-1', '2026-12-02T11:00:00.000Z',
      null, null, null,
      'finance-1', '2026-12-03T15:00:00.000Z', 'SIM-CHK-1001',
      '2026-12-02T09:00:00.000Z', '2026-12-03T15:00:00.000Z',
    );
    insertAudit.run('aud-seed-1', 'nonprofit-harbor', 'case-worker-1', 'CREATE', 'req-harbor-paid-1', null, JSON.stringify({ status: 'PENDING', amountCents: 30_000, fundingSourceId: 'fund-harbor-rent' }), 'seed-req-harbor-paid-1', '2026-12-02T09:00:00.000Z');
    insertAudit.run('aud-seed-2', 'nonprofit-harbor', 'program-manager-1', 'APPROVE', 'req-harbor-paid-1', JSON.stringify({ status: 'PENDING', amountCents: 30_000 }), JSON.stringify({ status: 'APPROVED', amountCents: 30_000 }), 'seed-req-harbor-paid-1', '2026-12-02T11:00:00.000Z');
    insertAudit.run('aud-seed-3', 'nonprofit-harbor', 'finance-1', 'PAY', 'req-harbor-paid-1', JSON.stringify({ status: 'APPROVED', amountCents: 30_000 }), JSON.stringify({ status: 'PAID', amountCents: 30_000, paymentReference: 'SIM-CHK-1001' }), 'seed-req-harbor-paid-1', '2026-12-03T15:00:00.000Z');

    // APPROVED ($1,200.00) — ready for payment
    insertRequest.run(
      'req-harbor-approved-1', 'nonprofit-harbor', 'part-harbor-2', 'fund-harbor-rent',
      120_000, 'December rent arrears assistance', 'Landlord invoice attached', 'APPROVED',
      'case-worker-1',
      'program-manager-1', '2026-12-04T14:00:00.000Z',
      null, null, null,
      null, null, null,
      '2026-12-04T10:00:00.000Z', '2026-12-04T14:00:00.000Z',
    );
    insertAudit.run('aud-seed-4', 'nonprofit-harbor', 'case-worker-1', 'CREATE', 'req-harbor-approved-1', null, JSON.stringify({ status: 'PENDING', amountCents: 120_000, fundingSourceId: 'fund-harbor-rent' }), 'seed-req-harbor-approved-1', '2026-12-04T10:00:00.000Z');
    insertAudit.run('aud-seed-5', 'nonprofit-harbor', 'program-manager-1', 'APPROVE', 'req-harbor-approved-1', JSON.stringify({ status: 'PENDING', amountCents: 120_000 }), JSON.stringify({ status: 'APPROVED', amountCents: 120_000 }), 'seed-req-harbor-approved-1', '2026-12-04T14:00:00.000Z');

    // PENDING ($450.00) — ready to approve or reject
    insertRequest.run(
      'req-harbor-pending-1', 'nonprofit-harbor', 'part-harbor-1', 'fund-harbor-rent',
      45_000, 'Heating gas bill catch-up', 'Winter heating hardship', 'PENDING',
      'case-worker-1',
      null, null, null, null, null, null, null, null,
      '2026-12-05T09:30:00.000Z', '2026-12-05T09:30:00.000Z',
    );
    insertAudit.run('aud-seed-6', 'nonprofit-harbor', 'case-worker-1', 'CREATE', 'req-harbor-pending-1', null, JSON.stringify({ status: 'PENDING', amountCents: 45_000, fundingSourceId: 'fund-harbor-rent' }), 'seed-req-harbor-pending-1', '2026-12-05T09:30:00.000Z');

    // PENDING ($1,500.00) on $1,000.00 fund — demonstrates INSUFFICIENT_FUNDS
    insertRequest.run(
      'req-harbor-pending-over', 'nonprofit-harbor', 'part-harbor-3', 'fund-harbor-transit',
      150_000, 'Emergency vehicle repair for commute', 'Exceeds transit fund allocation', 'PENDING',
      'case-worker-1',
      null, null, null, null, null, null, null, null,
      '2026-12-05T12:00:00.000Z', '2026-12-05T12:00:00.000Z',
    );
    insertAudit.run('aud-seed-7', 'nonprofit-harbor', 'case-worker-1', 'CREATE', 'req-harbor-pending-over', null, JSON.stringify({ status: 'PENDING', amountCents: 150_000, fundingSourceId: 'fund-harbor-transit' }), 'seed-req-harbor-pending-over', '2026-12-05T12:00:00.000Z');

    // REJECTED ($250.00)
    insertRequest.run(
      'req-harbor-rejected-1', 'nonprofit-harbor', 'part-harbor-3', 'fund-harbor-rent',
      25_000, 'Storage unit fee', 'Outside emergency housing criteria', 'REJECTED',
      'case-worker-1',
      null, null,
      'program-manager-1', '2026-12-06T10:00:00.000Z', 'Expense is not eligible under grant rules',
      null, null, null,
      '2026-12-06T08:00:00.000Z', '2026-12-06T10:00:00.000Z',
    );
    insertAudit.run('aud-seed-8', 'nonprofit-harbor', 'case-worker-1', 'CREATE', 'req-harbor-rejected-1', null, JSON.stringify({ status: 'PENDING', amountCents: 25_000, fundingSourceId: 'fund-harbor-rent' }), 'seed-req-harbor-rejected-1', '2026-12-06T08:00:00.000Z');
    insertAudit.run('aud-seed-9', 'nonprofit-harbor', 'program-manager-1', 'REJECT', 'req-harbor-rejected-1', JSON.stringify({ status: 'PENDING', amountCents: 25_000 }), JSON.stringify({ status: 'REJECTED', amountCents: 25_000, hasReason: true }), 'seed-req-harbor-rejected-1', '2026-12-06T10:00:00.000Z');

    // Assistance requests — Valley Care
    insertRequest.run(
      'req-valley-pending-1', 'nonprofit-valley', 'part-valley-1', 'fund-valley-housing',
      60_000, 'Security deposit emergency bridge', null, 'PENDING',
      'case-worker-2',
      null, null, null, null, null, null, null, null,
      '2026-12-07T09:00:00.000Z', '2026-12-07T09:00:00.000Z',
    );
    insertAudit.run('aud-seed-10', 'nonprofit-valley', 'case-worker-2', 'CREATE', 'req-valley-pending-1', null, JSON.stringify({ status: 'PENDING', amountCents: 60_000, fundingSourceId: 'fund-valley-housing' }), 'seed-req-valley-pending-1', '2026-12-07T09:00:00.000Z');

    insertRequest.run(
      'req-valley-approved-1', 'nonprofit-valley', 'part-valley-2', 'fund-valley-housing',
      40_000, 'Temporary motel lodging voucher', 'Approved for 3 nights', 'APPROVED',
      'case-worker-2',
      'program-manager-2', '2026-12-07T16:00:00.000Z',
      null, null, null,
      null, null, null,
      '2026-12-07T11:00:00.000Z', '2026-12-07T16:00:00.000Z',
    );
    insertAudit.run('aud-seed-11', 'nonprofit-valley', 'case-worker-2', 'CREATE', 'req-valley-approved-1', null, JSON.stringify({ status: 'PENDING', amountCents: 40_000, fundingSourceId: 'fund-valley-housing' }), 'seed-req-valley-approved-1', '2026-12-07T11:00:00.000Z');
    insertAudit.run('aud-seed-12', 'nonprofit-valley', 'program-manager-2', 'APPROVE', 'req-valley-approved-1', JSON.stringify({ status: 'PENDING', amountCents: 40_000 }), JSON.stringify({ status: 'APPROVED', amountCents: 40_000 }), 'seed-req-valley-approved-1', '2026-12-07T16:00:00.000Z');
  });

  tx.immediate();
}

export function resetDatabaseFile(databasePath: string, busyTimeoutMs = 5000): void {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${databasePath}${suffix}`;
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
    }
  }

  const db = openDatabase({ databasePath, busyTimeoutMs });
  try {
    applySchema(db, SCHEMA_SQL_PATH);
    seedDatabase(db);
  } finally {
    db.close();
  }
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  const config = loadConfig();
  resetDatabaseFile(config.databasePath, config.busyTimeoutMs);
  console.log(`Database reset and seeded: ${config.databasePath}`);
  console.log('Seeded nonprofits: nonprofit-harbor (Harbor Aid Foundation), nonprofit-valley (Valley Care Collective)');
  console.log('Fixture staff IDs: case-worker-1, program-manager-1, finance-1, inactive-worker-1, case-worker-2, program-manager-2, finance-2');
}
