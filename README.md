# Community Bridge — Emergency Assistance Funding MCP Server

Headless stdio MCP server for Community Bridge, enabling independent nonprofits to manage grant-funded emergency assistance (rent, utilities, transportation) with strict tenant isolation, role-based access control, exact cent arithmetic, atomic SQLite transactions, structured stderr logging, and persistent audit trails.

## Prerequisites

- Node.js LTS (`>=22`, verified on `v24.13.0`)
- `pnpm` (`10.33.2` pinned via `packageManager`)

## Setup, Reset, Run, and Test Commands

```bash
corepack enable
pnpm install
pnpm build
pnpm db:reset
pnpm test
pnpm test:unit
pnpm test:security
pnpm test:concurrency
pnpm test:logging
pnpm test:e2e
pnpm demo
```

Environment variables (see [`.env.example`](.env.example)):
- `MCP_ACTOR_ID` *(required)* — trusted fixture staff ID resolved against the `staff` table.
- `DATABASE_PATH` *(optional)* — defaults to `./data/community-bridge.sqlite`.
- `SQLITE_BUSY_TIMEOUT_MS` *(optional)* — defaults to `5000`.
- `LOG_LEVEL` *(optional)* — defaults to `info` (JSON logs written strictly to `stderr`).

> Normal startup (`pnpm start` / `pnpm dev`) never resets or overwrites existing data. Always run `pnpm db:reset` explicitly to initialize or restore fixture data.  
> **Windows tip:** Disconnect Postman Desktop or any SQLite viewer holding `data/community-bridge.sqlite` open before running `pnpm db:reset` to avoid an `EBUSY` file-lock error.

## Project Architecture

`src/` follows a clean, layered architecture with no ORM and clear single-responsibility boundaries:

```text
src/
├── index.ts                             # Bootstrap, stdio transport, graceful shutdown
├── common/                              # Shared cross-cutting utilities
│   ├── config.ts                        # Env configuration & resolved paths
│   ├── errors.ts                        # AppError, ErrorCode, SQLite busy helpers
│   ├── logger.ts                        # Pino stderr logger, redaction, logEvent
│   ├── money.ts                         # Exact BigInt decimal <-> integer cents
│   ├── schemas.ts                       # Strict Zod input/output schemas
│   └── types.ts                         # Domain & OperationContext interfaces
├── db/
│   ├── connection.ts                    # SQLite WAL setup & BEGIN IMMEDIATE retry wrapper
│   └── queries/                         # Parameterized raw SQL prepared statements
│       ├── audit.queries.ts
│       ├── funding.queries.ts
│       ├── participant.queries.ts
│       ├── request.queries.ts
│       └── staff.queries.ts
├── services/                            # Business rules, RBAC, transactions, audit writes
│   ├── assistance-request.service.ts
│   ├── auth.service.ts
│   ├── funding.service.ts
│   └── participant.service.ts
├── controllers/                         # Thin handlers delegating to services
│   ├── assistance-request.controller.ts
│   ├── funding.controller.ts
│   └── participant.controller.ts
├── routers/
│   └── tool.router.ts                   # Registers the 10 MCP tools -> controllers
└── mcp/
    ├── server.ts                        # McpServer factory mounting tool router
    ├── tool-definitions.ts              # Tool titles, descriptions, schemas, annotations
    └── tool-handler.ts                  # Correlation ID, auth, logging, envelope wrapper
```

Request flow: `StdioServerTransport` → `mcp/server.ts` → `routers/tool.router.ts` → `mcp/tool-handler.ts` (correlation ID, fail-closed auth, error envelope) → `controllers/*` → `services/*` (RBAC, invariants, `BEGIN IMMEDIATE`, audit logs) → `db/queries/*` (parameterized SQL).

## Seeded Fixture Identities

| Nonprofit | Staff ID | Role | Active |
| --- | --- | --- | --- |
| Harbor Aid (`nonprofit-harbor`) | `case-worker-1` | `CASE_WORKER` | Yes |
| Harbor Aid (`nonprofit-harbor`) | `program-manager-1` | `PROGRAM_MANAGER` | Yes |
| Harbor Aid (`nonprofit-harbor`) | `finance-1` | `FINANCE` | Yes |
| Harbor Aid (`nonprofit-harbor`) | `inactive-worker-1` | `CASE_WORKER` | No (tests `INACTIVE_IDENTITY`) |
| Valley Care (`nonprofit-valley`) | `case-worker-2` | `CASE_WORKER` | Yes |
| Valley Care (`nonprofit-valley`) | `program-manager-2` | `PROGRAM_MANAGER` | Yes |
| Valley Care (`nonprofit-valley`) | `finance-2` | `FINANCE` | Yes |

