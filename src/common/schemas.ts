import { z } from 'zod';

export const RequestStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'PAID']);

export const ErrorCodeSchema = z.enum([
  'INVALID_INPUT',
  'IDENTITY_REQUIRED',
  'UNKNOWN_IDENTITY',
  'INACTIVE_IDENTITY',
  'PERMISSION_DENIED',
  'NOT_FOUND',
  'INSUFFICIENT_FUNDS',
  'INVALID_STATE_TRANSITION',
  'DUPLICATE_OPERATION',
  'CONCURRENCY_CONFLICT',
  'DATABASE_ERROR',
  'INTERNAL_ERROR',
]);

const NonEmptyIdSchema = z.string().trim().min(1, 'ID is required').max(128);
const ListLimitSchema = z.number().int().min(1).max(100).default(50);

// Strict input schemas reject unexpected properties (e.g., spoofed staffId, role, nonprofitId).
export const ListParticipantsInputSchema = z
  .object({
    limit: ListLimitSchema.optional(),
  })
  .strict();

export const GetParticipantInputSchema = z
  .object({
    participantId: NonEmptyIdSchema,
  })
  .strict();

export const ListFundingSourcesInputSchema = z
  .object({
    limit: ListLimitSchema.optional(),
  })
  .strict();

export const GetFundingSummaryInputSchema = z
  .object({
    fundingSourceId: NonEmptyIdSchema,
  })
  .strict();

export const ListAssistanceRequestsInputSchema = z
  .object({
    status: RequestStatusSchema.optional(),
    fundingSourceId: NonEmptyIdSchema.optional(),
    participantId: NonEmptyIdSchema.optional(),
    limit: ListLimitSchema.optional(),
  })
  .strict();

export const GetAssistanceRequestInputSchema = z
  .object({
    requestId: NonEmptyIdSchema,
  })
  .strict();

export const CreateAssistanceRequestInputSchema = z
  .object({
    participantId: NonEmptyIdSchema,
    fundingSourceId: NonEmptyIdSchema,
    amount: z
      .string()
      .regex(
        /^(0|[1-9]\d*)(\.\d{1,2})?$/,
        'Amount must be a positive decimal string with up to two decimal places (e.g., "100" or "100.50").',
      ),
    purpose: z.string().trim().min(1, 'Purpose is required').max(500),
    notes: z.string().trim().min(1).max(1000).optional(),
  })
  .strict();

export const ApproveAssistanceRequestInputSchema = z
  .object({
    requestId: NonEmptyIdSchema,
  })
  .strict();

export const RejectAssistanceRequestInputSchema = z
  .object({
    requestId: NonEmptyIdSchema,
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const RecordPaymentInputSchema = z
  .object({
    requestId: NonEmptyIdSchema,
    paymentReference: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

// Output entity schemas for MCP structuredContent contracts.
export const ParticipantOutputSchema = z.object({
  id: z.string(),
  nonprofitId: z.string(),
  fullName: z.string(),
  email: z.string(),
  phone: z.string(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
  createdAt: z.string(),
});

export const FundingSourceOutputSchema = z.object({
  id: z.string(),
  nonprofitId: z.string(),
  name: z.string(),
  code: z.string(),
  allocationAmount: z.string(),
  allocationCents: z.number().int(),
  isActive: z.boolean(),
  createdAt: z.string(),
});

export const FundingSummaryOutputSchema = z.object({
  fundingSourceId: z.string(),
  nonprofitId: z.string(),
  name: z.string(),
  code: z.string(),
  currency: z.literal('USD'),
  allocationAmount: z.string(),
  committedAmount: z.string(),
  paidAmount: z.string(),
  availableAmount: z.string(),
  allocationCents: z.number().int(),
  committedCents: z.number().int(),
  paidCents: z.number().int(),
  availableCents: z.number().int(),
  invariantValid: z.boolean(),
  counts: z.object({
    pending: z.number().int(),
    approved: z.number().int(),
    rejected: z.number().int(),
    paid: z.number().int(),
  }),
});

export const AssistanceRequestOutputSchema = z.object({
  id: z.string(),
  nonprofitId: z.string(),
  participantId: z.string(),
  fundingSourceId: z.string(),
  amount: z.string(),
  amountCents: z.number().int(),
  currency: z.literal('USD'),
  purpose: z.string(),
  notes: z.string().nullable(),
  status: RequestStatusSchema,
  createdByStaffId: z.string(),
  approvedByStaffId: z.string().nullable(),
  approvedAt: z.string().nullable(),
  rejectedByStaffId: z.string().nullable(),
  rejectedAt: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  paidByStaffId: z.string().nullable(),
  paidAt: z.string().nullable(),
  paymentReference: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ErrorOutputSchema = z.object({
  code: ErrorCodeSchema,
  message: z.string(),
  correlationId: z.string(),
});

export function buildToolResultOutputSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    ok: z.boolean(),
    correlationId: z.string(),
    data: dataSchema.optional(),
    error: ErrorOutputSchema.optional(),
  });
}

export const ListParticipantsOutputSchema = buildToolResultOutputSchema(
  z.object({
    participants: z.array(ParticipantOutputSchema),
    count: z.number().int(),
  }),
);

export const GetParticipantOutputSchema = buildToolResultOutputSchema(
  z.object({
    participant: ParticipantOutputSchema,
  }),
);

export const ListFundingSourcesOutputSchema = buildToolResultOutputSchema(
  z.object({
    fundingSources: z.array(FundingSourceOutputSchema),
    count: z.number().int(),
  }),
);

export const GetFundingSummaryOutputSchema = buildToolResultOutputSchema(
  z.object({
    summary: FundingSummaryOutputSchema,
  }),
);

export const ListAssistanceRequestsOutputSchema = buildToolResultOutputSchema(
  z.object({
    requests: z.array(AssistanceRequestOutputSchema),
    count: z.number().int(),
  }),
);

export const GetAssistanceRequestOutputSchema = buildToolResultOutputSchema(
  z.object({
    request: AssistanceRequestOutputSchema,
  }),
);

export const MutateAssistanceRequestOutputSchema = buildToolResultOutputSchema(
  z.object({
    request: AssistanceRequestOutputSchema,
    fundingSummary: FundingSummaryOutputSchema,
  }),
);
