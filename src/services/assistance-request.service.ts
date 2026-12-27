import crypto from 'node:crypto';
import { AppError } from '../common/errors.js';
import { logEvent } from '../common/logger.js';
import { formatCentsToDollars, parseDollarsToCents } from '../common/money.js';
import type {
  AssistanceRequestRecord,
  MutationResult,
  OperationContext,
  RequestStatus,
} from '../common/types.js';
import { runImmediateTransaction } from '../db/connection.js';
import { insertAuditLog } from '../db/queries/audit.queries.js';
import { findFundingSourceInNonprofit } from '../db/queries/funding.queries.js';
import { findParticipantInNonprofit } from '../db/queries/participant.queries.js';
import {
  findRequestInNonprofit,
  insertAssistanceRequest,
  listRequestsByNonprofit,
  markRequestApproved,
  markRequestPaid,
  markRequestRejected,
} from '../db/queries/request.queries.js';
import { requireRole } from './auth.service.js';
import { computeFundingSummary } from './funding.service.js';

function logCompleted(
  ctx: OperationContext,
  operation: string,
  startMs: number,
  entityId?: string,
): void {
  logEvent(ctx.logger, 'info', 'business.operation.completed', {
    correlationId: ctx.correlationId,
    toolName: ctx.toolName,
    operation,
    staffId: ctx.actor.staffId,
    nonprofitId: ctx.actor.nonprofitId,
    role: ctx.actor.role,
    entityType: entityId ? 'assistance_request' : undefined,
    entityId,
    outcome: 'success',
    durationMs: Date.now() - startMs,
  });
}

export function listAssistanceRequests(
  ctx: OperationContext,
  input: {
    status?: RequestStatus;
    fundingSourceId?: string;
    participantId?: string;
    limit?: number;
  } = {},
): { requests: AssistanceRequestRecord[]; count: number } {
  const startMs = Date.now();
  const requests = listRequestsByNonprofit(ctx.db, {
    nonprofitId: ctx.actor.nonprofitId,
    status: input.status,
    fundingSourceId: input.fundingSourceId,
    participantId: input.participantId,
    limit: input.limit ?? 50,
  });

  logCompleted(ctx, 'list_assistance_requests', startMs);
  return { requests, count: requests.length };
}

export function getAssistanceRequest(
  ctx: OperationContext,
  input: { requestId: string },
): { request: AssistanceRequestRecord } {
  const startMs = Date.now();
  const request = findRequestInNonprofit(ctx.db, input.requestId, ctx.actor.nonprofitId);
  if (!request) {
    throw new AppError('NOT_FOUND', 'Assistance request not found in your nonprofit.');
  }

  logCompleted(ctx, 'get_assistance_request', startMs, request.id);
  return { request };
}

