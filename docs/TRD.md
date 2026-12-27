# Technical Requirements & Design Document (TRD) — Community Bridge MCP Server

**Source of truth:** Reflects the exact implemented repository (`package.json`, `tsconfig.json`, `database/schema.sql`, `src/`, `scripts/`, `tests/`).

## 1. Technology Stack

| Area | Package / Tool | Exact Pinned Version | Purpose |
| --- | --- | --- | --- |
| Runtime | Node.js | `>=22.0.0` (verified `v24.13.0`) | ESM execution, `node:worker_threads`, `Atomics`, `node:crypto` |
| Language | TypeScript | `7.1.2` | Strict static typing (`strict`, `noImplicitAny`, `noUncheckedIndexedAccess`) |
| Package manager | `pnpm` | `10.33.2` (`packageManager`) | Reproducible lockfile installs and scripts |
| MCP SDK | `@modelcontextprotocol/sdk` | `1.32.3` | `McpServer`, `StdioServerTransport`, `Client`, `StdioClientTransport` |
| Database | SQLite via `better-sqlite3` | `12.11.1` | Synchronous raw SQL, prepared statements, `BEGIN IMMEDIATE`, WAL mode (pinned to v12 for prebuilt Windows binaries) |
| Validation | `zod` | `4.6.7` | Strict `.strict()` input schemas and `outputSchema` contracts |
| Logging | `pino` | `10.4.0` | Structured UTC JSON logs to `stderr` with field redaction |
| Config | `dotenv` | `18.0.10` | Loads `.env` with `quiet: true` (prevents stdout pollution) |
| Testing | `vitest` | `5.1.2` | Unit, security, concurrency, logging, and E2E suites |
| Dev runner | `tsx` | `4.23.16` | Direct TypeScript execution for `dev`, `db:reset`, `demo` |
| Types | `@types/better-sqlite3`, `@types/node` | `9.6.0`, `26.6.12` | Type definitions |

No ORM is used. Dependencies are pinned exactly (no `^` or `~`).

## 2. System Requirements & Environment Variables

| Variable | Required | Default | Behavior (`src/common/config.ts`) |
| --- | --- | --- | --- |
| `MCP_ACTOR_ID` | Yes (fails closed if missing) | `undefined` | Trimmed fixture staff ID resolved against `staff.id` on every tool call |
| `DATABASE_PATH` | No | `<PROJECT_ROOT>/data/community-bridge.sqlite` | Resolved via `path.resolve()`; must already exist at server startup |
| `SQLITE_BUSY_TIMEOUT_MS` | No | `5000` | Passed to `PRAGMA busy_timeout` |
| `SQLITE_MAX_BUSY_RETRIES` | No | `5` (clamped `0..20`) | Max full-transaction retries on `SQLITE_BUSY`/`SQLITE_LOCKED` |
| `LOG_LEVEL` | No | `info` | Passed to Pino (`silent` suppresses stderr logs) |

`PROJECT_ROOT` is computed relative to `src/common/config.ts` (handling both `src/common/` and `dist/src/common/`), so startup works regardless of the caller's working directory.

## 3. Folder-Based Architecture

Actual repository tree (excluding `node_modules/` and `dist/`):

```text
Community Bridge/
├── .env.example
├── .gitignore
├── .mcp.json.example
├── package.json
├── pnpm-lock.yaml
├── tsconfig.json
├── vitest.config.ts
├── README.md
├── data/
│   └── community-bridge.sqlite
├── database/
│   └── schema.sql
├── docs/
│   ├── PRD.md
│   ├── TRD.md
│   ├── HLD.md
│   ├── LLD.md
│   ├── FLOWS.md
│   ├── GUIDE.md
│   ├── SPEC.md
│   ├── TRACEABILITY.md
│   └── diagrams/
├── scripts/
│   ├── demo.ts
│   └── reset-db.ts
├── src/
│   ├── index.ts
│   ├── common/
│   │   ├── config.ts
│   │   ├── errors.ts
│   │   ├── logger.ts
│   │   ├── money.ts
│   │   ├── schemas.ts
│   │   └── types.ts
│   ├── db/
│   │   ├── connection.ts
│   │   └── queries/
│   │       ├── audit.queries.ts
│   │       ├── funding.queries.ts
│   │       ├── participant.queries.ts
│   │       ├── request.queries.ts
│   │       └── staff.queries.ts
│   ├── services/
│   │   ├── assistance-request.service.ts
│   │   ├── auth.service.ts
│   │   ├── funding.service.ts
│   │   └── participant.service.ts
│   ├── controllers/
│   │   ├── assistance-request.controller.ts
│   │   ├── funding.controller.ts
│   │   └── participant.controller.ts
│   ├── routers/
│   │   └── tool.router.ts
│   └── mcp/
│       ├── server.ts
│       ├── tool-definitions.ts
│       └── tool-handler.ts
└── tests/
    ├── business.test.ts
    ├── concurrency.test.ts
    ├── helpers.ts
    ├── logging.test.ts
    ├── mcp.e2e.test.ts
    ├── money.test.ts
    └── security.test.ts
```

