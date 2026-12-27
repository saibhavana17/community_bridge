import {
  ApproveAssistanceRequestInputSchema,
  CreateAssistanceRequestInputSchema,
  GetAssistanceRequestInputSchema,
  GetAssistanceRequestOutputSchema,
  GetFundingSummaryInputSchema,
  GetFundingSummaryOutputSchema,
  GetParticipantInputSchema,
  GetParticipantOutputSchema,
  ListAssistanceRequestsInputSchema,
  ListAssistanceRequestsOutputSchema,
  ListFundingSourcesInputSchema,
  ListFundingSourcesOutputSchema,
  ListParticipantsInputSchema,
  ListParticipantsOutputSchema,
  MutateAssistanceRequestOutputSchema,
  RecordPaymentInputSchema,
  RejectAssistanceRequestInputSchema,
} from '../common/schemas.js';

export const TOOL_DEFINITIONS = {
  list_participants: {
    title: 'List Participants',
    description:
      'List participants belonging to the authenticated staff member nonprofit. Accessible to all active roles.',
    inputSchema: ListParticipantsInputSchema,
    outputSchema: ListParticipantsOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  get_participant: {
    title: 'Get Participant',
    description:
      'Retrieve a single participant record within the authenticated nonprofit by participantId.',
    inputSchema: GetParticipantInputSchema,
    outputSchema: GetParticipantOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  list_funding_sources: {
    title: 'List Funding Sources',
    description:
      'List grant funding sources belonging to the authenticated nonprofit with allocated USD amounts.',
    inputSchema: ListFundingSourcesInputSchema,
    outputSchema: ListFundingSourcesOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  get_funding_summary: {
    title: 'Get Funding Summary',
    description:
      'Calculate derived allocation, committed, paid, and available USD totals for a funding source within the authenticated nonprofit.',
    inputSchema: GetFundingSummaryInputSchema,
    outputSchema: GetFundingSummaryOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  list_assistance_requests: {
    title: 'List Assistance Requests',
    description:
      'List emergency assistance requests within the authenticated nonprofit, optionally filtered by status, fundingSourceId, or participantId.',
    inputSchema: ListAssistanceRequestsInputSchema,
    outputSchema: ListAssistanceRequestsOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  get_assistance_request: {
    title: 'Get Assistance Request',
    description:
      'Retrieve a single emergency assistance request and its lifecycle timestamps within the authenticated nonprofit.',
    inputSchema: GetAssistanceRequestInputSchema,
    outputSchema: GetAssistanceRequestOutputSchema,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  },
  create_assistance_request: {
    title: 'Create Assistance Request',
    description:
      'Create a new PENDING assistance request (does not reserve funds). Amount must be a positive USD decimal string. Requires CASE_WORKER.',
    inputSchema: CreateAssistanceRequestInputSchema,
    outputSchema: MutateAssistanceRequestOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  approve_assistance_request: {
    title: 'Approve Assistance Request',
    description:
      'Atomically approve a PENDING request and reserve its full amount against the funding source if available funds are sufficient. Requires PROGRAM_MANAGER.',
    inputSchema: ApproveAssistanceRequestInputSchema,
    outputSchema: MutateAssistanceRequestOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  reject_assistance_request: {
    title: 'Reject Assistance Request',
    description:
      'Atomically reject a PENDING request without changing available funding. Requires PROGRAM_MANAGER.',
    inputSchema: RejectAssistanceRequestInputSchema,
    outputSchema: MutateAssistanceRequestOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  record_payment: {
    title: 'Record Payment',
    description:
      'Atomically record simulated payment for the full amount of an APPROVED request, moving funds from committed to paid. Requires FINANCE.',
    inputSchema: RecordPaymentInputSchema,
    outputSchema: MutateAssistanceRequestOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
} as const;
