# Product Requirements Document (PRD) — Community Bridge Emergency Assistance Funding MCP Server

**Source of truth:** Business requirements derive from the Bonterra Engineering Take-Home assessment; implemented behavior reflects the current repository (`src/`, `database/schema.sql`, `scripts/`, `tests/`).

## 1. Product Overview

- **Product purpose:** A headless Model Context Protocol (MCP) server enabling nonprofit staff to manage grant-funded emergency financial assistance (rent, utilities, transportation) through MCP-compatible clients.
- **Business problem:** Nonprofits currently track assistance requests and payouts in spreadsheets, risking overspending, duplicate payouts, rounding errors, and unauthorized cross-organization access.
- **Target users:** Staff at independent nonprofit organizations operating under three roles (`CASE_WORKER`, `PROGRAM_MANAGER`, `FINANCE`).
- **Business objectives:**
  - Guarantee exact cent-level financial tracking with zero overspending.
  - Enforce strict nonprofit tenant isolation and role-based permissions.
  - Provide complete auditability linking logs and persisted mutation records.
  - Expose discoverable, validated MCP tools usable by AI assistants and automated clients.
- **Expected outcomes:** Staff can look up participants/funds, submit requests, approve/reject pending requests, record full simulated payments, and retrieve derived real-time funding summaries while preventing invalid transitions, duplicate effects, and cross-tenant exposure.

## 2. Actors and Roles

Every staff member belongs to exactly one nonprofit. Identity is configured via `MCP_ACTOR_ID` and verified server-side.

| Role | DB Value | Read Records & Summaries | Create Request | Approve / Reject | Record Payment |
| --- | --- | --- | --- | --- | --- |
| Case Worker | `CASE_WORKER` | Yes (own nonprofit) | Yes | No | No |
| Program Manager | `PROGRAM_MANAGER` | Yes (own nonprofit) | No | Yes (`PENDING` only) | No |
| Finance | `FINANCE` | Yes (own nonprofit) | No | No | Yes (`APPROVED` only) |

> **Source of truth:** Permissions strictly follow the Bonterra assessment document: all three roles can read records and summaries within their nonprofit; only `CASE_WORKER` can create requests; only `PROGRAM_MANAGER` can approve or reject `PENDING` requests; only `FINANCE` can record payments for `APPROVED` requests.

## 3. Functional Requirements

| Capability | Implemented Tool(s) | Behavior |
| --- | --- | --- |
| Participant lookup | `list_participants`, `get_participant` | Lists (default 50, max 100) or fetches a participant strictly scoped to the actor's nonprofit |
| Funding source lookup | `list_funding_sources` | Lists funding sources scoped to the actor's nonprofit with integer cents and formatted USD allocation |
| Funding summary & availability | `get_funding_summary` | Dynamically aggregates `committed`, `paid`, `available`, request status counts, and `invariantValid` |
| Assistance request creation | `create_assistance_request` | Creates a `PENDING` request (optional `notes`) with `CREATE` audit record; does not reserve funds |
| Request review & tracking | `list_assistance_requests`, `get_assistance_request` | Lists requests (filterable by `status`, `fundingSourceId`, `participantId`, `limit`) or fetches full lifecycle details |
| Approval | `approve_assistance_request` | Atomically transitions `PENDING -> APPROVED`, reserves full amount if sufficient funds exist, writes `APPROVE` audit |
| Rejection | `reject_assistance_request` | Atomically transitions `PENDING -> REJECTED` (optional `reason`) without altering available funding, writes `REJECT` audit |
| Payment processing | `record_payment` | Atomically transitions `APPROVED -> PAID` (optional `paymentReference`) for the full amount, moves committed→paid, writes `PAY` audit |

## 4. Business Rules

