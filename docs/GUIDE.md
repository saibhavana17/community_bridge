# Community Bridge MCP Server — Developer & Testing Guide

This guide explains **how the project works**, **how to start it**, and **how to test it** step by step.

- Specification: [`docs/SPEC.md`](SPEC.md)
- Requirement traceability: [`docs/TRACEABILITY.md`](TRACEABILITY.md)

---

## 1. How the Project Works

Community Bridge is a **headless MCP (Model Context Protocol) server** using **stdio transport**. An MCP client (like Claude Desktop, Cursor, or our automated test client) spawns the server as a child process and exchanges JSON-RPC messages over:
- **`stdout`** → strictly MCP protocol responses (never logs!).
- **`stderr`** → structured JSON logs via Pino (redacted for secrets and PII).

### Request Architecture

```mermaid
flowchart LR
  Client["MCP Client (stdio)"] --> Server["mcp/server.ts"]
  Server --> Router["routers/tool.router.ts"]
  Router --> Handler["mcp/tool-handler.ts<br/>(correlationId + auth + errors)"]
  Handler --> Ctrl["controllers/*"]
  Ctrl --> Svc["services/*<br/>(RBAC + invariants + transactions)"]
  Svc --> Queries["db/queries/*<br/>(parameterized SQL)"]
  Queries --> DB[("SQLite (WAL + FK + triggers)")]
```

### Folder-by-Folder Overview

| Folder | Responsibility | Key Files |
| --- | --- | --- |
| `src/index.ts` | Startup entrypoint: loads env config, verifies DB file exists, connects stdio transport, handles graceful shutdown | `src/index.ts` |
| `src/common/` | Shared utilities used across all layers | `config.ts`, `errors.ts`, `logger.ts`, `money.ts`, `schemas.ts`, `types.ts` |
| `src/db/` | SQLite connection (`WAL`, `foreign_keys = ON`, `busy_timeout`), `BEGIN IMMEDIATE` retry wrapper, and pure raw SQL queries | `connection.ts`, `queries/*.queries.ts` |
| `src/services/` | Business logic, fail-closed auth, RBAC enforcement, financial invariant checks, transaction boundaries, and audit writes | `auth.service.ts`, `participant.service.ts`, `funding.service.ts`, `assistance-request.service.ts` |
| `src/controllers/` | Thin adapters translating validated tool inputs into service calls | `participant.controller.ts`, `funding.controller.ts`, `assistance-request.controller.ts` |
| `src/routers/` | Registers the exact 10 MCP tools and maps each tool name to its controller | `tool.router.ts` |
| `src/mcp/` | MCP SDK setup, tool schemas/descriptions/annotations, and unified response/error wrapper | `server.ts`, `tool-definitions.ts`, `tool-handler.ts` |
| `database/` | Authoritative SQLite schema (tables, composite FKs, indexes, immutability trigger) | `schema.sql` |
| `scripts/` | Repeatable DB reset/seed and end-to-end demo client | `reset-db.ts`, `demo.ts` |
| `tests/` | Automated Vitest suites (unit, security, concurrency, logging, MCP E2E) | `*.test.ts`, `helpers.ts` |

### Assistance Request Lifecycle & Money Model

```mermaid
stateDiagram-v2
  [*] --> PENDING: create_assistance_request (CASE_WORKER)
  PENDING --> APPROVED: approve_assistance_request (PROGRAM_MANAGER)
  PENDING --> REJECTED: reject_assistance_request (PROGRAM_MANAGER)
  APPROVED --> PAID: record_payment (FINANCE)
  REJECTED --> [*]
  PAID --> [*]
```

- **No stored balances:** `funding_sources` only stores `allocation_cents`. Every summary computes:
  - `committed = SUM(amount_cents WHERE status = 'APPROVED')`
  - `paid = SUM(amount_cents WHERE status = 'PAID')`
  - `available = allocation_cents - committed - paid`
- **Exact money:** Inputs are decimal strings (e.g., `"300.50"`), converted to integer cents using `BigInt` in `src/common/money.ts`. Floats are never used.
- **No overspending under concurrency:** `approve_assistance_request` runs in a `BEGIN IMMEDIATE` SQLite transaction, recalculates available funding inside the lock, checks `available >= amount`, updates with `WHERE status = 'PENDING'`, and writes an `APPROVE` audit record in the same transaction.

### Trace of a Single Call: `approve_assistance_request`

