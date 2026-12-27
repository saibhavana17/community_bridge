# Community Bridge — Emergency Assistance Funding MCP Server Specification

**Version:** 1.0  
**Scope:** Local stdio MCP server for emergency financial assistance tracking (USD, simulated payments, fixture identity).

## 1. Purpose, Actors, and Non-Goals

Community Bridge enables independent nonprofits to track grant-funded emergency assistance (rent, utilities, transportation) through MCP-compatible clients instead of spreadsheets.

| Role | DB Value | Allowed Actions (within own nonprofit only) |
| --- | --- | --- |
| Case Worker | `CASE_WORKER` | Read participants, funding sources/summaries, requests; create `PENDING` requests |
| Program Manager | `PROGRAM_MANAGER` | Read participants, funding sources/summaries, requests; approve or reject `PENDING` requests |
| Finance | `FINANCE` | Read participants, funding sources/summaries, requests; record payment for `APPROVED` requests |

**Out of scope:** UI/frontend, real payment rails, OAuth/SSO implementation, remote HTTP hosting, LLM/agent orchestration, MCP resources/prompts, participant intake, grant applications, partial payments, cancellations, refunds, external payment failures, multi-currency.

## 2. Requirements

### Business Requirements (`BR`)
- **BR-001** Every request starts in `PENDING`; creating a request does not reserve or deduct funds.
- **BR-002** Allowed state transitions are strictly `PENDING -> APPROVED -> PAID` and `PENDING -> REJECTED`. No other transitions are allowed.
- **BR-003** Request `amount`, `participant`, `funding_source`, `nonprofit`, and `purpose` are immutable after creation.
- **BR-004** Approving a `PENDING` request reserves its full amount and fails with `INSUFFICIENT_FUNDS` if `available < amount`.
- **BR-005** Rejecting a `PENDING` request leaves committed, paid, and available funding unchanged.
- **BR-006** Paying an `APPROVED` request moves its full amount from committed to paid without reducing available a second time.
- **BR-007** Each transition (`APPROVE`, `REJECT`, `PAY`) may succeed at most once per request; repeating the same action returns `DUPLICATE_OPERATION`, and incompatible transitions return `INVALID_STATE_TRANSITION`.
- **BR-008** Funding totals are derived from authoritative `assistance_requests` rows using integer cents:
  - `committed = SUM(amount_cents WHERE status = 'APPROVED')`
  - `paid = SUM(amount_cents WHERE status = 'PAID')`
  - `available = allocation_cents - committed - paid`
  - Invariant: `available + committed + paid === allocation`

### Functional Requirements (`FR`)
- **FR-001** Monetary inputs are decimal strings validated strictly (`/^(0|[1-9]\d*)(\.\d{1,2})?$/`), converted to integer cents via `BigInt`, must be `> 0` and `<= Number.MAX_SAFE_INTEGER`, and returned formatted to two decimal places (e.g., `"100.50"`). No floats or silent rounding.
- **FR-002** `create_assistance_request` validates that participant and funding source exist in the actor's nonprofit and persists a `PENDING` request plus a `CREATE` audit record atomically.
- **FR-003** `approve_assistance_request` executes in a `BEGIN IMMEDIATE` transaction: verify role, fetch tenant-scoped request, assert `PENDING`, compute available funding via SQL aggregation, assert sufficient funds, conditionally update `WHERE id = ? AND nonprofit_id = ? AND status = 'PENDING'`, insert `APPROVE` audit record, commit.
- **FR-004** `reject_assistance_request` executes in a `BEGIN IMMEDIATE` transaction: verify role, fetch tenant-scoped request, assert `PENDING`, conditionally update to `REJECTED`, insert `REJECT` audit record, commit.
- **FR-005** `record_payment` executes in a `BEGIN IMMEDIATE` transaction: verify role, fetch tenant-scoped request, assert `APPROVED`, conditionally update to `PAID` with full amount (and optional `paymentReference`), insert `PAY` audit record, commit.
- **FR-006** Seed data provides two nonprofits (`nonprofit-harbor`, `nonprofit-valley`), 5 participants, 3 funding sources, 7 staff (including all 3 active roles per nonprofit plus `inactive-worker-1`), and representative requests/audits. Reset/seed is a separate command (`pnpm db:reset`), never run on normal startup.

