import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_ROOT } from '../src/common/config.js';
import { createAssistanceRequest } from '../src/services/assistance-request.service.js';
import { getFundingSummary } from '../src/services/funding.service.js';
import { createCapturedLogger, createOpContext, createSeededTestDb, type TestDbHandle } from './helpers.js';

interface WorkerOutcome {
  requestId: string;
  correlationId: string;
  ok: boolean;
  errorCode?: string;
}

function runApproveWorker(params: {
  dbPath: string;
  requestId: string;
  correlationId: string;
  barrier: SharedArrayBuffer;
  totalWorkers: number;
}): Promise<WorkerOutcome> {
  const requestServiceUrl = pathToFileURL(
    path.join(PROJECT_ROOT, 'dist', 'src', 'services', 'assistance-request.service.js'),
  ).href;
  const dbUrl = pathToFileURL(path.join(PROJECT_ROOT, 'dist', 'src', 'db', 'connection.js')).href;
  const authUrl = pathToFileURL(path.join(PROJECT_ROOT, 'dist', 'src', 'services', 'auth.service.js')).href;
  const loggerUrl = pathToFileURL(path.join(PROJECT_ROOT, 'dist', 'src', 'common', 'logger.js')).href;
  const errorsUrl = pathToFileURL(path.join(PROJECT_ROOT, 'dist', 'src', 'common', 'errors.js')).href;

  const workerCode = `
    import { parentPort, workerData } from 'node:worker_threads';
    import { approveAssistanceRequest } from ${JSON.stringify(requestServiceUrl)};
    import { openDatabase } from ${JSON.stringify(dbUrl)};
    import { resolveActor } from ${JSON.stringify(authUrl)};
    import { createLogger } from ${JSON.stringify(loggerUrl)};
    import { toAppError } from ${JSON.stringify(errorsUrl)};

    const db = openDatabase({ databasePath: workerData.dbPath, busyTimeoutMs: 5000 });
    const logger = createLogger('silent');
    const actor = resolveActor(db, 'program-manager-1', logger, workerData.correlationId, 'approve_assistance_request');

    // Release gate: all worker connections attempt BEGIN IMMEDIATE simultaneously.
    const counter = new Int32Array(workerData.barrier);
    const arrived = Atomics.add(counter, 0, 1) + 1;
    if (arrived === workerData.totalWorkers) {
      Atomics.store(counter, 1, 1);
      Atomics.notify(counter, 1);
    } else {
      Atomics.wait(counter, 1, 0, 5000);
    }

    try {
      approveAssistanceRequest(
        { db, actor, logger, correlationId: workerData.correlationId, toolName: 'approve_assistance_request', maxBusyRetries: 5 },
        { requestId: workerData.requestId },
      );
      parentPort.postMessage({ requestId: workerData.requestId, correlationId: workerData.correlationId, ok: true });
    } catch (err) {
      const appErr = toAppError(err);
      parentPort.postMessage({
        requestId: workerData.requestId,
        correlationId: workerData.correlationId,
        ok: false,
        errorCode: appErr.code,
      });
    } finally {
      db.close();
    }
  `;

  return new Promise((resolve, reject) => {
    const worker = new Worker(workerCode, {
      eval: true,
      workerData: params,
      type: 'module',
    } as ConstructorParameters<typeof Worker>[1]);
    worker.once('message', (msg: WorkerOutcome) => resolve(msg));
    worker.once('error', reject);
    worker.once('exit', (code) => {
      if (code !== 0) {
        reject(new Error(`Worker exited with non-zero code ${code}`));
      }
    });
  });
}

