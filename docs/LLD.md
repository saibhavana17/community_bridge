# Low-Level Design (LLD) — Community Bridge MCP Server

Implementation-level design matching the exact files, exports, queries, and control flow in `src/`.

## 1. Module Design

### `src/index.ts`
- **Responsibility:** Process bootstrap, database existence check, stdio transport binding, signal handling.
- **Key behavior:** Calls `loadConfig()`, `createLogger(config.logLevel)`, rejects missing `config.databasePath` with exit code `1` (never auto-creates/overwrites), calls `openDatabase({ ..., fileMustExist: true })`, creates `McpServer`, connects `StdioServerTransport`, registers `SIGINT`, `SIGTERM`, and `stdin` `end` handlers that log `application.shutdown` and close server + DB once (`shuttingDown` guard).

### `src/common/`

| File | Key Exports | Responsibility & Notes |
| --- | --- | --- |
| `config.ts` | `PROJECT_ROOT`, `DEFAULT_DATABASE_PATH`, `SCHEMA_SQL_PATH`, `AppConfig`, `loadConfig(env?)` | Resolves root path from both `src/common/` and `dist/src/common/`. Loads `.env` once with `dotenv.config({ quiet: true })`. Parses `MCP_ACTOR_ID`, `DATABASE_PATH`, `SQLITE_BUSY_TIMEOUT_MS` (default `5000`), `SQLITE_MAX_BUSY_RETRIES` (default `5`, clamped `0..20`), `LOG_LEVEL` (default `info`). |
| `errors.ts` | `ErrorCode`, `PublicErrorPayload`, `AppError`, `isSqliteBusyError`, `toAppError`, `toPublicErrorPayload` | Defines 12 stable error codes. `AppError` holds `code`, `publicMessage`, and optional internal `cause`. `toAppError` maps `SQLITE_BUSY`/`SQLITE_LOCKED` → `CONCURRENCY_CONFLICT`, other `SQLITE_*` → `DATABASE_ERROR`, unknown → `INTERNAL_ERROR`. |
| `logger.ts` | `LogEventName`, `LogContext`, `AppLogger`, `createLogger`, `logEvent` | Creates Pino logger targeting fd `2` (`pino.destination({ dest: 2, sync: true })`), UTC ISO timestamps, `service: 'community-bridge-mcp'`, and redaction of `email`, `phone`, `address`, `ssn`, `token`, `authorization`, `secret`, `password`, `apiKey`, `fullName`, `full_name`, `displayName`, `display_name`, `notes`, `purpose` (plus nested `*.<field>`). |
| `money.ts` | `parseDollarsToCents(input)`, `formatCentsToDollars(cents)` | Strict regex `/^(0|[1-9]\d*)(\.\d{1,2})?$/`; parses whole/fractional parts via `BigInt`; rejects `<= 0n` and `> BigInt(Number.MAX_SAFE_INTEGER)`; formats safe non-negative integer cents to `"dollars.cc"`. Zero floating-point math. |
| `schemas.ts` | 10 `*InputSchema`s, entity/error schemas, `buildToolResultOutputSchema`, 7 `*OutputSchema`s | All input schemas use `.strict()` to reject unknown/spoofed fields. `ListLimitSchema` defaults to `50` (`int`, `1..100`). `CreateAssistanceRequestInputSchema.amount` carries the exact money regex. Output schemas expose `{ ok, correlationId, data?, error? }`. |
| `types.ts` | `StaffRole`, `RequestStatus`, `AuditAction`, `AuthenticatedActor`, `ParticipantRecord`, `FundingSourceRecord`, `FundingSummaryRecord`, `AssistanceRequestRecord`, `MutationResult`, `OperationContext` | Shared TypeScript contracts across layers with zero runtime code. |

### `src/db/`