### Security Requirements (`SEC`)
- **SEC-001** Every tenant-owned query is scoped to the authenticated actor's `nonprofit_id`. Cross-tenant IDs return `NOT_FOUND` (avoiding cross-tenant ID enumeration) and leave state unchanged.
- **SEC-002** Identity is resolved strictly from `MCP_ACTOR_ID` against the `staff` table; missing (`IDENTITY_REQUIRED`), unknown (`UNKNOWN_IDENTITY`), or inactive (`INACTIVE_IDENTITY`) identities fail closed.
- **SEC-003** Tool inputs reject unknown properties (Zod `.strict()`), so callers cannot supply `staffId`, `role`, or `nonprofitId` to escalate or impersonate.
- **SEC-004** Explicit server-side RBAC enforces role permissions per operation; denied calls return `PERMISSION_DENIED` and emit `authorization.denied`.
- **SEC-005** Parameterized SQL is used everywhere in `src/db/queries/`; no dynamic SQL interpolation from caller input.
- **SEC-006** Error responses expose stable error codes and safe messages only—never stack traces, SQL statements, or internal paths.

### Database & Concurrency Requirements (`DB`)
- **DB-001** Six tables: `nonprofits`, `staff`, `participants`, `funding_sources`, `assistance_requests`, `audit_logs`, with primary keys, `CHECK` constraints, `UNIQUE (id, nonprofit_id)` constraints, indexes, UTC timestamps, and `PRAGMA foreign_keys = ON`.
- **DB-002** Composite foreign keys enforce tenant integrity across `assistance_requests` (`participant_id`, `funding_source_id`, actor staff columns) and `audit_logs` (`actor_staff_id`) referencing `(id, nonprofit_id)`.
- **DB-003** `funding_sources` stores only `allocation_cents`; no mutable `committed` or `paid` columns exist.
- **DB-004** SQLite trigger prevents updating immutable columns (`nonprofit_id`, `participant_id`, `funding_source_id`, `amount_cents`, `purpose`, `created_by_staff_id`, `created_at`) on `assistance_requests`.
- **DB-005** WAL mode, `busy_timeout`, `BEGIN IMMEDIATE`, and bounded retries for `SQLITE_BUSY`/`SQLITE_LOCKED` (retrying only after rollback, never retrying business failures) serialize concurrent mutations so competing approvals cannot overspend. Exhausted retries return `CONCURRENCY_CONFLICT`.

### MCP Interface Requirements (`MCP`)
- **MCP-001** Official `@modelcontextprotocol/sdk` (`1.32.3`) over stdio transport with stdout reserved exclusively for protocol messages. `dotenv` runs with `quiet: true` to prevent banner pollution.
- **MCP-002** Exactly 10 discoverable tools, each with title, description, strict Zod `inputSchema`, Zod `outputSchema`, annotations (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), and structured responses (`{ ok: true, correlationId, data }` or `{ ok: false, correlationId, error: { code, message, correlationId } }` with `isError: true`):
  1. `list_participants` — read (all roles); optional `limit` (1–100, default 50)
  2. `get_participant` — read (all roles); `participantId`
  3. `list_funding_sources` — read (all roles); optional `limit` (1–100, default 50)
  4. `get_funding_summary` — read (all roles); `fundingSourceId`
  5. `list_assistance_requests` — read (all roles); optional `status`, `fundingSourceId`, `participantId`, `limit`
  6. `get_assistance_request` — read (all roles); `requestId`
  7. `create_assistance_request` — `CASE_WORKER`; `participantId`, `fundingSourceId`, `amount`, `purpose`, optional `notes`
  8. `approve_assistance_request` — `PROGRAM_MANAGER`; `requestId`
  9. `reject_assistance_request` — `PROGRAM_MANAGER`; `requestId`, optional `reason`
  10. `record_payment` — `FINANCE`; `requestId`, optional `paymentReference`
- **MCP-003** Stable error codes: `INVALID_INPUT`, `IDENTITY_REQUIRED`, `UNKNOWN_IDENTITY`, `INACTIVE_IDENTITY`, `PERMISSION_DENIED`, `NOT_FOUND`, `INSUFFICIENT_FUNDS`, `INVALID_STATE_TRANSITION`, `DUPLICATE_OPERATION`, `CONCURRENCY_CONFLICT`, `DATABASE_ERROR`, `INTERNAL_ERROR`.