| Folder | Responsibility | Key Exports / Files | Interacts With |
| --- | --- | --- | --- |
| `src/index.ts` | Process bootstrap, DB existence check, stdio transport connection, `SIGINT`/`SIGTERM`/`stdin end` shutdown | `main()` (module entrypoint) | `common/config`, `common/logger`, `db/connection`, `mcp/server` |
| `src/common/` | Shared cross-cutting config, errors, logging, `BigInt` money helpers, Zod schemas, TS domain types | `loadConfig`, `AppError`, `createLogger`, `parseDollarsToCents`, `formatCentsToDollars`, all input/output Zod schemas, domain interfaces | Imported by all layers; no upward imports |
| `src/db/` | SQLite connection setup (`WAL`, `foreign_keys = ON`, `busy_timeout`), `BEGIN IMMEDIATE` retry wrapper, and pure parameterized raw SQL modules | `openDatabase`, `applySchema`, `runImmediateTransaction`; 5 `*.queries.ts` files | Uses `common/`; called by `services/` and `scripts/` |
| `src/services/` | Identity resolution, explicit RBAC, business rules, state transitions, financial invariants, transactional audit logging | `resolveActor`, `requireRole`, `listParticipants`, `getParticipant`, `computeFundingSummary`, `listFundingSources`, `getFundingSummary`, `listAssistanceRequests`, `getAssistanceRequest`, `createAssistanceRequest`, `approveAssistanceRequest`, `rejectAssistanceRequest`, `recordPayment` | Calls `db/connection` & `db/queries/`; uses `common/` |
| `src/controllers/` | Thin domain handlers forwarding `(ctx, args)` to services | `handleListParticipants`, `handleGetParticipant`, `handleListFundingSources`, `handleGetFundingSummary`, `handleListAssistanceRequests`, `handleGetAssistanceRequest`, `handleCreateAssistanceRequest`, `handleApproveAssistanceRequest`, `handleRejectAssistanceRequest`, `handleRecordPayment` | Called by `routers/tool.router.ts`; calls `services/` |
| `src/routers/` | Registers the 10 MCP tools on `McpServer` and dispatches via `executeTool()` | `registerToolRoutes(server, deps)` | Uses `mcp/tool-definitions`, `mcp/tool-handler`, `controllers/` |
| `src/mcp/` | MCP server factory, tool metadata/annotations/schemas, shared execution envelope | `createMcpServer`, `TOOL_DEFINITIONS`, `executeTool`, `ServerDependencies` | Uses `routers/`, `services/auth.service`, `common/` |

## 4. Application Execution Flow

1. `src/index.ts` calls `loadConfig()` (`dotenv` with `quiet: true`) and creates the Pino stderr logger.
2. Checks `fs.existsSync(config.databasePath)`; fails cleanly with exit code `1` if missing (normal startup never auto-creates or overwrites data).
3. Calls `openDatabase({ databasePath, busyTimeoutMs, fileMustExist: true })`, enabling `foreign_keys = ON`, `busy_timeout`, `journal_mode = WAL`, and `synchronous = NORMAL`.
4. Calls `createMcpServer({ db, config, logger })` which mounts `registerToolRoutes(server, deps)` registering all 10 tools.
5. Attaches `StdioServerTransport` (`stdout` = MCP JSON-RPC only). Logs `application.startup`.
6. On each `tools/call`: SDK validates input against Zod `.strict()` schema → `tool.router.ts` → `executeTool()` assigns a UUID `correlationId` → logs `mcp.tool.invoked` → `resolveActor()` queries `staff` → controller → service (RBAC + tenant-scoped SQL / `BEGIN IMMEDIATE` + atomic audit write) → logs `business.operation.completed` → returns `{ ok: true, correlationId, data }` in both `content` text and `structuredContent` → SDK validates output against `outputSchema` (skipped on `isError: true`).
7. On `SIGINT`, `SIGTERM`, or `stdin` `end`: logs `application.shutdown`, closes MCP server and SQLite connection.

