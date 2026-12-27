import { AppError } from '../common/errors.js';
import { logEvent } from '../common/logger.js';
import { formatCentsToDollars } from '../common/money.js';
import type {
  FundingSourceRecord,
  FundingSummaryRecord,
  OperationContext,
} from '../common/types.js';
import type { DbInstance } from '../db/connection.js';
import {
  aggregateFundingTotals,
  findFundingSourceInNonprofit,
  listFundingSourcesByNonprofit,
} from '../db/queries/funding.queries.js';

/**
 * Computes derived committed, paid, and available amounts from authoritative request rows.
 * Shared inside transactional mutations so summaries are consistent with the write snapshot.
 */
export function computeFundingSummary(
  db: DbInstance,
  fundingSourceId: string,
  nonprofitId: string,
): FundingSummaryRecord {
  const fund = findFundingSourceInNonprofit(db, fundingSourceId, nonprofitId);
  if (!fund) {
    throw new AppError('NOT_FOUND', 'Funding source not found in your nonprofit.');
  }

  const agg = aggregateFundingTotals(db, fundingSourceId, nonprofitId);
  const committedCents = agg.committed_cents;
  const paidCents = agg.paid_cents;
  const availableCents = fund.allocationCents - committedCents - paidCents;
  const invariantValid =
    availableCents >= 0 && availableCents + committedCents + paidCents === fund.allocationCents;

  return {
    fundingSourceId: fund.id,
    nonprofitId: fund.nonprofitId,
    name: fund.name,
    code: fund.code,
    currency: 'USD',
    allocationAmount: formatCentsToDollars(fund.allocationCents),
    committedAmount: formatCentsToDollars(committedCents),
    paidAmount: formatCentsToDollars(paidCents),
    availableAmount:
      availableCents >= 0
        ? formatCentsToDollars(availableCents)
        : `-${formatCentsToDollars(Math.abs(availableCents))}`,
    allocationCents: fund.allocationCents,
    committedCents,
    paidCents,
    availableCents,
    invariantValid,
    counts: {
      pending: agg.pending_count,
      approved: agg.approved_count,
      rejected: agg.rejected_count,
      paid: agg.paid_count,
    },
  };
}

export function listFundingSources(
  ctx: OperationContext,
  input: { limit?: number } = {},
): { fundingSources: FundingSourceRecord[]; count: number } {
  const startMs = Date.now();
  const limit = input.limit ?? 50;
  const fundingSources = listFundingSourcesByNonprofit(ctx.db, ctx.actor.nonprofitId, limit);

  logEvent(ctx.logger, 'info', 'business.operation.completed', {
    correlationId: ctx.correlationId,
    toolName: ctx.toolName,
    operation: 'list_funding_sources',
    staffId: ctx.actor.staffId,
    nonprofitId: ctx.actor.nonprofitId,
    role: ctx.actor.role,
    outcome: 'success',
    durationMs: Date.now() - startMs,
  });

  return { fundingSources, count: fundingSources.length };
}

export function getFundingSummary(
  ctx: OperationContext,
  input: { fundingSourceId: string },
): { summary: FundingSummaryRecord } {
  const startMs = Date.now();
  const summary = computeFundingSummary(ctx.db, input.fundingSourceId, ctx.actor.nonprofitId);

  logEvent(ctx.logger, 'info', 'business.operation.completed', {
    correlationId: ctx.correlationId,
    toolName: ctx.toolName,
    operation: 'get_funding_summary',
    staffId: ctx.actor.staffId,
    nonprofitId: ctx.actor.nonprofitId,
    role: ctx.actor.role,
    outcome: 'success',
    durationMs: Date.now() - startMs,
  });

  return { summary };
}