export function createAssistanceRequest(
  ctx: OperationContext,
  input: {
    participantId: string;
    fundingSourceId: string;
    amount: string;
    purpose: string;
    notes?: string;
  },
): MutationResult {
  const startMs = Date.now();
  requireRole(
    ctx.actor,
    ['CASE_WORKER'],
    'create_assistance_request',
    ctx.logger,
    ctx.correlationId,
    ctx.toolName,
  );

  const amountCents = parseDollarsToCents(input.amount);
  const purpose = input.purpose.trim();
  if (purpose.length === 0 || purpose.length > 500) {
    throw new AppError('INVALID_INPUT', 'Purpose must be between 1 and 500 characters.');
  }
  const notes = input.notes !== undefined ? input.notes.trim() : null;
  if (notes !== null && (notes.length === 0 || notes.length > 1000)) {
    throw new AppError('INVALID_INPUT', 'Notes must be between 1 and 1000 characters when provided.');
  }

  const result = runImmediateTransaction(
    ctx.db,
    {
      correlationId: ctx.correlationId,
      operation: 'create_assistance_request',
      staffId: ctx.actor.staffId,
      nonprofitId: ctx.actor.nonprofitId,
      logger: ctx.logger,
      maxBusyRetries: ctx.maxBusyRetries,
    },
    () => {
      const participant = findParticipantInNonprofit(
        ctx.db,
        input.participantId,
        ctx.actor.nonprofitId,
      );
      if (!participant) {
        throw new AppError('NOT_FOUND', 'Participant not found in your nonprofit.');
      }
      if (participant.status !== 'ACTIVE') {
        throw new AppError('INVALID_INPUT', 'Assistance requests cannot be created for an inactive participant.');
      }

      const fund = findFundingSourceInNonprofit(
        ctx.db,
        input.fundingSourceId,
        ctx.actor.nonprofitId,
      );
      if (!fund) {
        throw new AppError('NOT_FOUND', 'Funding source not found in your nonprofit.');
      }
      if (!fund.isActive) {
        throw new AppError('INVALID_INPUT', 'Assistance requests cannot be created against an inactive funding source.');
      }

      const requestId = `req_${crypto.randomUUID()}`;
      const now = new Date().toISOString();

      insertAssistanceRequest(ctx.db, {
        id: requestId,
        nonprofitId: ctx.actor.nonprofitId,
        participantId: participant.id,
        fundingSourceId: fund.id,
        amountCents,
        purpose,
        notes,
        createdByStaffId: ctx.actor.staffId,
        createdAt: now,
      });

      insertAuditLog(ctx.db, {
        nonprofitId: ctx.actor.nonprofitId,
        actorStaffId: ctx.actor.staffId,
        action: 'CREATE',
        entityId: requestId,
        beforeState: null,
        afterState: {
          status: 'PENDING',
          participantId: participant.id,
          fundingSourceId: fund.id,
          amountCents,
        },
        correlationId: ctx.correlationId,
        createdAt: now,
      });

      const created = findRequestInNonprofit(ctx.db, requestId, ctx.actor.nonprofitId);
      if (!created) {
        throw new AppError('DATABASE_ERROR', 'Failed to retrieve newly created assistance request.');
      }

      return {
        request: created,
        fundingSummary: computeFundingSummary(ctx.db, fund.id, ctx.actor.nonprofitId),
      };
    },
  );

  logCompleted(ctx, 'create_assistance_request', startMs, result.request.id);
  return result;
}

