# Requirements Traceability Matrix

| Req ID | Requirement Summary | Spec Section | Implementation | Tests |
| --- | --- | --- | --- | --- |
| BR-001 | Requests start `PENDING`; no funds reserved | §2 BR | `src/services/assistance-request.service.ts` (`createAssistanceRequest`) | `tests/business.test.ts` `[BR-001]` |
| BR-002 | Strictly `PENDING->APPROVED->PAID`, `PENDING->REJECTED` | §2 BR | `src/services/assistance-request.service.ts` | `tests/business.test.ts` `[BR-002]` |
| BR-003 | Amount/participant/fund/purpose immutable | §2 BR | `database/schema.sql` (trigger), `src/db/queries/request.queries.ts` | `tests/business.test.ts` `[BR-003]` |
| BR-004 | Approval reserves full amount; fails if insufficient | §2 BR | `src/services/assistance-request.service.ts` (`approveAssistanceRequest`) | `tests/business.test.ts` `[BR-004]` |
| BR-005 | Rejection leaves funding unchanged | §2 BR | `src/services/assistance-request.service.ts` (`rejectAssistanceRequest`) | `tests/business.test.ts` `[BR-005]` |
| BR-006 | Payment moves committed→paid; no double deduct | §2 BR | `src/services/assistance-request.service.ts` (`recordPayment`) | `tests/business.test.ts` `[BR-006]` |
| BR-007 | One-time transitions (`DUPLICATE_OPERATION` vs invalid) | §2 BR | `src/services/assistance-request.service.ts` | `tests/business.test.ts` `[BR-007]` |
| BR-008 | Derived totals & invariant `avail+comm+paid=alloc` | §2 BR | `src/services/funding.service.ts`, `src/db/queries/funding.queries.ts` | `tests/business.test.ts`, `tests/money.test.ts` `[BR-008]` |
| FR-001 | Exact decimal string ↔ integer cents via `BigInt` | §2 FR | `src/common/money.ts` | `tests/money.test.ts` `[FR-001]` |
| FR-002 | Create request + `CREATE` audit atomically | §2 FR | `src/services/assistance-request.service.ts` (`createAssistanceRequest`) | `tests/business.test.ts` `[FR-002]` |
| FR-003 | Approve request in `BEGIN IMMEDIATE` + `APPROVE` audit | §2 FR | `src/services/assistance-request.service.ts` (`approveAssistanceRequest`) | `tests/business.test.ts`, `tests/concurrency.test.ts` `[FR-003]` |
| FR-004 | Reject request in `BEGIN IMMEDIATE` + `REJECT` audit | §2 FR | `src/services/assistance-request.service.ts` (`rejectAssistanceRequest`) | `tests/business.test.ts` `[FR-004]` |
| FR-005 | Record payment in `BEGIN IMMEDIATE` + `PAY` audit | §2 FR | `src/services/assistance-request.service.ts` (`recordPayment`) | `tests/business.test.ts` `[FR-005]` |
| FR-006 | Two-nonprofit seed + separate `db:reset` command | §2 FR | `scripts/reset-db.ts` | `tests/business.test.ts`, `tests/mcp.e2e.test.ts` `[FR-006]` |
| SEC-001 | Tenant-scoped queries; cross-tenant denied | §2 SEC | `src/db/queries/*.queries.ts`, `src/services/*.service.ts` | `tests/security.test.ts`, `tests/mcp.e2e.test.ts` `[SEC-001]` |
| SEC-002 | Fail-closed `MCP_ACTOR_ID` resolution | §2 SEC | `src/services/auth.service.ts`, `src/db/queries/staff.queries.ts` | `tests/security.test.ts`, `tests/mcp.e2e.test.ts` `[SEC-002]` |
| SEC-003 | Strict Zod schemas reject spoofed identity args | §2 SEC | `src/common/schemas.ts`, `src/mcp/tool-definitions.ts` | `tests/security.test.ts`, `tests/mcp.e2e.test.ts` `[SEC-003]` |
| SEC-004 | Explicit RBAC per operation; denied logged | §2 SEC | `src/services/auth.service.ts`, `src/services/assistance-request.service.ts` | `tests/security.test.ts`, `tests/logging.test.ts` `[SEC-004]` |
| SEC-005 | Parameterized SQL statements only | §2 SEC | `src/db/queries/*.queries.ts` | `tests/security.test.ts` `[SEC-005]` |
| SEC-006 | Safe error payloads without stack/SQL leaks | §2 SEC | `src/common/errors.ts`, `src/mcp/tool-handler.ts` | `tests/security.test.ts`, `tests/mcp.e2e.test.ts` `[SEC-006]` |
| DB-001 | 6 tables with PK/FK/CHECK/UNIQUE/indexes | §3 | `database/schema.sql`, `src/db/connection.ts` | `tests/business.test.ts` `[DB-001]` |
| DB-002 | Composite FKs enforce tenant integrity | §3 | `database/schema.sql` | `tests/security.test.ts` `[DB-002]` |
| DB-003 | No mutable committed/paid columns | §3 | `database/schema.sql` | `tests/business.test.ts` `[DB-003]` |
| DB-004 | Trigger blocks mutation of immutable columns | §3 | `database/schema.sql` | `tests/business.test.ts` `[DB-004]` |
| DB-005 | WAL + `BEGIN IMMEDIATE` + bounded `SQLITE_BUSY` retry | §2 DB | `src/db/connection.ts` | `tests/concurrency.test.ts` `[DB-005]` |
| MCP-001 | Official MCP SDK stdio transport, clean stdout | §2 MCP | `src/index.ts`, `src/mcp/server.ts` | `tests/mcp.e2e.test.ts`, `tests/logging.test.ts` `[MCP-001]` |
| MCP-002 | Exact 10 tools with Zod input/output schemas | §2 MCP | `src/mcp/tool-definitions.ts`, `src/routers/tool.router.ts`, `src/controllers/*.controller.ts` | `tests/mcp.e2e.test.ts` `[MCP-002]` |
| MCP-003 | Stable error codes across all tools | §2 MCP | `src/common/errors.ts` | `tests/business.test.ts`, `tests/security.test.ts` `[MCP-003]` |
| LOG-001 | Pino JSON logs strictly to `stderr` with correlation ID | §2 LOG | `src/common/logger.ts` | `tests/logging.test.ts` `[LOG-001]` |
| LOG-002 | Core 10 structured events emitted | §2 LOG | `src/common/logger.ts`, `src/db/connection.ts`, `src/mcp/tool-handler.ts`, `src/services/*.service.ts` | `tests/logging.test.ts` `[LOG-002]` |
| LOG-003 | Pino redaction excludes secrets & PII | §2 LOG | `src/common/logger.ts` | `tests/logging.test.ts` `[LOG-003]` |
| LOG-004 | Atomic `audit_logs` with `CREATE`/`APPROVE`/`REJECT`/`PAY` & `correlation_id` | §2 LOG | `src/db/queries/audit.queries.ts`, `src/services/assistance-request.service.ts` | `tests/logging.test.ts`, `tests/concurrency.test.ts` `[LOG-004]` |
| TEST-001 | Vitest unit, security, concurrency, logging, E2E suites | §2 TEST | `tests/*.test.ts` | All test files |
| NFR-001 | Strict TS, no `any`, pinned deps, layered folder layout | §2 NFR | `tsconfig.json`, `package.json`, `src/*` | `pnpm build` |

