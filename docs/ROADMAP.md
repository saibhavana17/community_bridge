# Roadmap — Future Enhancements & Production Readiness

This document lists capabilities that are **not currently implemented** (intentionally excluded or out of scope for the Bonterra take-home assessment) and could be added next.

## 1. Security & Production Authentication

- **OAuth 2.0 / OIDC + JWT verification:** Replace fixture `MCP_ACTOR_ID` env auth with validated access tokens (verify `iss`, `aud`, `exp`, scopes against issuer JWKS) over Streamable HTTP transport.
- **Server-side org/role mapping & multi-tenant membership:** Map verified identity provider `sub` claims to active staff records and support staff assigned to multiple nonprofits (with explicit verified tenant context).
- **Rate limiting & brute-force protection:** Per-client and per-tenant quotas on HTTP transport endpoints.
- **Secrets management:** Load credentials/keys from a secret manager (AWS Secrets Manager, Vault, GCP Secret Manager) with rotation.
- **Audit log tamper resistance:** Append-only external audit sink (e.g., WORM storage / SIEM) and cryptographic hash chaining across `audit_logs`.

## 2. Business Rules & Domain Capabilities

- **Enforce active status checks on create:** Reject `create_assistance_request` when the referenced `participant.status !== 'ACTIVE'` or `funding_source.is_active !== 1` (both columns already exist in `database/schema.sql`).
- **Idempotency keys for mutations:** Support optional `idempotencyKey` on `create_assistance_request`, `approve_assistance_request`, `reject_assistance_request`, and `record_payment` so safe network retries never create duplicate requests or fail unnecessarily.
- **Request cancellations & refunds:** Add controlled transitions (`PENDING -> CANCELLED`, `APPROVED -> CANCELLED`, `PAID -> REFUNDED`) with compensating ledger/audit entries.
- **Partial payments & multi-disbursement ledger:** Introduce a dedicated `payments` table (one-to-many with `assistance_requests`) to track partial disbursements, reversals, and external payment failures.
- **Participant intake & grant lifecycle management:** CRUD tools for onboarding/deactivating participants and creating/adjusting grant funding allocations (with audit trails).
- **Approval thresholds & dual control:** Require secondary approval or higher role for requests exceeding a configurable dollar amount.
- **Multi-currency support:** Store ISO-4217 currency code per funding source and request, enforcing matching currency before approval.
- **Separation-of-duties policy:** Explicitly forbid the same staff member from both approving and paying a request if multi-role accounts are introduced later.
- **Audit query tool:** Read-only MCP tool (e.g., `list_audit_logs`) scoped to the authenticated nonprofit for compliance reviews.
- **Pagination cursors:** Replace `LIMIT`-only listing with cursor-based pagination (`nextCursor`) and total counts.

## 3. Data Layer & Scalability

- **PostgreSQL migration:** Replace single-file SQLite with PostgreSQL for multi-node concurrent writers, row-level security (RLS) policies enforcing tenant isolation in Postgres itself, and transactional advisory locks or `SELECT ... FOR UPDATE`.
- **Database migrations:** Add versioned schema migrations (e.g., `node-pg-migrate` or numbered SQL migration runner) rather than destructive `db:reset`.
- **Backups & point-in-time recovery:** Automated encrypted backups, retention policies, and restore drills.
- **Read replicas & reporting views:** Separate OLAP/reporting queries for large multi-year grant portfolios.

## 4. Transport, Integration & MCP Experience

- **Streamable HTTP MCP transport:** Expose the existing `routers/tool.router.ts` over HTTP/HTTPS alongside stdio so remote AI clients and Postman HTTP collections can connect directly.
- **Real payment provider integration:** Integrate ACH/check disbursement webhooks (e.g., Stripe Treasury / bank API) with asynchronous `PAYMENT_PENDING -> PAID | PAYMENT_FAILED` states.
- **MCP Resources & Prompts:** Expose read-only resources (e.g., funding policy docs) and prompt templates for common case-worker workflows.
- **Safe Windows `db:reset` UX:** Detect open file locks and print a clear actionable message (e.g., "Disconnect Postman or other MCP clients first").

## 5. Observability, Testing & Operations

- **OpenTelemetry tracing & metrics:** Export spans, request latency histograms, lock-retry counts, `INSUFFICIENT_FUNDS` counters, and `authorization.denied` alerts.
- **Contract / fuzz / property-based testing:** Generate random sequences of creates, approvals, rejections, and payments to assert `available + committed + paid === allocation` and `available >= 0` across thousands of states.
- **Expanded E2E tests:** Add E2E coverage for `PROGRAM_MANAGER` being denied `create_assistance_request`, `reject_assistance_request`, `INSUFFICIENT_FUNDS`, `DUPLICATE_OPERATION`, and concurrent HTTP/stdio processes.
- **Linting & formatting:** Add ESLint + Prettier with strict rules (`@typescript-eslint/no-explicit-any`, import ordering).
- **CI/CD pipeline:** Run `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm test`, dependency vulnerability audit (`pnpm audit`), and SBOM generation on every pull request.