- **Request lifecycle:** Strictly `PENDING -> APPROVED -> PAID` and `PENDING -> REJECTED`. `REJECTED` and `PAID` are terminal.
- **Immutability:** `nonprofit_id`, `participant_id`, `funding_source_id`, `amount_cents`, `purpose`, `created_by_staff_id`, and `created_at` cannot be modified after creation (enforced both by absence of edit tools and SQLite trigger `trg_assistance_requests_immutable`).
- **Funding calculations (derived, never stored as mutable counters):**
  - `committedCents = SUM(amount_cents WHERE status = 'APPROVED')`
  - `paidCents = SUM(amount_cents WHERE status = 'PAID')`
  - `availableCents = allocationCents - committedCents - paidCents`
  - Invariant: `availableCents >= 0` and `availableCents + committedCents + paidCents === allocationCents`.
- **Money validation:** Positive USD decimal strings only (`/^(0|[1-9]\d*)(\.\d{1,2})?$/`), parsed via `BigInt`, `> 0`, `<= Number.MAX_SAFE_INTEGER`. Rejects zero, negative, whitespace, commas, signs, exponents, and `> 2` decimal places.
- **Approval restrictions:** Only `PROGRAM_MANAGER`; only `PENDING` requests; full amount must fit within `availableCents` or fail with `INSUFFICIENT_FUNDS`.
- **Rejection restrictions:** Only `PROGRAM_MANAGER`; only `PENDING` requests; funding totals remain unchanged.
- **Payment restrictions:** Only `FINANCE`; only `APPROVED` requests; full approved amount only; moves funds from `committed` to `paid` without reducing `available` again.
- **Duplicate operation vs. invalid transition:**
  - Repeating the same action (`APPROVE` on `APPROVED`, `REJECT` on `REJECTED`, `PAY` on `PAID`) returns `DUPLICATE_OPERATION`.
  - Incompatible transitions (e.g., `PAY` on `PENDING`/`REJECTED`, `APPROVE` on `PAID`/`REJECTED`, `REJECT` on `APPROVED`/`PAID`) return `INVALID_STATE_TRANSITION`.
- **Tenant isolation:** Every query filters by `actor.nonprofitId`. Cross-tenant IDs return `NOT_FOUND` (avoiding cross-tenant ID enumeration).
- **Text validation:** `purpose` (trimmed, 1–500 chars), optional `notes` (1–1000 chars), optional `reason` (1–500 chars), optional `paymentReference` (1–100 chars).

## 5. User Journeys

### Case Worker (`case-worker-1`)
1. Connects to MCP server with `MCP_ACTOR_ID=case-worker-1`.
2. Calls `list_participants` and `list_funding_sources` / `get_funding_summary` to inspect eligible participants and fund balances.
3. Calls `create_assistance_request` with participant, fund, USD decimal string amount, and purpose (receives `PENDING` request; available funding unchanged).
4. Tracks status via `list_assistance_requests` / `get_assistance_request`.

### Program Manager (`program-manager-1`)
1. Connects with `MCP_ACTOR_ID=program-manager-1`.
2. Reviews `PENDING` requests (`list_assistance_requests` with `status: "PENDING"`) and checks `get_funding_summary`.
3. Either calls `approve_assistance_request` (reserves funds, updates `committed` and `available`, fails with `INSUFFICIENT_FUNDS` if over budget) or `reject_assistance_request` (funding unchanged).

### Finance (`finance-1`)
1. Connects with `MCP_ACTOR_ID=finance-1`.
2. Lists `APPROVED` requests (`list_assistance_requests` with `status: "APPROVED"`).
3. Calls `record_payment` with `requestId` and optional `paymentReference` (moves full amount from `committed` to `paid`; available unchanged).
4. Calls `get_funding_summary` to verify final totals and `invariantValid: true`.

## 6. Acceptance Criteria Mapped to Existing Tests