export function approveAssistanceRequest(
  ctx: OperationContext,
  input: { requestId: string },
): MutationResult {
  const startMs = Date.now();
  requireRole(
    ctx.actor,
    ['PROGRAM_MANAGER'],
    'approve_assistance_request',
    ctx.logger,
    ctx.correlationId,
    ctx.toolName,
  );

  const result = runImmediateTransaction(
    ctx.db,
    {
      correlationId: ctx.correlationId,
      operation: 'approve_assistance_request',
      staffId: ctx.actor.staffId,
      nonprofitId: ctx.actor.nonprofitId,
      logger: ctx.logger,
      maxBusyRetries: ctx.maxBusyRetries,
    },
    () => {
      const existing = findRequestInNonprofit(ctx.db, input.requestId, ctx.actor.nonprofitId);
      if (!existing) {
        throw new AppError('NOT_FOUND', 'Assistance request not found in your nonprofit.');
      }

      if (existing.status === 'APPROVED') {
        throw new AppError('DUPLICATE_OPERATION', 'Assistance request has already been approved.');
      }
      if (existing.status !== 'PENDING') {
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          `Cannot approve a request with status ${existing.status}. Only PENDING requests can be approved.`,
        );
      }

      const summary = computeFundingSummary(ctx.db, existing.fundingSourceId, ctx.actor.nonprofitId);
      if (summary.availableCents < existing.amountCents) {
        throw new AppError(
          'INSUFFICIENT_FUNDS',
          `Insufficient available funding. Available: ${summary.availableAmount}, requested: ${formatCentsToDollars(existing.amountCents)}.`,
        );
      }

      const now = new Date().toISOString();
      const changes = markRequestApproved(ctx.db, {
        requestId: existing.id,
        nonprofitId: ctx.actor.nonprofitId,
        staffId: ctx.actor.staffId,
        approvedAt: now,
      });

      if (changes !== 1) {
        throw new AppError('CONCURRENCY_CONFLICT', 'Request status changed concurrently. Please retry.');
      }

      insertAuditLog(ctx.db, {
        nonprofitId: ctx.actor.nonprofitId,
        actorStaffId: ctx.actor.staffId,
        action: 'APPROVE',
        entityId: existing.id,
        beforeState: {
          status: existing.status,
          amountCents: existing.amountCents,
          fundingSourceId: existing.fundingSourceId,
          availableBeforeCents: summary.availableCents,
        },
        afterState: {
          status: 'APPROVED',
          amountCents: existing.amountCents,
          fundingSourceId: existing.fundingSourceId,
          availableAfterCents: summary.availableCents - existing.amountCents,
        },
        correlationId: ctx.correlationId,
        createdAt: now,
      });

      const updated = findRequestInNonprofit(ctx.db, existing.id, ctx.actor.nonprofitId);
      if (!updated) {
        throw new AppError('DATABASE_ERROR', 'Failed to retrieve approved assistance request.');
      }

      return {
        request: updated,
        fundingSummary: computeFundingSummary(ctx.db, existing.fundingSourceId, ctx.actor.nonprofitId),
      };
    },
  );

  logCompleted(ctx, 'approve_assistance_request', startMs, result.request.id);
  return result;
}

export function rejectAssistanceRequest(
  ctx: OperationContext,
  input: { requestId: string; reason?: string },
): MutationResult {
  const startMs = Date.now();
  requireRole(
    ctx.actor,
    ['PROGRAM_MANAGER'],
    'reject_assistance_request',
    ctx.logger,
    ctx.correlationId,
    ctx.toolName,
  );

  const reason = input.reason !== undefined ? input.reason.trim() : null;
  if (reason !== null && (reason.length === 0 || reason.length > 500)) {
    throw new AppError('INVALID_INPUT', 'Rejection reason must be between 1 and 500 characters when provided.');
  }

  const result = runImmediateTransaction(
    ctx.db,
    {
      correlationId: ctx.correlationId,
      operation: 'reject_assistance_request',
      staffId: ctx.actor.staffId,
      nonprofitId: ctx.actor.nonprofitId,
      logger: ctx.logger,
      maxBusyRetries: ctx.maxBusyRetries,
    },
    () => {
      const existing = findRequestInNonprofit(ctx.db, input.requestId, ctx.actor.nonprofitId);
      if (!existing) {
        throw new AppError('NOT_FOUND', 'Assistance request not found in your nonprofit.');
      }

      if (existing.status === 'REJECTED') {
        throw new AppError('DUPLICATE_OPERATION', 'Assistance request has already been rejected.');
      }
      if (existing.status !== 'PENDING') {
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          `Cannot reject a request with status ${existing.status}. Only PENDING requests can be rejected.`,
        );
      }

      const now = new Date().toISOString();
      const changes = markRequestRejected(ctx.db, {
        requestId: existing.id,
        nonprofitId: ctx.actor.nonprofitId,
        staffId: ctx.actor.staffId,
        reason,
        rejectedAt: now,
      });

      if (changes !== 1) {
        throw new AppError('CONCURRENCY_CONFLICT', 'Request status changed concurrently. Please retry.');
      }

      insertAuditLog(ctx.db, {
        nonprofitId: ctx.actor.nonprofitId,
        actorStaffId: ctx.actor.staffId,
        action: 'REJECT',
        entityId: existing.id,
        beforeState: {
          status: existing.status,
          amountCents: existing.amountCents,
          fundingSourceId: existing.fundingSourceId,
        },
        afterState: {
          status: 'REJECTED',
          amountCents: existing.amountCents,
          fundingSourceId: existing.fundingSourceId,
          hasReason: reason !== null,
        },
        correlationId: ctx.correlationId,
        createdAt: now,
      });

      const updated = findRequestInNonprofit(ctx.db, existing.id, ctx.actor.nonprofitId);
      if (!updated) {
        throw new AppError('DATABASE_ERROR', 'Failed to retrieve rejected assistance request.');
      }

      return {
        request: updated,
        fundingSummary: computeFundingSummary(ctx.db, existing.fundingSourceId, ctx.actor.nonprofitId),
      };
    },
  );

  logCompleted(ctx, 'reject_assistance_request', startMs, result.request.id);
  return result;
}