describe('Concurrent SQLite BEGIN IMMEDIATE transactions', () => {
  let handle: TestDbHandle;

  beforeEach(() => {
    const distService = path.join(PROJECT_ROOT, 'dist', 'src', 'services', 'assistance-request.service.js');
    if (!fs.existsSync(distService)) {
      throw new Error('Compiled dist/ files missing. Run "pnpm build" before running concurrency tests.');
    }
    handle = createSeededTestDb();
  });

  afterEach(() => {
    handle.cleanup();
  });

  it('[DB-005] [FR-003] [BR-004] [LOG-004] allows only one of two competing $700 approvals on a $1,000 fund', async () => {
    const { logger } = createCapturedLogger('silent');
    const cw = createOpContext(handle.db, 'case-worker-1', logger, 'corr-setup');

    const reqA = createAssistanceRequest(cw, {
      participantId: 'part-harbor-1',
      fundingSourceId: 'fund-harbor-transit',
      amount: '700.00',
      purpose: 'Competing request A',
    }).request;

    const reqB = createAssistanceRequest(cw, {
      participantId: 'part-harbor-2',
      fundingSourceId: 'fund-harbor-transit',
      amount: '700.00',
      purpose: 'Competing request B',
    }).request;

    const barrier = new SharedArrayBuffer(8);
    const results = await Promise.all([
      runApproveWorker({ dbPath: handle.dbPath, requestId: reqA.id, correlationId: 'corr-approve-A', barrier, totalWorkers: 2 }),
      runApproveWorker({ dbPath: handle.dbPath, requestId: reqB.id, correlationId: 'corr-approve-B', barrier, totalWorkers: 2 }),
    ]);

    const winners = results.filter((r) => r.ok);
    const losers = results.filter((r) => !r.ok);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0]?.errorCode).toBe('INSUFFICIENT_FUNDS');

    const summary = getFundingSummary(cw, { fundingSourceId: 'fund-harbor-transit' }).summary;
    expect(summary.allocationAmount).toBe('1000.00');
    expect(summary.committedAmount).toBe('700.00');
    expect(summary.paidAmount).toBe('0.00');
    expect(summary.availableAmount).toBe('300.00');
    expect(summary.invariantValid).toBe(true);

    // Exactly one APPROVE audit record exists across both requests, matching the winner's correlation ID.
    const approveAudits = handle.db
      .prepare<[string, string], { entity_id: string; action: string; correlation_id: string }>(
        `SELECT entity_id, action, correlation_id FROM audit_logs WHERE action = 'APPROVE' AND entity_id IN (?, ?)`,
      )
      .all(reqA.id, reqB.id);

    expect(approveAudits).toHaveLength(1);
    expect(approveAudits[0]?.entity_id).toBe(winners[0]?.requestId);
    expect(approveAudits[0]?.correlation_id).toBe(winners[0]?.correlationId);
  });

  it('[DB-005] [BR-004] [BR-008] prevents overspending with 4 concurrent $400 approvals on a $1,000 fund', async () => {
    const { logger } = createCapturedLogger('silent');
    const cw = createOpContext(handle.db, 'case-worker-1', logger, 'corr-setup-4');

    const requestIds: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const req = createAssistanceRequest(cw, {
        participantId: i % 2 === 0 ? 'part-harbor-1' : 'part-harbor-2',
        fundingSourceId: 'fund-harbor-transit',
        amount: '400.00',
        purpose: `Concurrent stress request ${i + 1}`,
      }).request;
      requestIds.push(req.id);
    }

    const barrier = new SharedArrayBuffer(8);
    const results = await Promise.all(
      requestIds.map((requestId, idx) =>
        runApproveWorker({
          dbPath: handle.dbPath,
          requestId,
          correlationId: `corr-stress-${idx + 1}`,
          barrier,
          totalWorkers: 4,
        }),
      ),
    );

    const winners = results.filter((r) => r.ok);
    const losers = results.filter((r) => !r.ok);

    expect(winners).toHaveLength(2);
    expect(losers).toHaveLength(2);
    for (const loser of losers) {
      expect(loser.errorCode).toBe('INSUFFICIENT_FUNDS');
    }

    const summary = getFundingSummary(cw, { fundingSourceId: 'fund-harbor-transit' }).summary;
    expect(summary.committedAmount).toBe('800.00');
    expect(summary.availableAmount).toBe('200.00');
    expect(summary.invariantValid).toBe(true);
  });
});