| Requirement | Observable Outcome | Test File & Case |
| --- | --- | --- |
| Request creation does not reserve funds | `PENDING` status; balances unchanged; `CREATE` audit row written | `tests/business.test.ts` — `[BR-001] [FR-002] [BR-008]` |
| Exact cent arithmetic | Decimal traps (`0.10 + 0.20 = 30¢`), invalid strings rejected | `tests/money.test.ts` — `[FR-001]`, `[BR-008]` |
| Full `PENDING -> APPROVED -> PAID` flow | Reserves on approve, moves committed→paid on pay, invariant holds | `tests/business.test.ts` — `[BR-002] [BR-004] [BR-006] [BR-008] [FR-003] [FR-005]`; `tests/mcp.e2e.test.ts` |
| Rejection preserves funding | `REJECTED` status; zero change to committed/paid/available | `tests/business.test.ts` — `[BR-005] [FR-004]` |
| Insufficient funds blocks approval | Returns `INSUFFICIENT_FUNDS`; stays `PENDING`; no `APPROVE` audit | `tests/business.test.ts` — `[BR-004] [MCP-003]` |
| Duplicate & invalid transitions rejected | `DUPLICATE_OPERATION` vs `INVALID_STATE_TRANSITION` | `tests/business.test.ts` — `[BR-002] [BR-007] [MCP-003]` |
| Request fields immutable | SQLite trigger aborts updates to immutable columns | `tests/business.test.ts` — `[BR-003] [DB-004]` |
| Auth fails closed | Missing→`IDENTITY_REQUIRED`, unknown→`UNKNOWN_IDENTITY`, inactive→`INACTIVE_IDENTITY` | `tests/security.test.ts` — `[SEC-002]`; `tests/mcp.e2e.test.ts` |
| Role-based access control | Cross-role mutations return `PERMISSION_DENIED` | `tests/security.test.ts` — `[SEC-004]`; `tests/logging.test.ts` |
| Tenant isolation | Foreign reads/writes return `NOT_FOUND`; composite FKs block cross-tenant inserts | `tests/security.test.ts` — `[SEC-001]`, `[DB-002]`; `tests/mcp.e2e.test.ts` |
| Concurrent approval safety | Competing $700 requests on $1,000 fund allow only 1; 4×$400 allows only 2 | `tests/concurrency.test.ts` — `[DB-005] [FR-003] [BR-004] [LOG-004]` |
| Clean stdio & audit correlation | Logs on `stderr` only; redacted PII/secrets; `correlation_id` matches `audit_logs` | `tests/logging.test.ts`; `tests/mcp.e2e.test.ts` — `[MCP-001] [MCP-002] [LOG-001]` |

## 7. Scope, Assumptions & Known Limitations

- **Implemented scope:** Local stdio MCP server, 10 tools with strict Zod input/output schemas and annotations, SQLite persistence with composite FKs and immutability trigger, exact `BigInt` USD arithmetic, `BEGIN IMMEDIATE` concurrency control, Pino stderr logging + redaction, transactional `audit_logs`, deterministic 2-nonprofit seed/reset, automated unit/security/concurrency/logging/E2E tests, and stdio demo script.
- **Assessment-specific simplifications:** Trusted fixture env authentication (`MCP_ACTOR_ID`); single-currency (USD); simulated payments with optional string reference; synthetic seed data.
- **Out of scope (per assessment):** Frontend/UI, real payment/banking integration, OAuth 2.0/OIDC server implementation, cloud hosting, LLM/agent integration, MCP resources/prompts, participant intake, grant applications, partial payments, cancellations, refunds, external payment failures.
- **Known gaps / limitations:**
  1. `createAssistanceRequest()` checks existence of `participant` and `funding_source` within the nonprofit, **but does not currently reject `INACTIVE` participants or `is_active = 0` funding sources** (schema stores those flags, and seed records are all active).
  2. Cross-tenant access returns `NOT_FOUND` (security choice to prevent ID enumeration) rather than `PERMISSION_DENIED`.
  3. Single-file SQLite limits writes to one node; on Windows, `pnpm db:reset` fails with `EBUSY` if an MCP client (e.g., Postman) still holds the database file open.
  4. `tests/concurrency.test.ts` requires running `pnpm build` first because worker threads import compiled `dist/src/*` modules.