export function recordPayment(
  ctx: OperationContext,
  input: { requestId: string; paymentReference?: string },
): MutationResult {
  const startMs = Date.now();
  requireRole(
    ctx.actor,
    ['FINANCE'],
    'record_payment',
    ctx.logger,
    ctx.correlationId,
    ctx.toolName,
  );

  const paymentReference = input.paymentReference !== undefined ? input.paymentReference.trim() : null;
  if (paymentReference !== null && (paymentReference.length === 0 || paymentReference.length > 100)) {
    throw new AppError('INVALID_INPUT', 'Payment reference must be between 1 and 100 characters when provided.');
  }

  const result = runImmediateTransaction(
    ctx.db,
    {
      correlationId: ctx.correlationId,
      operation: 'record_payment',
      staffId: ctx.actor.staffId,
      nonprofitId: ctx.actor.nonprofitId,
      logger: ctx.logger,
      maxBusyRetries: ctx.maxBusyRetries,
    },
    () => {
      const existing = findRequestInNonprofit(ctx.db, input.requestId, ctx.actor.nonprofitId);
      if (!existing) {
        throw new AppError('NOT_FOUND', 'Assistance request not found in your nonprofit.');
      }

      if (existing.status === 'PAID') {
        throw new AppError('DUPLICATE_OPERATION', 'Payment has already been recorded for this assistance request.');
      }
      if (existing.status !== 'APPROVED') {
        throw new AppError(
          'INVALID_STATE_TRANSITION',
          `Cannot record payment for a request with status ${existing.status}. Only APPROVED requests can be paid.`,
        );
      }

      const now = new Date().toISOString();
      const changes = markRequestPaid(ctx.db, {
        requestId: existing.id,
        nonprofitId: ctx.actor.nonprofitId,
        staffId: ctx.actor.staffId,
        paymentReference,
        paidAt: now,
      });

      if (changes !== 1) {
        throw new AppError('CONCURRENCY_CONFLICT', 'Request status changed concurrently. Please retry.');
      }

      insertAuditLog(ctx.db, {
        nonprofitId: ctx.actor.nonprofitId,
        actorStaffId: ctx.actor.staffId,
        action: 'PAY',
        entityId: existing.id,
        beforeState: {
          status: existing.status,
          amountCents: existing.amountCents,
          fundingSourceId: existing.fundingSourceId,
        },
        afterState: {
          status: 'PAID',
          amountCents: existing.amountCents,
          fundingSourceId: existing.fundingSourceId,
          paymentReference,
        },
        correlationId: ctx.correlationId,
        createdAt: now,
      });

      const updated = findRequestInNonprofit(ctx.db, existing.id, ctx.actor.nonprofitId);
      if (!updated) {
        throw new AppError('DATABASE_ERROR', 'Failed to retrieve paid assistance request.');
      }

      return {
        request: updated,
        fundingSummary: computeFundingSummary(ctx.db, existing.fundingSourceId, ctx.actor.nonprofitId),
      };
    },
  );

  logCompleted(ctx, 'record_payment', startMs, result.request.id);
  return result;
}