## 5. Database Design (`database/schema.sql`)

All timestamps are UTC ISO-8601 strings stored in `TEXT`. Foreign keys are enforced via `PRAGMA foreign_keys = ON`.

| Table | Columns & Constraints | Foreign Keys |
| --- | --- | --- |
| `nonprofits` | `id TEXT PK`, `name TEXT NOT NULL`, `slug TEXT NOT NULL UNIQUE`, `created_at TEXT NOT NULL` | — |
| `staff` | `id TEXT PK`, `nonprofit_id TEXT NOT NULL`, `role TEXT NOT NULL CHECK(CASE_WORKER\|PROGRAM_MANAGER\|FINANCE)`, `display_name TEXT NOT NULL`, `email TEXT NOT NULL UNIQUE`, `is_active INTEGER NOT NULL DEFAULT 1 CHECK(0\|1)`, `created_at TEXT NOT NULL`, `UNIQUE(id, nonprofit_id)` | `(nonprofit_id) -> nonprofits(id) RESTRICT` |
| `participants` | `id TEXT PK`, `nonprofit_id TEXT NOT NULL`, `full_name TEXT NOT NULL`, `email TEXT NOT NULL`, `phone TEXT NOT NULL`, `status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK(ACTIVE\|INACTIVE)`, `created_at TEXT NOT NULL`, `UNIQUE(id, nonprofit_id)`, `UNIQUE(nonprofit_id, email)` | `(nonprofit_id) -> nonprofits(id) RESTRICT` |
| `funding_sources` | `id TEXT PK`, `nonprofit_id TEXT NOT NULL`, `name TEXT NOT NULL`, `code TEXT NOT NULL`, `allocation_cents INTEGER NOT NULL CHECK(>0)`, `is_active INTEGER NOT NULL DEFAULT 1 CHECK(0\|1)`, `created_at TEXT NOT NULL`, `UNIQUE(id, nonprofit_id)`, `UNIQUE(nonprofit_id, code)` | `(nonprofit_id) -> nonprofits(id) RESTRICT` |
| `assistance_requests` | `id TEXT PK`, `nonprofit_id`, `participant_id`, `funding_source_id`, `amount_cents INTEGER CHECK(>0)`, `purpose TEXT CHECK(trim len 1..500)`, `notes TEXT CHECK(null\|len<=1000)`, `status TEXT DEFAULT 'PENDING' CHECK(PENDING\|APPROVED\|REJECTED\|PAID)`, `created_by_staff_id`, `approved_by_staff_id`, `approved_at`, `rejected_by_staff_id`, `rejected_at`, `rejection_reason TEXT CHECK(null\|len<=500)`, `paid_by_staff_id`, `paid_at`, `payment_reference TEXT CHECK(null\|len<=100)`, `created_at`, `updated_at` | `nonprofit_id -> nonprofits(id)`; composite `(participant_id, nonprofit_id) -> participants`; `(funding_source_id, nonprofit_id) -> funding_sources`; `created_by/approved_by/rejected_by/paid_by (id, nonprofit_id) -> staff` (all `RESTRICT`) |
| `audit_logs` | `id TEXT PK`, `nonprofit_id`, `actor_staff_id`, `action TEXT CHECK(CREATE\|APPROVE\|REJECT\|PAY)`, `entity_type TEXT CHECK('assistance_request')`, `entity_id TEXT`, `before_state TEXT (nullable JSON)`, `after_state TEXT (JSON)`, `correlation_id TEXT`, `created_at TEXT` | `nonprofit_id -> nonprofits(id)`; composite `(actor_staff_id, nonprofit_id) -> staff` (all `RESTRICT`) |

