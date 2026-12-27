import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../src/common/errors.js';
import {
  ApproveAssistanceRequestInputSchema,
  CreateAssistanceRequestInputSchema,
  GetParticipantInputSchema,
} from '../src/common/schemas.js';
import {
  approveAssistanceRequest,
  createAssistanceRequest,
  getAssistanceRequest,
  listAssistanceRequests,
  recordPayment,
  rejectAssistanceRequest,
} from '../src/services/assistance-request.service.js';
import { resolveActor } from '../src/services/auth.service.js';
import { getFundingSummary, listFundingSources } from '../src/services/funding.service.js';
import { getParticipant, listParticipants } from '../src/services/participant.service.js';
import { createCapturedLogger, createOpContext, createSeededTestDb, type TestDbHandle } from './helpers.js';

function expectAppErrorCode(fn: () => unknown, expectedCode: string): void {
  try {
    fn();
    expect.fail(`Expected AppError(${expectedCode}) to be thrown`);
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe(expectedCode);
  }
}

describe('Authentication, RBAC authorization, and tenant isolation', () => {
  let handle: TestDbHandle;

  beforeEach(() => {
    handle = createSeededTestDb();
  });

  afterEach(() => {
    handle.cleanup();
  });

  it('[SEC-002] fails closed on missing, unknown, and inactive identities', () => {
    const { logger } = createCapturedLogger('silent');

    expectAppErrorCode(() => resolveActor(handle.db, undefined, logger, 'c1'), 'IDENTITY_REQUIRED');
    expectAppErrorCode(() => resolveActor(handle.db, '   ', logger, 'c2'), 'IDENTITY_REQUIRED');
    expectAppErrorCode(() => resolveActor(handle.db, 'does-not-exist', logger, 'c3'), 'UNKNOWN_IDENTITY');
    expectAppErrorCode(() => resolveActor(handle.db, 'inactive-worker-1', logger, 'c4'), 'INACTIVE_IDENTITY');
  });

  it('[SEC-004] enforces role restrictions across create, approve, reject, and payment', () => {
    const { logger } = createCapturedLogger('silent');
    const cw = createOpContext(handle.db, 'case-worker-1', logger);
    const pm = createOpContext(handle.db, 'program-manager-1', logger);
    const fin = createOpContext(handle.db, 'finance-1', logger);

    // Case Worker cannot approve, reject, or record payment
    expectAppErrorCode(() => approveAssistanceRequest(cw, { requestId: 'req-harbor-pending-1' }), 'PERMISSION_DENIED');
    expectAppErrorCode(() => rejectAssistanceRequest(cw, { requestId: 'req-harbor-pending-1' }), 'PERMISSION_DENIED');
    expectAppErrorCode(() => recordPayment(cw, { requestId: 'req-harbor-approved-1' }), 'PERMISSION_DENIED');

    // Program Manager cannot create requests or record payment (Bonterra PDF RBAC)
    expectAppErrorCode(
      () =>
        createAssistanceRequest(pm, {
          participantId: 'part-harbor-1',
          fundingSourceId: 'fund-harbor-rent',
          amount: '50.00',
          purpose: 'Transit pass',
        }),
      'PERMISSION_DENIED',
    );
    expectAppErrorCode(() => recordPayment(pm, { requestId: 'req-harbor-approved-1' }), 'PERMISSION_DENIED');

    // Finance cannot create, approve, or reject
    expectAppErrorCode(
      () =>
        createAssistanceRequest(fin, {
          participantId: 'part-harbor-1',
          fundingSourceId: 'fund-harbor-rent',
          amount: '50.00',
          purpose: 'Transit pass',
        }),
      'PERMISSION_DENIED',
    );
    expectAppErrorCode(() => approveAssistanceRequest(fin, { requestId: 'req-harbor-pending-1' }), 'PERMISSION_DENIED');
    expectAppErrorCode(() => rejectAssistanceRequest(fin, { requestId: 'req-harbor-pending-1' }), 'PERMISSION_DENIED');
  });

  it('[SEC-001] denies cross-tenant access for every relevant read and write operation', () => {
    const { logger } = createCapturedLogger('silent');
    const cw1 = createOpContext(handle.db, 'case-worker-1', logger);
    const pm1 = createOpContext(handle.db, 'program-manager-1', logger);
    const fin1 = createOpContext(handle.db, 'finance-1', logger);

    // List operations return only own nonprofit records
    expect(listParticipants(cw1).participants.every((p) => p.nonprofitId === 'nonprofit-harbor')).toBe(true);
    expect(listFundingSources(cw1).fundingSources.every((f) => f.nonprofitId === 'nonprofit-harbor')).toBe(true);
    expect(listAssistanceRequests(cw1).requests.every((r) => r.nonprofitId === 'nonprofit-harbor')).toBe(true);

    // Direct lookups into Valley Care fail with NOT_FOUND
    expectAppErrorCode(() => getParticipant(cw1, { participantId: 'part-valley-1' }), 'NOT_FOUND');
    expectAppErrorCode(() => getFundingSummary(cw1, { fundingSourceId: 'fund-valley-housing' }), 'NOT_FOUND');
    expectAppErrorCode(() => getAssistanceRequest(cw1, { requestId: 'req-valley-pending-1' }), 'NOT_FOUND');

    // Cross-tenant creation using foreign participant or foreign funding source fails
    expectAppErrorCode(
      () =>
        createAssistanceRequest(cw1, {
          participantId: 'part-valley-1',
          fundingSourceId: 'fund-harbor-rent',
          amount: '100.00',
          purpose: 'Cross-tenant participant test',
        }),
      'NOT_FOUND',
    );
    expectAppErrorCode(
      () =>
        createAssistanceRequest(cw1, {
          participantId: 'part-harbor-1',
          fundingSourceId: 'fund-valley-housing',
          amount: '100.00',
          purpose: 'Cross-tenant fund test',
        }),
      'NOT_FOUND',
    );

    // Cross-tenant mutations fail
    expectAppErrorCode(() => approveAssistanceRequest(pm1, { requestId: 'req-valley-pending-1' }), 'NOT_FOUND');
    expectAppErrorCode(() => rejectAssistanceRequest(pm1, { requestId: 'req-valley-pending-1' }), 'NOT_FOUND');
    expectAppErrorCode(() => recordPayment(fin1, { requestId: 'req-valley-approved-1' }), 'NOT_FOUND');
  });

  it('[SEC-003] rejects spoofed staffId, role, or nonprofitId properties via strict Zod schemas', () => {
    expect(GetParticipantInputSchema.safeParse({ participantId: 'part-harbor-1', nonprofitId: 'nonprofit-valley' }).success).toBe(false);
    expect(ApproveAssistanceRequestInputSchema.safeParse({ requestId: 'req-harbor-pending-1', role: 'PROGRAM_MANAGER' }).success).toBe(false);
    expect(
      CreateAssistanceRequestInputSchema.safeParse({
        participantId: 'part-harbor-1',
        fundingSourceId: 'fund-harbor-rent',
        amount: '100.00',
        purpose: 'Rent',
        staffId: 'program-manager-1',
      }).success,
    ).toBe(false);
  });

  it('[DB-002] enforces composite foreign keys at the SQLite layer against cross-tenant links', () => {
    expect(() =>
      handle.db
        .prepare(
          `INSERT INTO assistance_requests (
             id, nonprofit_id, participant_id, funding_source_id, amount_cents, purpose,
             status, created_by_staff_id, created_at, updated_at
           ) VALUES ('req-bad', 'nonprofit-harbor', 'part-valley-1', 'fund-harbor-rent', 1000, 'Bad link', 'PENDING', 'case-worker-1', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/);

    expect(() =>
      handle.db
        .prepare(
          `INSERT INTO assistance_requests (
             id, nonprofit_id, participant_id, funding_source_id, amount_cents, purpose,
             status, created_by_staff_id, created_at, updated_at
           ) VALUES ('req-bad-2', 'nonprofit-harbor', 'part-harbor-1', 'fund-valley-housing', 1000, 'Bad link', 'PENDING', 'case-worker-1', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/);
  });

  it('[SEC-005] safely parameterizes SQL filter strings containing injection patterns', () => {
    const { logger } = createCapturedLogger('silent');
    const cw1 = createOpContext(handle.db, 'case-worker-1', logger);

    const res = listAssistanceRequests(cw1, { participantId: "' OR '1'='1" });
    expect(res.count).toBe(0);
    expect(res.requests).toEqual([]);
  });
});