1. MCP client invokes `approve_assistance_request` with `{ "requestId": "..." }`.
2. SDK validates input against Zod `.strict()` schema (rejects unknown fields like `role` or `staffId`).
3. `tool-handler.ts` generates a `correlationId`, logs `mcp.tool.invoked` to `stderr`, and calls `auth.service.ts` to resolve `MCP_ACTOR_ID` against the `staff` table (fails closed if missing, unknown, or inactive).
4. `assistance-request.controller.ts` forwards to `assistance-request.service.ts`.
5. Service checks `PROGRAM_MANAGER` role (`PERMISSION_DENIED` otherwise).
6. Inside `runImmediateTransaction` (`BEGIN IMMEDIATE` + bounded `SQLITE_BUSY` retry):
   - Fetches the request scoped to `actor.nonprofitId` (`NOT_FOUND` if missing or another nonprofit's).
   - Checks status (`DUPLICATE_OPERATION` if already `APPROVED`; `INVALID_STATE_TRANSITION` if `PAID`/`REJECTED`).
   - Computes derived funding totals and rejects if `available < amount` (`INSUFFICIENT_FUNDS`).
   - Runs conditional `UPDATE ... WHERE status = 'PENDING'` and verifies `changes === 1`.
   - Inserts an `APPROVE` row into `audit_logs` with the **same `correlationId`**.
   - Commits (or rolls back completely on any error, leaving zero audit rows).
7. Returns `{ ok: true, correlationId, data: { request, fundingSummary } }` as both `content` JSON text and `structuredContent`.

---

## 2. How to Start the Project

### Step 1: Install dependencies

```bash
corepack enable   # optional if pnpm 10.33.2 is already active
pnpm install
```

### Step 2: Build TypeScript

```bash
pnpm build
```

This compiles `src/` and `scripts/` into `dist/` with strict TypeScript checking.

### Step 3: Initialize (or reset) the SQLite database

```bash
pnpm db:reset
```

This creates and seeds `data/community-bridge.sqlite` with:
- **Harbor Aid (`nonprofit-harbor`):** `case-worker-1`, `program-manager-1`, `finance-1`, `inactive-worker-1` (inactive), 3 participants (`part-harbor-1..3`), 2 funds (`fund-harbor-rent`, `fund-harbor-transit`), 5 sample requests.
- **Valley Care (`nonprofit-valley`):** `case-worker-2`, `program-manager-2`, `finance-2`, 2 participants (`part-valley-1..2`), 1 fund (`fund-valley-housing`), 2 sample requests.

> Normal server startup never resets or overwrites the database. Run `pnpm db:reset` whenever you want a clean starting state.

### Step 4: Start the server directly (stdio)

On **Windows PowerShell**:
```powershell
$env:MCP_ACTOR_ID="case-worker-1"
$env:DATABASE_PATH="./data/community-bridge.sqlite"
pnpm start
```

On **macOS / Linux / bash**:
```bash
MCP_ACTOR_ID=case-worker-1 DATABASE_PATH=./data/community-bridge.sqlite pnpm start
```

For development without rebuilding:
```powershell
$env:MCP_ACTOR_ID="case-worker-1"
pnpm dev
```

*(Because this is a stdio MCP server, it waits silently on `stdin` for JSON-RPC messages and logs JSON events to `stderr`. Use the demo script or an MCP client below to interact with it.)*

### Step 5: Connect an MCP Client (Claude Desktop / Cursor / etc.)

Copy [`.mcp.json.example`](../.mcp.json.example) into your MCP client configuration and replace **both** `/absolute/path/to/community-bridge` placeholders with your local folder path:

```json
{
  "mcpServers": {
    "community-bridge": {
      "command": "pnpm",
      "args": ["--dir", "/absolute/path/to/community-bridge", "exec", "tsx", "src/index.ts"],
      "env": {
        "MCP_ACTOR_ID": "case-worker-1",
        "DATABASE_PATH": "/absolute/path/to/community-bridge/data/community-bridge.sqlite",
        "LOG_LEVEL": "info"
      }
    }
  }
}
```

To test different roles or nonprofits, change `MCP_ACTOR_ID` (e.g., `program-manager-1`, `finance-1`, `case-worker-2`, `inactive-worker-1`) and restart the MCP connection.

---

## 3. How to Test the Project

### Run the end-to-end demo (recommended first check!)

```bash
pnpm demo
```

This creates an isolated temp DB, spawns real MCP stdio server processes for `case-worker-1`, `program-manager-1`, and `finance-1`, discovers all 10 tools, runs `create → approve → pay` on a \$300.00 request against a \$1,000.00 fund (\$700.00 available, invariant valid), and confirms cross-tenant denial (`NOT_FOUND`).

### Run automated Vitest suites

| Command | What it tests |
| --- | --- |
| `pnpm test` | Runs **all 6 test suites (30 tests)** |
| `pnpm test:unit` | `money.test.ts` (`BigInt` cent parsing/formatting) + `business.test.ts` (lifecycle, invariants, immutability trigger, insufficient funds, duplicate/invalid transitions) |
| `pnpm test:security` | `security.test.ts` (fail-closed auth, RBAC, cross-tenant denial, `.strict()` spoof rejection, composite FKs, SQL injection parameterization) |
| `pnpm test:concurrency` | `concurrency.test.ts` (real separate `worker_threads` SQLite connections with a `SharedArrayBuffer` barrier testing competing approvals and zero duplicate audit rows) |
| `pnpm test:logging` | `logging.test.ts` (structured UTC events, correlation ID match with `audit_logs`, rollback emits no audit row, Pino PII/secret redaction) |
| `pnpm test:e2e` | `mcp.e2e.test.ts` (official MCP `Client` over stdio verifying tool discovery, schemas, clean `stdout`/`stderr`, multi-role workflow, tenant isolation, auth failures) |

> **Important:** Run `pnpm build` before `pnpm test:concurrency`, because the worker threads import the compiled `dist/src/services/*.js` modules directly.

### Quick Troubleshooting

- **Server exits immediately on startup:** Check that `data/community-bridge.sqlite` exists (`pnpm db:reset` creates it).
- **`IDENTITY_REQUIRED` / `UNKNOWN_IDENTITY` / `INACTIVE_IDENTITY`:** Verify `MCP_ACTOR_ID` is set to an active fixture ID from the table above.
- **No output when running `pnpm start`:** Expected — stdio MCP servers speak JSON-RPC on `stdin`/`stdout`. Run `pnpm demo` or attach an MCP client.
- **Want clean fixture data again?** Run `pnpm db:reset`.
