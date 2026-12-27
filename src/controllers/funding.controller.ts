import type { OperationContext } from '../common/types.js';
import { getFundingSummary, listFundingSources } from '../services/funding.service.js';

export function handleListFundingSources(ctx: OperationContext, args: { limit?: number }) {
  return listFundingSources(ctx, args);
}

export function handleGetFundingSummary(ctx: OperationContext, args: { fundingSourceId: string }) {
  return getFundingSummary(ctx, args);
}
