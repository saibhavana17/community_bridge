import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve project root from both src/common/ and dist/src/common/.
const srcDir = path.dirname(__dirname);
export const PROJECT_ROOT = path.resolve(
  path.basename(path.dirname(srcDir)) === 'dist' ? path.join(srcDir, '..', '..') : path.join(srcDir, '..'),
);

export const DEFAULT_DATABASE_PATH = path.join(PROJECT_ROOT, 'data', 'community-bridge.sqlite');
export const SCHEMA_SQL_PATH = path.join(PROJECT_ROOT, 'database', 'schema.sql');

export interface AppConfig {
  actorId: string | undefined;
  databasePath: string;
  busyTimeoutMs: number;
  maxBusyRetries: number;
  logLevel: string;
}

let dotenvLoaded = false;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (!dotenvLoaded && env === process.env) {
    dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });
    dotenvLoaded = true;
  }

  const rawActorId = env.MCP_ACTOR_ID?.trim();
  const actorId = rawActorId && rawActorId.length > 0 ? rawActorId : undefined;

  const rawDbPath = env.DATABASE_PATH?.trim();
  const databasePath = rawDbPath && rawDbPath.length > 0 ? path.resolve(rawDbPath) : DEFAULT_DATABASE_PATH;

  const parsedTimeout = Number.parseInt(env.SQLITE_BUSY_TIMEOUT_MS ?? '5000', 10);
  const busyTimeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout >= 0 ? parsedTimeout : 5000;

  const parsedRetries = Number.parseInt(env.SQLITE_MAX_BUSY_RETRIES ?? '5', 10);
  const maxBusyRetries = Number.isFinite(parsedRetries) && parsedRetries >= 0 && parsedRetries <= 20 ? parsedRetries : 5;

  const logLevel = env.LOG_LEVEL?.trim() || 'info';

  return {
    actorId,
    databasePath,
    busyTimeoutMs,
    maxBusyRetries,
    logLevel,
  };
}
