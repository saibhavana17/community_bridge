import { AppError } from '../common/errors.js';
import { logEvent } from '../common/logger.js';
import type { OperationContext, ParticipantRecord } from '../common/types.js';
import {
  findParticipantInNonprofit,
  listParticipantsByNonprofit,
} from '../db/queries/participant.queries.js';

export function listParticipants(
  ctx: OperationContext,
  input: { limit?: number } = {},
): { participants: ParticipantRecord[]; count: number } {
  const startMs = Date.now();
  const limit = input.limit ?? 50;
  const participants = listParticipantsByNonprofit(ctx.db, ctx.actor.nonprofitId, limit);

  logEvent(ctx.logger, 'info', 'business.operation.completed', {
    correlationId: ctx.correlationId,
    toolName: ctx.toolName,
    operation: 'list_participants',
    staffId: ctx.actor.staffId,
    nonprofitId: ctx.actor.nonprofitId,
    role: ctx.actor.role,
    outcome: 'success',
    durationMs: Date.now() - startMs,
  });

  return { participants, count: participants.length };
}

export function getParticipant(
  ctx: OperationContext,
  input: { participantId: string },
): { participant: ParticipantRecord } {
  const startMs = Date.now();
  const participant = findParticipantInNonprofit(ctx.db, input.participantId, ctx.actor.nonprofitId);
  if (!participant) {
    throw new AppError('NOT_FOUND', 'Participant not found in your nonprofit.');
  }

  logEvent(ctx.logger, 'info', 'business.operation.completed', {
    correlationId: ctx.correlationId,
    toolName: ctx.toolName,
    operation: 'get_participant',
    staffId: ctx.actor.staffId,
    nonprofitId: ctx.actor.nonprofitId,
    role: ctx.actor.role,
    outcome: 'success',
    durationMs: Date.now() - startMs,
  });

  return { participant };
}
