import crypto from 'node:crypto';
import type { AppConfig } from '../common/config.js';
import { toAppError, toPublicErrorPayload } from '../common/errors.js';
import { type AppLogger, logEvent } from '../common/logger.js';
import type { OperationContext } from '../common/types.js';
import type { DbInstance } from '../db/connection.js';
import { resolveActor } from '../services/auth.service.js';

export interface ServerDependencies {
  db: DbInstance;
  config: AppConfig;
  logger: AppLogger;
}

function buildSuccessResult<T extends Record<string, unknown>>(correlationId: string, data: T) {
  const payload = { ok: true as const, correlationId, data };
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

function buildErrorResult(
  err: unknown,
  logger: AppLogger,
  toolName: string,
  correlationId: string,
  startMs: number,
  staffId?: string,
  nonprofitId?: string,
) {
  const appErr = toAppError(err);
  const payload = toPublicErrorPayload(appErr, correlationId);
  const durationMs = Date.now() - startMs;

  const isAuthError =
    appErr.code === 'IDENTITY_REQUIRED' ||
    appErr.code === 'UNKNOWN_IDENTITY' ||
    appErr.code === 'INACTIVE_IDENTITY' ||
    appErr.code === 'PERMISSION_DENIED';

  logEvent(
    logger,
    appErr.code === 'INTERNAL_ERROR' || appErr.code === 'DATABASE_ERROR' ? 'error' : 'warn',
    'business.operation.failed',
    {
      correlationId,
      toolName,
      staffId,
      nonprofitId,
      outcome: isAuthError ? 'denied' : 'failure',
      durationMs,
      errorCode: appErr.code,
    },
  );

  if (appErr.code === 'INTERNAL_ERROR' || appErr.code === 'DATABASE_ERROR') {
    logger.error(
      {
        event: 'business.operation.failed',
        correlationId,
        toolName,
        errorCode: appErr.code,
        errName: appErr.cause instanceof Error ? appErr.cause.name : typeof appErr.cause,
        errMessage: appErr.cause instanceof Error ? appErr.cause.message : undefined,
      },
      'Internal error details captured server-side',
    );
  }

  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    structuredContent: {
      ok: false as const,
      correlationId,
      error: payload.error,
    },
  };
}

/**
 * Shared MCP execution wrapper: generates correlationId, resolves trusted identity,
 * invokes controller handler, and formats structured success or safe error envelopes.
 */
export function executeTool<TInput, TData extends Record<string, unknown>>(
  deps: ServerDependencies,
  toolName: string,
  input: TInput,
  handler: (ctx: OperationContext, parsed: TInput) => TData,
) {
  const correlationId = crypto.randomUUID();
  const startMs = Date.now();
  let staffId: string | undefined;
  let nonprofitId: string | undefined;

  logEvent(deps.logger, 'info', 'mcp.tool.invoked', {
    correlationId,
    toolName,
  });

  try {
    const actor = resolveActor(deps.db, deps.config.actorId, deps.logger, correlationId, toolName);
    staffId = actor.staffId;
    nonprofitId = actor.nonprofitId;

    const ctx: OperationContext = {
      db: deps.db,
      actor,
      logger: deps.logger,
      correlationId,
      toolName,
      maxBusyRetries: deps.config.maxBusyRetries,
    };

    const data = handler(ctx, input);
    return buildSuccessResult(correlationId, data);
  } catch (err) {
    return buildErrorResult(err, deps.logger, toolName, correlationId, startMs, staffId, nonprofitId);
  }
}
