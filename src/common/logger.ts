import pino, { type DestinationStream, type Logger } from 'pino';

export type LogEventName =
  | 'application.startup'
  | 'mcp.tool.invoked'
  | 'identity.resolved'
  | 'authorization.denied'
  | 'database.transaction.started'
  | 'database.transaction.committed'
  | 'database.transaction.rolled_back'
  | 'business.operation.completed'
  | 'business.operation.failed'
  | 'application.shutdown';

export interface LogContext {
  correlationId?: string;
  toolName?: string;
  operation?: string;
  staffId?: string;
  nonprofitId?: string;
  role?: string;
  entityType?: string;
  entityId?: string;
  outcome?: 'success' | 'failure' | 'denied';
  durationMs?: number;
  errorCode?: string;
  attempt?: number;
  reason?: string;
  metadata?: Record<string, string | number | boolean | null>;
}

const REDACT_PATHS = [
  'email',
  'phone',
  'address',
  'ssn',
  'token',
  'authorization',
  'secret',
  'password',
  'apiKey',
  'fullName',
  'full_name',
  'displayName',
  'display_name',
  'notes',
  'purpose',
  '*.email',
  '*.phone',
  '*.address',
  '*.ssn',
  '*.token',
  '*.authorization',
  '*.secret',
  '*.password',
  '*.apiKey',
  '*.fullName',
  '*.full_name',
  '*.displayName',
  '*.display_name',
  '*.notes',
  '*.purpose',
];

export type AppLogger = Logger;

/**
 * Creates a structured JSON logger that writes strictly to stderr (fd 2) by default
 * so MCP stdio protocol output on stdout (fd 1) is never polluted.
 */
export function createLogger(level: string = 'info', destination?: DestinationStream): AppLogger {
  const target: DestinationStream = destination ?? pino.destination({ dest: 2, sync: true });
  return pino(
    {
      level,
      timestamp: pino.stdTimeFunctions.isoTime,
      base: { service: 'community-bridge-mcp' },
      formatters: {
        level(label) {
          return { level: label };
        },
      },
      redact: {
        paths: REDACT_PATHS,
        censor: '[REDACTED]',
      },
    },
    target,
  );
}

export function logEvent(
  logger: AppLogger,
  level: 'info' | 'warn' | 'error' | 'debug',
  event: LogEventName,
  context: LogContext = {},
): void {
  logger[level]({ event, ...context }, event);
}
