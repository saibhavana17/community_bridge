import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../src/common/errors.js';
import { logEvent } from '../src/common/logger.js';
import { runImmediateTransaction } from '../src/db/connection.js';
import {
  approveAssistanceRequest,
  createAssistanceRequest,
  recordPayment,
} from '../src/services/assistance-request.service.js';
import { createCapturedLogger, createOpContext, createSeededTestDb, type TestDbHandle } from './helpers.js';

describe('Structured Pino logging, redaction, and audit trail', () => {
  let handle: TestDbHandle;

  beforeEach(() => {
    handle = createSeededTestDb();
  });

  afterEach(() => {
    handle.cleanup();
  });

  it('[LOG-001] [LOG-002] [LOG-004] emits structured JSON events matching persisted audit correlation_id', () => {
    const captured = createCapturedLogger('debug');
    const cw = createOpContext(handle.db, 'case-worker-1', captured.logger, 'corr-log-create', 'create_assistance_request');

    const created = createAssistanceRequest(cw, {
      participantId: 'part-harbor-1',
      fundingSourceId: 'fund-harbor-rent',
      amount: '125.00',
      purpose: 'Private rent notice',
      notes: 'Sensitive hardship details',
    });

    const events = captured.entries.map((e) => e.event);
    expect(events).toContain('identity.resolved');
    expect(events).toContain('database.transaction.started');
    expect(events).toContain('database.transaction.committed');
    expect(events).toContain('business.operation.completed');

    // Every log entry carries UTC ISO timestamp and correlationId.
    for (const entry of captured.entries) {
      expect(typeof entry.time).toBe('string');
      expect(String(entry.time)).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
      expect(entry.correlationId).toBe('corr-log-create');
    }

    // Raw logs never contain participant PII or sensitive notes/purpose text.
    const combinedLogs = captured.rawLines.join('\n');
    expect(combinedLogs).not.toContain('Sensitive hardship details');
    expect(combinedLogs).not.toContain('Private rent notice');
    expect(combinedLogs).not.toContain('Elena Alvarez');
    expect(combinedLogs).not.toContain('elena.alvarez@example.test');

    // Audit record matches correlation ID and action CREATE.
    const audit = handle.db
      .prepare<[string], { action: string; correlation_id: string; actor_staff_id: string; nonprofit_id: string }>(
        `SELECT action, correlation_id, actor_staff_id, nonprofit_id FROM audit_logs WHERE entity_id = ?`,
      )
      .get(created.request.id);
    expect(audit).toEqual({
      action: 'CREATE',
      correlation_id: 'corr-log-create',
      actor_staff_id: 'case-worker-1',
      nonprofit_id: 'nonprofit-harbor',
    });
  });

  it('[LOG-002] [SEC-004] logs authorization.denied on role violations', () => {
    const captured = createCapturedLogger('info');
    const cw = createOpContext(handle.db, 'case-worker-1', captured.logger, 'corr-denied-1', 'record_payment');

    expect(() => recordPayment(cw, { requestId: 'req-harbor-approved-1' })).toThrowError(AppError);

    const denied = captured.entries.find((e) => e.event === 'authorization.denied');
    expect(denied).toBeDefined();
    expect(denied?.errorCode).toBe('PERMISSION_DENIED');
    expect(denied?.staffId).toBe('case-worker-1');
    expect(denied?.nonprofitId).toBe('nonprofit-harbor');
    expect(denied?.correlationId).toBe('corr-denied-1');
  });

  it('[LOG-002] [LOG-004] logs database.transaction.rolled_back and leaves no audit record on failed approval', () => {
    const captured = createCapturedLogger('debug');
    const pm = createOpContext(handle.db, 'program-manager-1', captured.logger, 'corr-rollback-1', 'approve_assistance_request');

    expect(() => approveAssistanceRequest(pm, { requestId: 'req-harbor-pending-over' })).toThrowError(AppError);

    const rollback = captured.entries.find((e) => e.event === 'database.transaction.rolled_back');
    expect(rollback).toBeDefined();
    expect(rollback?.correlationId).toBe('corr-rollback-1');

    const audit = handle.db
      .prepare<[], { c: number }>(
        `SELECT COUNT(*) AS c FROM audit_logs WHERE entity_id = 'req-harbor-pending-over' AND action = 'APPROVE'`,
      )
      .get();
    expect(audit?.c).toBe(0);
  });

  it('[LOG-003] redacts secrets, tokens, emails, phones, and PII fields via Pino redaction', () => {
    const captured = createCapturedLogger('info');
    captured.logger.info(
      {
        event: 'business.operation.completed',
        email: 'secret@example.com',
        phone: '555-9999',
        token: 'Bearer super-secret-jwt',
        authorization: 'Bearer abc',
        password: 'hunter2',
        purpose: 'Medical emergency detail',
        nested: {
          fullName: 'Jane Doe',
          secret: 'top-secret',
        },
      },
      'redaction check',
    );

    const serialized = captured.rawLines.join('\n');
    expect(serialized).not.toContain('secret@example.com');
    expect(serialized).not.toContain('555-9999');
    expect(serialized).not.toContain('super-secret-jwt');
    expect(serialized).not.toContain('hunter2');
    expect(serialized).not.toContain('Medical emergency detail');
    expect(serialized).not.toContain('Jane Doe');
    expect(serialized).not.toContain('top-secret');
    expect(serialized).toContain('[REDACTED]');
  });

  it('[LOG-002] emits lifecycle events without leaking rollback state on thrown transaction errors', () => {
    const captured = createCapturedLogger('debug');
    logEvent(captured.logger, 'info', 'application.startup', { outcome: 'success' });

    expect(() =>
      runImmediateTransaction(
        handle.db,
        { correlationId: 'corr-tx-err', operation: 'test_tx', logger: captured.logger },
        () => {
          throw new Error('simulated failure');
        },
      ),
    ).toThrow('simulated failure');

    expect(captured.entries.some((e) => e.event === 'application.startup')).toBe(true);
    expect(captured.entries.some((e) => e.event === 'database.transaction.rolled_back')).toBe(true);
  });
});
