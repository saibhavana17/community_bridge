import type { OperationContext } from '../common/types.js';
import { getParticipant, listParticipants } from '../services/participant.service.js';

export function handleListParticipants(ctx: OperationContext, args: { limit?: number }) {
  return listParticipants(ctx, args);
}

export function handleGetParticipant(ctx: OperationContext, args: { participantId: string }) {
  return getParticipant(ctx, args);
}
