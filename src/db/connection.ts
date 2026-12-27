import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { isSqliteBusyError } from '../common/errors.js';
import { type AppLogger, logEvent } from '../common/logger.js';

export type DbInstance = Database.Database;

export interface DatabaseOptions {
  databasePath: string;
  busyTimeoutMs?: number;
  readonly?: boolean;
  fileMustExist?: boolean;
}

export function openDatabase(options: DatabaseOptions): DbInstance {
  const { databasePath, busyTimeoutMs = 5000, readonly = false, fileMustExist = false } = options;

  if (!readonly && databasePath !== ':memory:') {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  }

  const db = new Database(databasePath, { readonly, fileMustExist });
  db.pragma('foreign_keys = ON');
  db.pragma(`busy_timeout = ${Math.max(0, Math.trunc(busyTimeoutMs))}`);

  if (!readonly && databasePath !== ':memory:') {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
  }

  return db;
}

export function applySchema(db: DbInstance, schemaSqlPath: string): void {
  const sql = fs.readFileSync(schemaSqlPath, 'utf8');
  db.exec(sql);
}

export interface TransactionContext {
  correlationId: string;
  operation: string;
  staffId?: string;
  nonprofitId?: string;
  logger: AppLogger;
  maxBusyRetries?: number;
}

function sleepSync(ms: number): void {
  const buffer = new SharedArrayBuffer(4);
  const view = new Int32Array(buffer);
  Atomics.wait(view, 0, 0, ms);
}

/**
 * Executes a synchronous SQLite transaction using BEGIN IMMEDIATE.
 * On SQLITE_BUSY/SQLITE_LOCKED (after rollback), retries the entire transaction
 * with bounded jittered backoff. Business-rule errors are never retried.
 */
export function runImmediateTransaction<T>(
  db: DbInstance,
  ctx: TransactionContext,
  work: () => T,
): T {
  const maxRetries = ctx.maxBusyRetries ?? 5;
  const runTx = db.transaction(work);

  for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
    const startMs = Date.now();
    logEvent(ctx.logger, 'debug', 'database.transaction.started', {
      correlationId: ctx.correlationId,
      operation: ctx.operation,
      staffId: ctx.staffId,
      nonprofitId: ctx.nonprofitId,
      attempt,
    });

    try {
      const result = runTx.immediate();
      logEvent(ctx.logger, 'debug', 'database.transaction.committed', {
        correlationId: ctx.correlationId,
        operation: ctx.operation,
        staffId: ctx.staffId,
        nonprofitId: ctx.nonprofitId,
        attempt,
        durationMs: Date.now() - startMs,
      });
      return result;
    } catch (err) {
      const durationMs = Date.now() - startMs;
      const busy = isSqliteBusyError(err);

      logEvent(ctx.logger, busy ? 'warn' : 'debug', 'database.transaction.rolled_back', {
        correlationId: ctx.correlationId,
        operation: ctx.operation,
        staffId: ctx.staffId,
        nonprofitId: ctx.nonprofitId,
        attempt,
        durationMs,
        errorCode: busy ? 'SQLITE_BUSY' : undefined,
        reason: busy ? 'sqlite_lock_contention' : 'transaction_aborted',
      });

      if (busy && attempt <= maxRetries) {
        const baseDelayMs = Math.min(10 * Math.pow(2, attempt - 1), 200);
        const jitterMs = Math.floor(Math.random() * 15);
        sleepSync(baseDelayMs + jitterMs);
        continue;
      }

      throw err;
    }
  }

  throw new Error('Unreachable retry state');
}
