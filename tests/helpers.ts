import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { resetDatabaseFile } from '../scripts/reset-db.js';
import { type AppLogger, createLogger } from '../src/common/logger.js';
import type { OperationContext } from '../src/common/types.js';
import { type DbInstance, openDatabase } from '../src/db/connection.js';
import { resolveActor } from '../src/services/auth.service.js';

export interface TestDbHandle {
  dir: string;
  dbPath: string;
  db: DbInstance;
  cleanup: () => void;
}

export function createSeededTestDb(): TestDbHandle {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'community-bridge-test-'));
  const dbPath = path.join(dir, 'test.sqlite');
  resetDatabaseFile(dbPath);
  const db = openDatabase({ databasePath: dbPath });

  return {
    dir,
    dbPath,
    db,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // Ignore if already closed.
      }
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface CapturedLogs {
  logger: AppLogger;
  entries: Array<Record<string, unknown>>;
  rawLines: string[];
}

export function createCapturedLogger(level = 'debug'): CapturedLogs {
  const entries: Array<Record<string, unknown>> = [];
  const rawLines: string[] = [];

  const stream = new Writable({
    write(chunk, _encoding, callback) {
      const text = chunk.toString('utf8');
      for (const line of text.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        rawLines.push(trimmed);
        entries.push(JSON.parse(trimmed) as Record<string, unknown>);
      }
      callback();
    },
  });

  const logger = createLogger(level, stream);
  return { logger, entries, rawLines };
}

export function createOpContext(
  db: DbInstance,
  actorId: string,
  logger: AppLogger,
  correlationId = 'corr-test-1',
  toolName = 'test_tool',
): OperationContext {
  const actor = resolveActor(db, actorId, logger, correlationId, toolName);
  return { db, actor, logger, correlationId, toolName };
}
