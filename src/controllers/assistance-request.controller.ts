import type { OperationContext, RequestStatus } from '../common/types.js';
import {
  approveAssistanceRequest,
  createAssistanceRequest,
  getAssistanceRequest,
  listAssistanceRequests,
  recordPayment,
  rejectAssistanceRequest,
} from '../services/assistance-request.service.js';

export function handleListAssistanceRequests(
  ctx: OperationContext,
  args: {
    status?: RequestStatus;
    fundingSourceId?: string;
    participantId?: string;
    limit?: number;
  },
) {
  return listAssistanceRequests(ctx, args);
}

export function handleGetAssistanceRequest(ctx: OperationContext, args: { requestId: string }) {
  return getAssistanceRequest(ctx, args);
}

export function handleCreateAssistanceRequest(
  ctx: OperationContext,
  args: {
    participantId: string;
    fundingSourceId: string;
    amount: string;
    purpose: string;
    notes?: string;
  },
) {
  const result = createAssistanceRequest(ctx, args);
  return { request: result.request, fundingSummary: result.fundingSummary };
}

export function handleApproveAssistanceRequest(ctx: OperationContext, args: { requestId: string }) {
  const result = approveAssistanceRequest(ctx, args);
  return { request: result.request, fundingSummary: result.fundingSummary };
}

export function handleRejectAssistanceRequest(
  ctx: OperationContext,
  args: { requestId: string; reason?: string },
) {
  const result = rejectAssistanceRequest(ctx, args);
  return { request: result.request, fundingSummary: result.fundingSummary };
}

export function handleRecordPayment(
  ctx: OperationContext,
  args: { requestId: string; paymentReference?: string },
) {
  const result = recordPayment(ctx, args);
  return { request: result.request, fundingSummary: result.fundingSummary };
}