Seeded funds: `fund-harbor-rent` (\$10,000.00; \$1,200.00 committed, \$300.00 paid, \$8,500.00 available), `fund-harbor-transit` (\$1,000.00; \$0.00 committed, \$0.00 paid, \$1,000.00 available), `fund-valley-housing` (\$5,000.00; \$400.00 committed, \$0.00 paid, \$4,600.00 available).

## MCP Client Configuration

Copy [`.mcp.json.example`](.mcp.json.example) to your MCP client config and replace **both** `/absolute/path/to/community-bridge` placeholders with your local checkout path. Switch `MCP_ACTOR_ID` (e.g., `case-worker-1`, `program-manager-1`, `finance-1`, `case-worker-2`) to test different roles or tenants in separate server sessions.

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

## Key Architectural & Security Decisions

- **Derived funding model (`src/services/funding.service.ts`, `src/db/queries/funding.queries.ts`):** Only `allocation_cents` is stored on `funding_sources`. `committed`, `paid`, and `available` are aggregated via SQL over `assistance_requests`, eliminating balance-counter drift and guaranteeing `available + committed + paid = allocation`.
- **Exact money (`src/common/money.ts`):** Decimal strings are strictly validated and converted to integer cents via `BigInt` (zero floats, no silent rounding).
- **Concurrency (`src/db/connection.ts`, `src/services/assistance-request.service.ts`):** SQLite runs in WAL mode with `foreign_keys = ON` and `busy_timeout`. Mutations run inside `BEGIN IMMEDIATE` transactions with bounded jittered retries only on `SQLITE_BUSY`/`SQLITE_LOCKED` (never on business errors), plus conditional `WHERE status = ...` updates checking `changes === 1`. Verified via separate `worker_threads` connections synchronized with a `SharedArrayBuffer` barrier (`tests/concurrency.test.ts`).
- **Tenant & auth boundaries (`src/services/auth.service.ts`, `src/common/schemas.ts`, `database/schema.sql`):** Identity comes solely from `MCP_ACTOR_ID` and fails closed. Zod `.strict()` schemas reject spoofed identity fields. Every query is scoped to `nonprofit_id`, backed by composite foreign keys and an immutability trigger on `assistance_requests`. Cross-tenant ID lookups return `NOT_FOUND` to avoid leaking resource existence.
- **Clean stdio & audit correlation (`src/common/logger.ts`, `src/mcp/tool-handler.ts`):** Pino writes redacted JSON logs strictly to `stderr`; `stdout` carries MCP protocol messages only. Each mutation writes an `audit_logs` row (`CREATE`/`APPROVE`/`REJECT`/`PAY`) inside the same transaction using the operation's `correlation_id`.
- **Production auth path:** Fixture auth is assessment-only. Production HTTP hosting should validate OAuth 2.0/OIDC JWTs against issuer JWKS and map verified subjects server-side to active staff roles and tenant membership (see [`docs/SPEC.md`](docs/SPEC.md#5-production-security-path-beyond-assessment)).

## Documentation

> **Quick-read entry points (~3 pages):** Start with `README.md`, [`docs/SPEC.md`](docs/SPEC.md), and [`docs/TRACEABILITY.md`](docs/TRACEABILITY.md). The remaining docs provide deeper engineering references and editable Mermaid diagrams.

- Specification: [`docs/SPEC.md`](docs/SPEC.md)
- Requirement-to-code-to-test mapping: [`docs/TRACEABILITY.md`](docs/TRACEABILITY.md)
- How it works, startup & testing guide: [`docs/GUIDE.md`](docs/GUIDE.md)
- Product requirements: [`docs/PRD.md`](docs/PRD.md)
- Technical requirements & design: [`docs/TRD.md`](docs/TRD.md)
- High-level design: [`docs/HLD.md`](docs/HLD.md)
- Low-level design: [`docs/LLD.md`](docs/LLD.md)
- System flowcharts: [`docs/FLOWS.md`](docs/FLOWS.md)
- Standalone Mermaid diagrams: [`docs/diagrams/`](docs/diagrams/)
- Future enhancements & roadmap: [`docs/ROADMAP.md`](docs/ROADMAP.md)

## AI-Assisted Development Evidence

1. **Requirements analysis & specification:** Synthesized both the attached Bonterra PDF brief and assessment requirements into one requirement-ID scheme (`BR`, `FR`, `SEC`, `DB`, `MCP`, `LOG`, `TEST`, `NFR`) before coding. Accepted `outputSchema`/`structuredContent`, inactive-staff fixture, and returning `NOT_FOUND` for cross-tenant IDs to prevent enumeration. Independently checked against all PDF deliverables before implementing `src/`.
2. **Implementation:** Implemented `database/schema.sql` (composite tenant FKs, immutability trigger), `src/common/money.ts` (`BigInt` conversion), `src/db/connection.ts` (`BEGIN IMMEDIATE` + bounded `SQLITE_BUSY` retry), and the layered `common/`, `db/queries/`, `services/`, `controllers/`, `routers/`, and `mcp/` modules. Reviewed for strict TS compliance (`noImplicitAny`, `noUncheckedIndexedAccess`), parameterized SQL, and no PII leakage in logs.
3. **Debugging & verification:** When `pnpm install` failed compiling `better-sqlite3@13.2.0` via `node-gyp` (no Visual Studio Build Tools on Windows), inspected npm metadata across v12/v13, pinned `better-sqlite3@12.11.1` (retaining `prebuild-install`), and verified clean install. Also inspected `@modelcontextprotocol/sdk@1.32.3` (`mcp.js`) and `dotenv@18.0.10` (`dist/index.d.ts`) to confirm `quiet: true` suppresses stdout banners, `normalizeObjectSchema` preserves `.strict()`, and `validateToolOutput` skips `result.isError`. Finally, fixed a real test-isolation bug caught by `tests/mcp.e2e.test.ts` where omitting `MCP_ACTOR_ID` allowed `dotenv` to fall back to a developer's local `.env` value (`inactive-worker-1`) instead of triggering `IDENTITY_REQUIRED`; explicitly passing `env.MCP_ACTOR_ID = ''` resolved it deterministically.

## Time Spent, Limitations & Next Priorities

- **Time spent (AI-agent-assisted, within the 180-minute assessment window):**
  - **~115 min active session (`12:44–14:39 IST`):** specification & architecture design, implementation, automated tests (unit, security, concurrency, logging, MCP E2E), manual Postman Desktop stdio MCP testing, Bonterra RBAC alignment, debugging, and engineering docs/diagrams (`PRD`, `TRD`, `HLD`, `LLD`, `FLOWS`, `GUIDE`, `ROADMAP`, 16 Mermaid diagrams).
  - **Plus prior offline reading & prompt preparation:** ~30–35 min estimated *(adjust if your actual prep time differed)* → **~145–150 min total**.
- **Known limitations:** Fixture env auth only (no OAuth/JWKS); single-file SQLite (single-node writer ceiling); simulated payments only (no refunds, cancellations, or partial payments); no MCP resources/prompts or UI; `concurrency.test.ts` requires `pnpm build` first because worker threads import compiled `dist/src/services/*.js`.
- **Next priorities:** Add HTTP/Streamable HTTP transport with OAuth 2.0/OIDC; migrate persistence to PostgreSQL for multi-node concurrency; add structured audit query/export tool; add CI workflow running build, tests, and dependency audit.

## Final Verification Report

| Verification | Status | Actual command | Evidence / result |
| --- | --- | --- | --- |
| TypeScript build | PASS | `pnpm build` | Exit 0 (`tsc -p tsconfig.json`, strict mode, 0 errors after clean `dist/` rebuild) |
| Database reset and seed | PASS | `pnpm db:reset` | Exit 0; created and seeded `data/community-bridge.sqlite` (2 nonprofits, 7 staff) |
| Full test suite | PASS | `pnpm test` | 6 test files passed (6), 31 tests passed (31) in 24.80s |
| Unit tests | PASS | `pnpm test:unit` | Included in `pnpm test` (`money.test.ts` 6/6, `business.test.ts` 9/9 passed) |
| Security tests | PASS | `pnpm test:security` | Included in `pnpm test` (`security.test.ts` 6/6 passed) |
| Concurrency tests | PASS | `pnpm test:concurrency` | Included in `pnpm test` (`concurrency.test.ts` 2/2 passed via separate worker SQLite connections) |
| Logging tests | PASS | `pnpm test:logging` | Included in `pnpm test` (`logging.test.ts` 5/5 passed) |
| MCP E2E tests | PASS | `pnpm test:e2e` | Included in `pnpm test` (`mcp.e2e.test.ts` 3/3 passed over real stdio `Client` sessions) |
| MCP demo | PASS | `pnpm demo` | Exit 0; discovered 10 tools, created→approved→paid \$300.00 (\$700.00 avail, invariant valid), verified cross-tenant `NOT_FOUND` |

- **Known failing tests:** None.
- **Checks not run:** `corepack enable` (environment already has `pnpm 10.33.2` active). Individual script aliases (`test:unit`, `test:security`, `test:concurrency`, `test:logging`, `test:e2e`) are all executed inside `pnpm test`.
- **Incomplete requirements:** None.
- **Working tree readiness:** Ready for submission.