### Logging & Audit Requirements (`LOG`)
- **LOG-001** Pino structured JSON logs go strictly to `stderr` with UTC ISO timestamps, correlation ID, event name, tool name, staff ID, nonprofit ID, outcome, duration, and error code where applicable.
- **LOG-002** Core events: `application.startup`, `mcp.tool.invoked`, `identity.resolved`, `authorization.denied`, `database.transaction.started`, `database.transaction.committed`, `database.transaction.rolled_back`, `business.operation.completed`, `business.operation.failed`, `application.shutdown`.
- **LOG-003** Pino redaction prevents secrets, tokens, emails, phones, names, addresses, notes, purposes, and sensitive payloads from appearing in logs.
- **LOG-004** `audit_logs` records `id`, `action` (`CREATE` | `APPROVE` | `REJECT` | `PAY`), `entity_type`, `entity_id`, `actor_staff_id`, `nonprofit_id`, `before_state`, `after_state`, `correlation_id`, and `created_at`, written atomically inside the mutation transaction with the same `correlation_id` as Pino logs. Rolled-back operations leave no audit row.

### Testing & Non-Functional Requirements (`TEST`, `NFR`)
- **TEST-001** Automated Vitest suites (`30` tests across `6` files) cover money conversion, business rules, authorization/tenant isolation, multi-connection concurrency (`worker_threads` + `SharedArrayBuffer` barrier), logging/stderr separation/redaction, and real MCP stdio E2E tests via official `Client`.
- **NFR-001** TypeScript `strict` mode (`noImplicitAny`, `noUncheckedIndexedAccess`, `noUnusedLocals`), no `any`, pinned exact dependency versions (including `better-sqlite3@12.11.1` for prebuilt Windows binaries), and clean layered folder separation under `src/`.

## 3. Layered Architecture

```text
src/
├── index.ts                              # Bootstrap, stdio transport, graceful shutdown
├── common/                               # config, errors, logger, money, schemas, types
├── db/
│   ├── connection.ts                     # SQLite WAL connection & BEGIN IMMEDIATE retry wrapper
│   └── queries/                          # Parameterized raw SQL (audit, funding, participant, request, staff)
├── services/                             # Business rules, RBAC, transactions, audit orchestration
├── controllers/                          # Thin domain handlers delegating to services
├── routers/
│   └── tool.router.ts                    # Registers the 10 MCP tools -> controllers
└── mcp/
    ├── server.ts                         # McpServer factory
    ├── tool-definitions.ts               # Tool metadata, Zod schemas, MCP annotations
    └── tool-handler.ts                   # Correlation ID, auth resolution, logging, response envelope
```

Request flow: `StdioServerTransport` → `mcp/server.ts` → `routers/tool.router.ts` → `mcp/tool-handler.ts` → `controllers/*` → `services/*` → `db/queries/*`.

## 4. Data Model Summary

```text
nonprofits (id PK, name, slug UNIQUE, created_at)
staff (id PK, nonprofit_id FK, role CHECK, display_name, email UNIQUE, is_active CHECK, created_at, UNIQUE(id, nonprofit_id))
participants (id PK, nonprofit_id FK, full_name, email, phone, status CHECK, created_at, UNIQUE(id, nonprofit_id))
funding_sources (id PK, nonprofit_id FK, name, code, allocation_cents CHECK(>0), is_active, created_at, UNIQUE(id, nonprofit_id), UNIQUE(nonprofit_id, code))
assistance_requests (id PK, nonprofit_id FK, participant_id, funding_source_id, amount_cents CHECK(>0), purpose, notes,
  status CHECK(PENDING|APPROVED|REJECTED|PAID), created_by_staff_id, approved_by_staff_id, approved_at,
  rejected_by_staff_id, rejected_at, rejection_reason, paid_by_staff_id, paid_at, payment_reference,
  created_at, updated_at, composite FKs to participants/funding_sources/staff, immutability trigger)
audit_logs (id PK, nonprofit_id FK, actor_staff_id, action CHECK(CREATE|APPROVE|REJECT|PAY),
  entity_type, entity_id, before_state, after_state, correlation_id, created_at, composite FK to staff)
```

## 5. Production Security Path (Beyond Assessment)

Fixture env auth (`MCP_ACTOR_ID`) is an assessment-only simplification. In production over HTTP/Streamable HTTP:
1. Terminate TLS and authenticate callers via OAuth 2.0 / OIDC (JWT access tokens verified against issuer JWKS, `aud`, `exp`, `iss`, and scopes).
2. Map the verified subject (`sub`) server-side to an active staff record, role, and single `nonprofit_id` (or validated org claim), ignoring caller-supplied identity arguments.
3. Enforce least-privilege tool scopes, short-lived tokens, secret rotation, rate limiting, and centralized immutable audit log shipping.

## 6. Version History

- **v1.0:** Specification for the layered Community Bridge MCP Server (`common/`, `db/queries/`, `services/`, `controllers/`, `routers/`, `mcp/`).
