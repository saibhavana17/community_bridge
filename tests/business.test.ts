import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../src/common/errors.js';
import {
  approveAssistanceRequest,
  createAssistanceRequest,
  recordPayment,
  rejectAssistanceRequest,
} from '../src/services/assistance-request.service.js';
import { getFundingSummary } from '../src/services/funding.service.js';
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

describe('Business rules, lifecycle transitions, and financial integrity', () => {
  let handle: TestDbHandle;

  beforeEach(() => {
    handle = createSeededTestDb();
  });

  afterEach(() => {
    handle.cleanup();
  });

  it('[DB-001] [DB-003] [FR-006] seeds two nonprofits with derived funding and no mutable balance columns', () => {
    const columns = handle.db
      .prepare<[], { name: string }>(`PRAGMA table_info(funding_sources)`)
      .all()
      .map((c) => c.name);
    expect(columns).not.toContain('committed_cents');
    expect(columns).not.toContain('paid_cents');
    expect(columns).not.toContain('available_cents');

    const { logger } = createCapturedLogger('silent');
    const harborSummary = getFundingSummary(createOpContext(handle.db, 'case-worker-1', logger), {
      fundingSourceId: 'fund-harbor-rent',
    }).summary;
    expect(harborSummary.allocationAmount).toBe('10000.00');
    expect(harborSummary.committedAmount).toBe('1200.00');
    expect(harborSummary.paidAmount).toBe('300.00');
    expect(harborSummary.availableAmount).toBe('8500.00');
    expect(harborSummary.invariantValid).toBe(true);

    const valleySummary = getFundingSummary(createOpContext(handle.db, 'case-worker-2', logger), {
      fundingSourceId: 'fund-valley-housing',
    }).summary;
    expect(valleySummary.allocationAmount).toBe('5000.00');
    expect(valleySummary.committedAmount).toBe('400.00');
    expect(valleySummary.paidAmount).toBe('0.00');
    expect(valleySummary.availableAmount).toBe('4600.00');
    expect(valleySummary.invariantValid).toBe(true);
  });

  it('[BR-001] [FR-002] [BR-008] creates a PENDING request without reserving funds and writes CREATE audit', () => {
    const { logger } = createCapturedLogger('silent');
    const ctx = createOpContext(handle.db, 'case-worker-1', logger, 'corr-create-1', 'create_assistance_request');

    const before = getFundingSummary(ctx, { fundingSourceId: 'fund-harbor-rent' }).summary;
    const created = createAssistanceRequest(ctx, {
      participantId: 'part-harbor-1',
      fundingSourceId: 'fund-harbor-rent',
      amount: '250.75',
      purpose: 'Emergency water bill payment',
      notes: 'Verified notice',
    });

    expect(created.request.status).toBe('PENDING');
    expect(created.request.amount).toBe('250.75');
    expect(created.request.amountCents).toBe(25075);
    expect(created.fundingSummary.committedCents).toBe(before.committedCents);
    expect(created.fundingSummary.paidCents).toBe(before.paidCents);
    expect(created.fundingSummary.availableCents).toBe(before.availableCents);
    expect(created.fundingSummary.invariantValid).toBe(true);

    const audit = handle.db
      .prepare<[string], { action: string; correlation_id: string }>(
        `SELECT action, correlation_id FROM audit_logs WHERE entity_id = ?`,
      )
      .get(created.request.id);
    expect(audit).toEqual({ action: 'CREATE', correlation_id: 'corr-create-1' });
  });

  it('[FR-001] [MCP-003] rejects invalid amounts when creating a request', () => {
    const { logger } = createCapturedLogger('silent');
    const ctx = createOpContext(handle.db, 'case-worker-1', logger);

    for (const amount of ['0', '0.00', '-10.00', '100.999', 'abc']) {
      expectAppErrorCode(
        () =>
          createAssistanceRequest(ctx, {
            participantId: 'part-harbor-1',
            fundingSourceId: 'fund-harbor-rent',
            amount,
            purpose: 'Rent',
          }),
        'INVALID_INPUT',
      );
    }
  });

  it('[BR-002] [BR-004] [BR-006] [BR-008] [FR-003] [FR-005] approves then pays a request while preserving exact invariant', () => {
    const { logger } = createCapturedLogger('silent');
    const cwCtx = createOpContext(handle.db, 'case-worker-1', logger, 'corr-cw');
    const pmCtx = createOpContext(handle.db, 'program-manager-1', logger, 'corr-pm');
    const finCtx = createOpContext(handle.db, 'finance-1', logger, 'corr-fin');

    const start = getFundingSummary(cwCtx, { fundingSourceId: 'fund-harbor-transit' }).summary;
    expect(start.availableAmount).toBe('1000.00');

    const created = createAssistanceRequest(cwCtx, {
      participantId: 'part-harbor-1',
      fundingSourceId: 'fund-harbor-transit',
      amount: '300.00',
      purpose: 'Monthly bus pass',
    });
    expect(created.fundingSummary.availableAmount).toBe('1000.00');

    const approved = approveAssistanceRequest(pmCtx, { requestId: created.request.id });
    expect(approved.request.status).toBe('APPROVED');
    expect(approved.request.approvedByStaffId).toBe('program-manager-1');
    expect(approved.fundingSummary.committedAmount).toBe('300.00');
    expect(approved.fundingSummary.paidAmount).toBe('0.00');
    expect(approved.fundingSummary.availableAmount).toBe('700.00');
    expect(approved.fundingSummary.invariantValid).toBe(true);

    const paid = recordPayment(finCtx, {
      requestId: created.request.id,
      paymentReference: 'SIM-REF-9001',
    });
    expect(paid.request.status).toBe('PAID');
    expect(paid.request.paidByStaffId).toBe('finance-1');
    expect(paid.request.paymentReference).toBe('SIM-REF-9001');
    expect(paid.fundingSummary.committedAmount).toBe('0.00');
    expect(paid.fundingSummary.paidAmount).toBe('300.00');
    expect(paid.fundingSummary.availableAmount).toBe('700.00');
    expect(paid.fundingSummary.invariantValid).toBe(true);
  });

  it('[BR-005] [FR-004] rejects a PENDING request without affecting funding totals', () => {
    const { logger } = createCapturedLogger('silent');
    const pmCtx = createOpContext(handle.db, 'program-manager-1', logger, 'corr-rej-1');

    const before = getFundingSummary(pmCtx, { fundingSourceId: 'fund-harbor-rent' }).summary;
    const rejected = rejectAssistanceRequest(pmCtx, {
      requestId: 'req-harbor-pending-1',
      reason: 'Missing landlord documentation',
    });

    expect(rejected.request.status).toBe('REJECTED');
    expect(rejected.request.rejectedByStaffId).toBe('program-manager-1');
    expect(rejected.fundingSummary.committedCents).toBe(before.committedCents);
    expect(rejected.fundingSummary.paidCents).toBe(before.paidCents);
    expect(rejected.fundingSummary.availableCents).toBe(before.availableCents);
  });

  it('[BR-004] [MCP-003] fails approval with INSUFFICIENT_FUNDS and leaves state and audit unchanged', () => {
    const { logger } = createCapturedLogger('silent');
    const pmCtx = createOpContext(handle.db, 'program-manager-1', logger, 'corr-over-1');

    const auditCountBefore = handle.db
      .prepare<[], { c: number }>(`SELECT COUNT(*) AS c FROM audit_logs WHERE entity_id = 'req-harbor-pending-over'`)
      .get()?.c;

    expectAppErrorCode(
      () => approveAssistanceRequest(pmCtx, { requestId: 'req-harbor-pending-over' }),
      'INSUFFICIENT_FUNDS',
    );

    const status = handle.db
      .prepare<[], { status: string }>(`SELECT status FROM assistance_requests WHERE id = 'req-harbor-pending-over'`)
      .get()?.status;
    expect(status).toBe('PENDING');

    const auditCountAfter = handle.db
      .prepare<[], { c: number }>(`SELECT COUNT(*) AS c FROM audit_logs WHERE entity_id = 'req-harbor-pending-over'`)
      .get()?.c;
    expect(auditCountAfter).toBe(auditCountBefore);
  });

  it('[BR-002] [BR-007] [MCP-003] prevents duplicate approvals/rejections/payments and invalid transitions', () => {
    const { logger } = createCapturedLogger('silent');
    const pmCtx = createOpContext(handle.db, 'program-manager-1', logger);
    const finCtx = createOpContext(handle.db, 'finance-1', logger);

    // Repeated operations -> DUPLICATE_OPERATION
    expectAppErrorCode(() => approveAssistanceRequest(pmCtx, { requestId: 'req-harbor-approved-1' }), 'DUPLICATE_OPERATION');
    expectAppErrorCode(() => rejectAssistanceRequest(pmCtx, { requestId: 'req-harbor-rejected-1' }), 'DUPLICATE_OPERATION');
    expectAppErrorCode(() => recordPayment(finCtx, { requestId: 'req-harbor-paid-1' }), 'DUPLICATE_OPERATION');

    // Invalid transitions -> INVALID_STATE_TRANSITION
    expectAppErrorCode(() => recordPayment(finCtx, { requestId: 'req-harbor-pending-1' }), 'INVALID_STATE_TRANSITION');
    expectAppErrorCode(() => recordPayment(finCtx, { requestId: 'req-harbor-rejected-1' }), 'INVALID_STATE_TRANSITION');
    expectAppErrorCode(() => approveAssistanceRequest(pmCtx, { requestId: 'req-harbor-paid-1' }), 'INVALID_STATE_TRANSITION');
    expectAppErrorCode(() => approveAssistanceRequest(pmCtx, { requestId: 'req-harbor-rejected-1' }), 'INVALID_STATE_TRANSITION');
    expectAppErrorCode(() => rejectAssistanceRequest(pmCtx, { requestId: 'req-harbor-approved-1' }), 'INVALID_STATE_TRANSITION');
    expectAppErrorCode(() => rejectAssistanceRequest(pmCtx, { requestId: 'req-harbor-paid-1' }), 'INVALID_STATE_TRANSITION');
  });

  it('[BR-003] [DB-004] blocks SQL updates to immutable assistance_request columns via trigger', () => {
    expect(() =>
      handle.db.prepare(`UPDATE assistance_requests SET amount_cents = 999 WHERE id = 'req-harbor-pending-1'`).run(),
    ).toThrow(/Immutable assistance_request fields/);

    expect(() =>
      handle.db.prepare(`UPDATE assistance_requests SET participant_id = 'part-harbor-2' WHERE id = 'req-harbor-pending-1'`).run(),
    ).toThrow(/Immutable assistance_request fields/);

    expect(() =>
      handle.db.prepare(`UPDATE assistance_requests SET funding_source_id = 'fund-harbor-transit' WHERE id = 'req-harbor-pending-1'`).run(),
    ).toThrow(/Immutable assistance_request fields/);
  });

  it('[FR-002] [MCP-003] rejects creating requests for inactive participants or inactive funding sources', () => {
    const { logger } = createCapturedLogger('silent');
    const ctx = createOpContext(handle.db, 'case-worker-1', logger);

    handle.db.prepare(`UPDATE participants SET status = 'INACTIVE' WHERE id = 'part-harbor-2'`).run();
    expectAppErrorCode(
      () =>
        createAssistanceRequest(ctx, {
          participantId: 'part-harbor-2',
          fundingSourceId: 'fund-harbor-rent',
          amount: '100.00',
          purpose: 'Rent support',
        }),
      'INVALID_INPUT',
    );

    handle.db.prepare(`UPDATE funding_sources SET is_active = 0 WHERE id = 'fund-harbor-transit'`).run();
    expectAppErrorCode(
      () =>
        createAssistanceRequest(ctx, {
          participantId: 'part-harbor-1',
          fundingSourceId: 'fund-harbor-transit',
          amount: '50.00',
          purpose: 'Bus pass',
        }),
      'INVALID_INPUT',
    );
  });
});
