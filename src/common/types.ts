export type StaffRole = 'CASE_WORKER' | 'PROGRAM_MANAGER' | 'FINANCE';

export type RequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAID';

export type AuditAction = 'CREATE' | 'APPROVE' | 'REJECT' | 'PAY';

export interface AuthenticatedActor {
  staffId: string;
  nonprofitId: string;
  role: StaffRole;
  displayName: string;
}

export interface ParticipantRecord {
  id: string;
  nonprofitId: string;
  fullName: string;
  email: string;
  phone: string;
  status: 'ACTIVE' | 'INACTIVE';
  createdAt: string;
}

export interface FundingSourceRecord {
  id: string;
  nonprofitId: string;
  name: string;
  code: string;
  allocationAmount: string;
  allocationCents: number;
  isActive: boolean;
  createdAt: string;
}

export interface FundingSummaryRecord {
  fundingSourceId: string;
  nonprofitId: string;
  name: string;
  code: string;
  currency: 'USD';
  allocationAmount: string;
  committedAmount: string;
  paidAmount: string;
  availableAmount: string;
  allocationCents: number;
  committedCents: number;
  paidCents: number;
  availableCents: number;
  invariantValid: boolean;
  counts: {
    pending: number;
    approved: number;
    rejected: number;
    paid: number;
  };
}

export interface AssistanceRequestRecord {
  id: string;
  nonprofitId: string;
  participantId: string;
  fundingSourceId: string;
  amount: string;
  amountCents: number;
  currency: 'USD';
  purpose: string;
  notes: string | null;
  status: RequestStatus;
  createdByStaffId: string;
  approvedByStaffId: string | null;
  approvedAt: string | null;
  rejectedByStaffId: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  paidByStaffId: string | null;
  paidAt: string | null;
  paymentReference: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MutationResult {
  request: AssistanceRequestRecord;
  fundingSummary: FundingSummaryRecord;
}

export interface OperationContext {
  db: import('../db/connection.js').DbInstance;
  actor: AuthenticatedActor;
  logger: import('./logger.js').AppLogger;
  correlationId: string;
  toolName?: string;
  maxBusyRetries?: number;
}