- **Indexes:** `idx_staff_nonprofit`, `idx_participants_nonprofit`, `idx_funding_sources_nonprofit`, `idx_requests_nonprofit_status`, `idx_requests_fund_status`, `idx_requests_participant`, `idx_audit_entity`, `idx_audit_correlation`.
- **Trigger:** `trg_assistance_requests_immutable` (`BEFORE UPDATE OF nonprofit_id, participant_id, funding_source_id, amount_cents, purpose, created_by_staff_id, created_at`) aborts updates to immutable fields.
- **No stored derived balances:** `funding_sources` has no `committed_cents`, `paid_cents`, or `available_cents` columns.
- **Initialization & seeding (`scripts/reset-db.ts`):** Deletes existing `.sqlite`, `-wal`, `-shm` files, opens DB, runs `applySchema()`, and seeds `nonprofit-harbor` and `nonprofit-valley` inside a `tx.immediate()` transaction. Seeded fixtures: 2 nonprofits, 7 staff (`case-worker-1`, `program-manager-1`, `finance-1`, `inactive-worker-1`, `case-worker-2`, `program-manager-2`, `finance-2`), 5 participants, 3 funding sources, 7 assistance requests, 12 audit rows.

## 6. MCP Integration (Exact 10 Tools)

All tools return `{ ok: true, correlationId, data }` on success or `{ isError: true, ok: false, correlationId, error: { code, message, correlationId } }` on handled errors. Every input schema uses Zod `.strict()`.

| Tool Name | Input Schema | Roles | Service Function | Annotations | Notable Errors |
| --- | --- | --- | --- | --- | --- |
| `list_participants` | `{ limit?: 1..100 }` | All active | `listParticipants` | readOnly, idempotent | Auth errors |
| `get_participant` | `{ participantId }` | All active | `getParticipant` | readOnly, idempotent | Auth, `NOT_FOUND` |
| `list_funding_sources` | `{ limit?: 1..100 }` | All active | `listFundingSources` | readOnly, idempotent | Auth errors |
| `get_funding_summary` | `{ fundingSourceId }` | All active | `getFundingSummary` | readOnly, idempotent | Auth, `NOT_FOUND` |
| `list_assistance_requests` | `{ status?, fundingSourceId?, participantId?, limit?: 1..100 }` | All active | `listAssistanceRequests` | readOnly, idempotent | Auth errors |
| `get_assistance_request` | `{ requestId }` | All active | `getAssistanceRequest` | readOnly, idempotent | Auth, `NOT_FOUND` |
| `create_assistance_request` | `{ participantId, fundingSourceId, amount, purpose, notes? }` | `CASE_WORKER` | `createAssistanceRequest` | mutating | Auth, `PERMISSION_DENIED`, `INVALID_INPUT`, `NOT_FOUND` |
| `approve_assistance_request` | `{ requestId }` | `PROGRAM_MANAGER` | `approveAssistanceRequest` | mutating | Auth, `PERMISSION_DENIED`, `NOT_FOUND`, `DUPLICATE_OPERATION`, `INVALID_STATE_TRANSITION`, `INSUFFICIENT_FUNDS`, `CONCURRENCY_CONFLICT` |
| `reject_assistance_request` | `{ requestId, reason? }` | `PROGRAM_MANAGER` | `rejectAssistanceRequest` | mutating | Auth, `PERMISSION_DENIED`, `INVALID_INPUT`, `NOT_FOUND`, `DUPLICATE_OPERATION`, `INVALID_STATE_TRANSITION`, `CONCURRENCY_CONFLICT` |
| `record_payment` | `{ requestId, paymentReference? }` | `FINANCE` | `recordPayment` | mutating | Auth, `PERMISSION_DENIED`, `INVALID_INPUT`, `NOT_FOUND`, `DUPLICATE_OPERATION`, `INVALID_STATE_TRANSITION`, `CONCURRENCY_CONFLICT` |

## 7. Security, Money, Concurrency, Logging & Errors