| File | Key Exports | Responsibility & SQL Behavior |
| --- | --- | --- |
| `connection.ts` | `DbInstance`, `DatabaseOptions`, `openDatabase`, `applySchema`, `TransactionContext`, `runImmediateTransaction` | Sets `foreign_keys = ON`, `busy_timeout`, and (for file DBs) `journal_mode = WAL`, `synchronous = NORMAL`. `runImmediateTransaction` uses `db.transaction(work).immediate()`, logs `database.transaction.started` / `committed` / `rolled_back`, and retries only `isSqliteBusyError()` with `Atomics.wait()` exponential jittered backoff (`min(10 * 2^(attempt-1), 200) + random(0..14) ms`). |
| `queries/staff.queries.ts` | `StaffRow`, `findStaffById(db, staffId)` | `SELECT id, nonprofit_id, role, display_name, is_active FROM staff WHERE id = ?`. |
| `queries/participant.queries.ts` | `listParticipantsByNonprofit`, `findParticipantInNonprofit` | Always scoped by `nonprofit_id = ?`; maps snake_case rows to `ParticipantRecord`. |
| `queries/funding.queries.ts` | `FundingAggregationRow`, `listFundingSourcesByNonprofit`, `findFundingSourceInNonprofit`, `aggregateFundingTotals` | Single-pass conditional `SUM(CASE WHEN status = ...)` aggregation returning `committed_cents`, `paid_cents`, and counts (`pending`, `approved`, `rejected`, `paid`). |
| `queries/request.queries.ts` | `RequestListFilters`, `listRequestsByNonprofit`, `findRequestInNonprofit`, `insertAssistanceRequest`, `markRequestApproved`, `markRequestRejected`, `markRequestPaid` | Dynamic `WHERE` uses static literal predicates only; all values bound as `?`. Conditional status updates (`WHERE id = ? AND nonprofit_id = ? AND status = 'PENDING'|'APPROVED'`) return `result.changes`. |
| `queries/audit.queries.ts` | `InsertAuditLogParams`, `insertAuditLog` | Generates `aud_${crypto.randomUUID()}`; inserts `entity_type = 'assistance_request'`, JSON `before_state`/`after_state`, and `correlation_id`. |

### `src/services/`

| File | Key Exports | Logic Summary |
| --- | --- | --- |
| `auth.service.ts` | `resolveActor`, `requireRole` | Fails closed on blank (`IDENTITY_REQUIRED`), missing (`UNKNOWN_IDENTITY`), or `is_active !== 1` (`INACTIVE_IDENTITY`). Logs `authorization.denied` on every failure and `identity.resolved` on success. `requireRole` checks `allowedRoles.includes(actor.role)` and throws `PERMISSION_DENIED`. |
| `participant.service.ts` | `listParticipants`, `getParticipant` | Tenant-scoped reads; `getParticipant` throws `NOT_FOUND` if missing or foreign; logs `business.operation.completed` with duration. |
| `funding.service.ts` | `computeFundingSummary`, `listFundingSources`, `getFundingSummary` | `computeFundingSummary` fetches allocation, aggregates `committed`/`paid`/counts, computes `availableCents = allocationCents - committedCents - paidCents`, sets `invariantValid = availableCents >= 0 && availableCents + committedCents + paidCents === allocationCents`, and formats exact USD strings. Reused inside write transactions. |
| `assistance-request.service.ts` | `listAssistanceRequests`, `getAssistanceRequest`, `createAssistanceRequest`, `approveAssistanceRequest`, `rejectAssistanceRequest`, `recordPayment` | Enforces role checks, validates money/text lengths, executes all mutations inside `runImmediateTransaction`, checks conditional update `changes === 1` (`CONCURRENCY_CONFLICT`), inserts atomic `audit_logs` (`CREATE`/`APPROVE`/`REJECT`/`PAY`) with matching `correlationId`, and returns `{ request, fundingSummary }`. |

### `src/controllers/`
- `participant.controller.ts` → `handleListParticipants`, `handleGetParticipant`
- `funding.controller.ts` → `handleListFundingSources`, `handleGetFundingSummary`
- `assistance-request.controller.ts` → `handleListAssistanceRequests`, `handleGetAssistanceRequest`, `handleCreateAssistanceRequest`, `handleApproveAssistanceRequest`, `handleRejectAssistanceRequest`, `handleRecordPayment`

Controllers are intentionally thin so MCP routing stays decoupled from service logic and unit/concurrency tests can call services directly.

### `src/routers/` & `src/mcp/`

| File | Key Exports | Responsibility |
| --- | --- | --- |
| `routers/tool.router.ts` | `registerToolRoutes(server, deps)` | Calls `server.registerTool(name, TOOL_DEFINITIONS[name], (args) => executeTool(deps, name, args, controllerFn))` for all 10 tools. |
| `mcp/server.ts` | `createMcpServer(deps)`, `ServerDependencies` | Instantiates `McpServer({ name: 'community-bridge-mcp', version: '1.0.0' })` and calls `registerToolRoutes`. |
| `mcp/tool-definitions.ts` | `TOOL_DEFINITIONS` | Declarative registry of titles, descriptions, Zod `inputSchema`, Zod `outputSchema`, and MCP annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`). |
| `mcp/tool-handler.ts` | `ServerDependencies`, `executeTool` | Generates `crypto.randomUUID()` correlation ID, logs `mcp.tool.invoked`, resolves trusted actor, builds `OperationContext`, calls controller, wraps result in `{ ok: true, correlationId, data }` or catches/maps errors via `toAppError()` into `{ isError: true, ok: false, correlationId, error }` without exposing stack traces or SQL. Logs internal causes server-side only for `INTERNAL_ERROR`/`DATABASE_ERROR`. |

## 2. Transaction & Concurrency Pseudocode (`runImmediateTransaction`)

```text
for attempt in 1 .. (maxBusyRetries + 1):
  log('debug', 'database.transaction.started', { correlationId, operation, attempt })
  try:
    result = db.transaction(work).immediate()   // BEGIN IMMEDIATE ... COMMIT
    log('debug', 'database.transaction.committed', { durationMs, attempt })
    return result
  catch err:
    // better-sqlite3 automatically rolls back before re-throwing
    log(isBusy ? 'warn' : 'debug', 'database.transaction.rolled_back', { attempt })
    if isSqliteBusyError(err) and attempt <= maxBusyRetries:
      Atomics.wait(sleepBuffer, 0, 0, min(10 * 2^(attempt-1), 200) + random(0..14))
      continue
    throw err   // Business errors are NEVER retried