## MCP Tool Traceability

| # | MCP Tool Name | Controller | Service | Primary Test Coverage |
| --- | --- | --- | --- | --- |
| 1 | `list_participants` | `src/controllers/participant.controller.ts` | `src/services/participant.service.ts` | `tests/security.test.ts`, `tests/mcp.e2e.test.ts` |
| 2 | `get_participant` | `src/controllers/participant.controller.ts` | `src/services/participant.service.ts` | `tests/security.test.ts`, `tests/mcp.e2e.test.ts` |
| 3 | `list_funding_sources` | `src/controllers/funding.controller.ts` | `src/services/funding.service.ts` | `tests/security.test.ts` |
| 4 | `get_funding_summary` | `src/controllers/funding.controller.ts` | `src/services/funding.service.ts` | `tests/business.test.ts`, `tests/security.test.ts`, `tests/mcp.e2e.test.ts` |
| 5 | `list_assistance_requests` | `src/controllers/assistance-request.controller.ts` | `src/services/assistance-request.service.ts` | `tests/security.test.ts` |
| 6 | `get_assistance_request` | `src/controllers/assistance-request.controller.ts` | `src/services/assistance-request.service.ts` | `tests/security.test.ts` |
| 7 | `create_assistance_request` | `src/controllers/assistance-request.controller.ts` | `src/services/assistance-request.service.ts` | `tests/business.test.ts`, `tests/security.test.ts`, `tests/logging.test.ts`, `tests/mcp.e2e.test.ts` |
| 8 | `approve_assistance_request` | `src/controllers/assistance-request.controller.ts` | `src/services/assistance-request.service.ts` | `tests/business.test.ts`, `tests/security.test.ts`, `tests/concurrency.test.ts`, `tests/logging.test.ts`, `tests/mcp.e2e.test.ts` |
| 9 | `reject_assistance_request` | `src/controllers/assistance-request.controller.ts` | `src/services/assistance-request.service.ts` | `tests/business.test.ts`, `tests/security.test.ts` |
| 10 | `record_payment` | `src/controllers/assistance-request.controller.ts` | `src/services/assistance-request.service.ts` | `tests/business.test.ts`, `tests/security.test.ts`, `tests/logging.test.ts`, `tests/mcp.e2e.test.ts` |
