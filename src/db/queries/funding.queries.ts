import { formatCentsToDollars } from '../../common/money.js';
import type { FundingSourceRecord } from '../../common/types.js';
import type { DbInstance } from '../connection.js';

interface FundingSourceRow {
  id: string;
  nonprofit_id: string;
  name: string;
  code: string;
  allocation_cents: number;
  is_active: number;
  created_at: string;
}

export interface FundingAggregationRow {
  committed_cents: number;
  paid_cents: number;
  pending_count: number;
  approved_count: number;
  rejected_count: number;
  paid_count: number;
}

function mapFundingSource(row: FundingSourceRow): FundingSourceRecord {
  return {
    id: row.id,
    nonprofitId: row.nonprofit_id,
    name: row.name,
    code: row.code,
    allocationAmount: formatCentsToDollars(row.allocation_cents),
    allocationCents: row.allocation_cents,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
  };
}

export function listFundingSourcesByNonprofit(
  db: DbInstance,
  nonprofitId: string,
  limit: number,
): FundingSourceRecord[] {
  const rows = db
    .prepare<[string, number], FundingSourceRow>(
      `SELECT id, nonprofit_id, name, code, allocation_cents, is_active, created_at
       FROM funding_sources
       WHERE nonprofit_id = ?
       ORDER BY created_at ASC, id ASC
       LIMIT ?`,
    )
    .all(nonprofitId, limit);

  return rows.map(mapFundingSource);
}

export function findFundingSourceInNonprofit(
  db: DbInstance,
  fundingSourceId: string,
  nonprofitId: string,
): FundingSourceRecord | undefined {
  const row = db
    .prepare<[string, string], FundingSourceRow>(
      `SELECT id, nonprofit_id, name, code, allocation_cents, is_active, created_at
       FROM funding_sources
       WHERE id = ? AND nonprofit_id = ?`,
    )
    .get(fundingSourceId, nonprofitId);

  return row ? mapFundingSource(row) : undefined;
}

/**
 * Aggregates committed, paid, and request counts directly from authoritative assistance_requests rows.
 */
export function aggregateFundingTotals(
  db: DbInstance,
  fundingSourceId: string,
  nonprofitId: string,
): FundingAggregationRow {
  const row = db
    .prepare<[string, string], FundingAggregationRow>(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN amount_cents ELSE 0 END), 0) AS committed_cents,
         COALESCE(SUM(CASE WHEN status = 'PAID' THEN amount_cents ELSE 0 END), 0) AS paid_cents,
         COALESCE(SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending_count,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END), 0) AS approved_count,
         COALESCE(SUM(CASE WHEN status = 'REJECTED' THEN 1 ELSE 0 END), 0) AS rejected_count,
         COALESCE(SUM(CASE WHEN status = 'PAID' THEN 1 ELSE 0 END), 0) AS paid_count
       FROM assistance_requests
       WHERE funding_source_id = ? AND nonprofit_id = ?`,
    )
    .get(fundingSourceId, nonprofitId);

  return (
    row ?? {
      committed_cents: 0,
      paid_cents: 0,
      pending_count: 0,
      approved_count: 0,
      rejected_count: 0,
      paid_count: 0,
    }
  );
}
