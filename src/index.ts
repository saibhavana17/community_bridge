import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import fs from 'node:fs';
import { loadConfig } from './common/config.js';
import { createLogger, logEvent } from './common/logger.js';
import { openDatabase } from './db/connection.js';
import { createMcpServer } from './mcp/server.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);

  if (!fs.existsSync(config.databasePath)) {
    logEvent(logger, 'error', 'application.startup', {
      outcome: 'failure',
      errorCode: 'DATABASE_ERROR',
      reason: 'database_file_missing_run_db_reset',
    });
    process.exitCode = 1;
    return;
  }

  // Normal startup never resets or overwrites existing data (FR-006).
  const db = openDatabase({
    databasePath: config.databasePath,
    busyTimeoutMs: config.busyTimeoutMs,
    fileMustExist: true,
  });

  const server = createMcpServer({ db, config, logger });
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  const shutdown = async (reason: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logEvent(logger, 'info', 'application.shutdown', {
      outcome: 'success',
      reason,
    });
    try {
      await server.close();
    } catch {
      // Closing during signal teardown; ignore transport close errors.
    }
    try {
      db.close();
    } catch {
      // Already closed.
    }
  };

  process.once('SIGINT', () => {
    void shutdown('sigint').finally(() => process.exit(0));
  });
  process.once('SIGTERM', () => {
    void shutdown('sigterm').finally(() => process.exit(0));
  });
  process.stdin.once('end', () => {
    void shutdown('stdin_end');
  });

  logEvent(logger, 'info', 'application.startup', {
    outcome: 'success',
    metadata: {
      transport: 'stdio',
      actorConfigured: config.actorId !== undefined,
    },
  });

  await server.connect(transport);
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`${JSON.stringify({ event: 'application.startup', outcome: 'failure', error: message })}\n`);
  process.exit(1);
});