- **Authentication (`src/services/auth.service.ts`):** Reads `config.actorId` (from `MCP_ACTOR_ID`); rejects missing (`IDENTITY_REQUIRED`), unknown (`UNKNOWN_IDENTITY`), and inactive (`INACTIVE_IDENTITY`). Spoofed identity fields passed in tool args are rejected by `.strict()` schemas.
- **Authorization & Tenant Isolation:** `requireRole()` explicitly checks allowed roles. Every tenant query filters on `nonprofit_id = ?`, backed by composite foreign keys at the SQLite layer. Parameterized prepared statements are used exclusively.
- **Money (`src/common/money.ts`):** `parseDollarsToCents()` validates `/^(0|[1-9]\d*)(\.\d{1,2})?$/` and converts via `BigInt` (`> 0n` and `<= Number.MAX_SAFE_INTEGER`). `formatCentsToDollars()` converts non-negative safe integer cents back to exact two-decimal USD strings using `BigInt`.
- **Transactions & Concurrency (`src/db/connection.ts`):** `runImmediateTransaction()` wraps `db.transaction(work).immediate()` (`BEGIN IMMEDIATE`). On `SQLITE_BUSY`/`SQLITE_LOCKED` (after SQLite rollback), sleeps synchronously using `Atomics.wait()` with exponential backoff (`min(10 * 2^(attempt-1), 200) + random(0..14) ms`) up to `maxBusyRetries` (default `5`). Business errors are never retried. Conditional updates (`WHERE id = ? AND nonprofit_id = ? AND status = ...`) verify `changes === 1`.
- **Logging (`src/common/logger.ts`):** Pino writes JSON lines to fd `2` (`stderr`, `sync: true`) with UTC ISO timestamps (`pino.stdTimeFunctions.isoTime`), `service: "community-bridge-mcp"`, and redaction (`[REDACTED]`) for `email`, `phone`, `address`, `ssn`, `token`, `authorization`, `secret`, `password`, `apiKey`, `fullName`, `full_name`, `displayName`, `display_name`, `notes`, `purpose` (plus nested `*.<field>` paths). Core 10 events: `application.startup`, `mcp.tool.invoked`, `identity.resolved`, `authorization.denied`, `database.transaction.started`, `database.transaction.committed`, `database.transaction.rolled_back`, `business.operation.completed`, `business.operation.failed`, `application.shutdown`.
- **Auditing (`src/db/queries/audit.queries.ts`):** Every mutation (`CREATE`, `APPROVE`, `REJECT`, `PAY`) writes an `audit_logs` row inside the same `BEGIN IMMEDIATE` transaction with the request's `correlationId`.
- **Errors (`src/common/errors.ts`):** `AppError` carries one of 12 `ErrorCode` values (`INVALID_INPUT`, `IDENTITY_REQUIRED`, `UNKNOWN_IDENTITY`, `INACTIVE_IDENTITY`, `PERMISSION_DENIED`, `NOT_FOUND`, `INSUFFICIENT_FUNDS`, `INVALID_STATE_TRANSITION`, `DUPLICATE_OPERATION`, `CONCURRENCY_CONFLICT`, `DATABASE_ERROR`, `INTERNAL_ERROR`). Internal causes/SQL/stack traces are never returned to MCP clients; unexpected `INTERNAL_ERROR` / `DATABASE_ERROR` details are logged server-side to `stderr`.

## 8. Testing & Runtime Commands

| Command | Script / Target | Actual Coverage |
| --- | --- | --- |
| `pnpm build` | `tsc -p tsconfig.json` | Strict compilation of `src/` and `scripts/` to `dist/` |
| `pnpm db:reset` | `tsx scripts/reset-db.ts` | Deterministic DB reset & two-nonprofit seed |
| `pnpm test` | `vitest run` | All 6 files / 31 tests (last verified: 31/31 passed in 24.80s) |
| `pnpm test:unit` | `money.test.ts` (6), `business.test.ts` (9) | Exact money, invariants, lifecycle, active-entity checks, immutability trigger |
| `pnpm test:security` | `security.test.ts` (6) | Fail-closed auth, RBAC, tenant isolation, `.strict()`, composite FKs, SQL injection safety |
| `pnpm test:concurrency` | `concurrency.test.ts` (2) | Separate `worker_threads` SQLite connections + `SharedArrayBuffer` barrier (`2×$700` & `4×$400` on `$1,000`) |
| `pnpm test:logging` | `logging.test.ts` (5) | UTC events, correlation ID match with `audit_logs`, rollback hygiene, Pino redaction |
| `pnpm test:e2e` | `mcp.e2e.test.ts` (3) | Official MCP `Client` over stdio (10 tools, schemas, clean stdout, multi-role lifecycle, tenant & auth checks) |
| `pnpm demo` | `tsx scripts/demo.ts` | Multi-role stdio demo on temporary DB (`create → approve → pay → summary` + cross-tenant `NOT_FOUND`) |
| `pnpm start` / `pnpm dev` | `node dist/src/index.js` / `tsx src/index.ts` | Run stdio MCP server (requires existing DB from `pnpm db:reset`) |