```

## 3. Approval & Payment State Rules Matrix

| Operation | Current Status | Outcome / Error Code |
| --- | --- | --- |
| `approve_assistance_request` | `PENDING` (funds sufficient) | `APPROVED` + `APPROVE` audit |
| `approve_assistance_request` | `PENDING` (insufficient funds) | Rollback → `INSUFFICIENT_FUNDS` |
| `approve_assistance_request` | `APPROVED` | Rollback → `DUPLICATE_OPERATION` |
| `approve_assistance_request` | `REJECTED` or `PAID` | Rollback → `INVALID_STATE_TRANSITION` |
| `reject_assistance_request` | `PENDING` | `REJECTED` + `REJECT` audit (funding unchanged) |
| `reject_assistance_request` | `REJECTED` | Rollback → `DUPLICATE_OPERATION` |
| `reject_assistance_request` | `APPROVED` or `PAID` | Rollback → `INVALID_STATE_TRANSITION` |
| `record_payment` | `APPROVED` | `PAID` + `PAY` audit (committed→paid) |
| `record_payment` | `PAID` | Rollback → `DUPLICATE_OPERATION` |
| `record_payment` | `PENDING` or `REJECTED` | Rollback → `INVALID_STATE_TRANSITION` |

## 4. Audit Record Format & Correlation

Every mutation writes an `audit_logs` record inside the same `BEGIN IMMEDIATE` transaction:
- `CREATE`: `before_state = null`, `after_state = { status, participantId, fundingSourceId, amountCents }`.
- `APPROVE`: `before_state = { status, amountCents, fundingSourceId, availableBeforeCents }`, `after_state = { status: 'APPROVED', amountCents, fundingSourceId, availableAfterCents }`.
- `REJECT`: `before_state = { status, amountCents, fundingSourceId }`, `after_state = { status: 'REJECTED', amountCents, fundingSourceId, hasReason }`.
- `PAY`: `before_state = { status, amountCents, fundingSourceId }`, `after_state = { status: 'PAID', amountCents, fundingSourceId, paymentReference }`.

`correlation_id` matches the UUID emitted in Pino logs (`mcp.tool.invoked`, `identity.resolved`, `database.transaction.*`, `business.operation.*`). Note that `reject_assistance_request` logs only `hasReason: boolean` in `audit_logs.after_state` (the optional free-text reason stays in `assistance_requests.rejection_reason`).

## 5. End-to-End Module Data Flow

```text
StdioClientTransport
  -> src/index.ts (stdio transport)
  -> src/mcp/server.ts (McpServer, SDK Zod input validation)
  -> src/routers/tool.router.ts (dispatch by tool name)
  -> src/mcp/tool-handler.ts (correlationId, logging, error envelope)
  -> src/services/auth.service.ts -> src/db/queries/staff.queries.ts (resolveActor)
  -> src/controllers/*.controller.ts (thin adapter)
  -> src/services/*.service.ts (requireRole, money/text rules, runImmediateTransaction)
  -> src/db/queries/*.queries.ts (parameterized SQLite queries & conditional updates)
  -> src/db/queries/audit.queries.ts (atomic audit write)
  -> src/db/connection.ts (COMMIT / ROLLBACK)
  -> src/mcp/tool-handler.ts ({ ok: true, correlationId, data } or safe error)
  -> SDK outputSchema validation -> stdout JSON-RPC
```

## 6. Notable Implementation Observation

In `createAssistanceRequest()` (`src/services/assistance-request.service.ts`), `findParticipantInNonprofit` and `findFundingSourceInNonprofit` verify tenant-scoped existence, but do **not** currently check `participant.status === 'ACTIVE'` or `fund.isActive === true`. This is documented transparently as a known limitation in [`docs/PRD.md`](PRD.md).
