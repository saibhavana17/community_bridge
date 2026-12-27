# Community Bridge — System Flows & Diagrams

This document collects all runtime, business, concurrency, and error-handling flowcharts for the implemented Community Bridge Emergency Assistance Funding MCP Server. Each flowchart links to its standalone editable Mermaid file under `docs/diagrams/`.

- Sequence diagrams: [`mcp-sequence.mmd`](diagrams/mcp-sequence.mmd), [`approval-sequence.mmd`](diagrams/approval-sequence.mmd), [`payment-sequence.mmd`](diagrams/payment-sequence.mmd), [`concurrency-sequence.mmd`](diagrams/concurrency-sequence.mmd)
- Architecture & ERD: [`architecture.mmd`](diagrams/architecture.mmd), [`database-erd.mmd`](diagrams/database-erd.mmd)

## A. Application Startup Flow

Source file: [`diagrams/startup-flow.mmd`](diagrams/startup-flow.mmd)  
Implementation: `src/index.ts`, `src/common/config.ts`, `src/common/logger.ts`, `src/db/connection.ts`, `src/mcp/server.ts`.

```mermaid
flowchart TD
  Start(["Process Start: node dist/src/index.js"]) --> LoadCfg["loadConfig() in src/common/config.ts\n(dotenv quiet:true)"]
  LoadCfg --> InitLog["createLogger(config.logLevel)\nPino -> stderr (fd 2)"]
  InitLog --> CheckDB{"databasePath exists?"}
  CheckDB -- "No" --> LogFail["Log application.startup (failure, DATABASE_ERROR)\nSet exitCode = 1"]
  LogFail --> Exit1(["Exit 1 (run pnpm db:reset)"])
  CheckDB -- "Yes" --> OpenDB["openDatabase(fileMustExist: true)\nforeign_keys=ON, busy_timeout, WAL, synchronous=NORMAL"]
  OpenDB --> CreateSrv["createMcpServer({ db, config, logger })\nregisterToolRoutes() -> 10 tools"]
  CreateSrv --> BindSignals["Register SIGINT, SIGTERM, stdin end handlers"]
  BindSignals --> LogOk["Log application.startup (success, transport=stdio)"]
  LogOk --> Connect["server.connect(StdioServerTransport)"]
  Connect --> Running(["Serving MCP JSON-RPC on stdout"])
  Running --> Shutdown["Signal or stdin_end -> shutdown()\nLog application.shutdown, close server & DB"]
  Shutdown --> End(["Exit 0"])
```

## B. MCP Request Execution Flow

Source file: [`diagrams/mcp-request-flow.mmd`](diagrams/mcp-request-flow.mmd)  
Implementation: `src/routers/tool.router.ts`, `src/mcp/tool-handler.ts`, `src/services/auth.service.ts`.

```mermaid
flowchart TD
  Req(["MCP Client tools/call"]) --> Validate{"SDK validateToolInput\n(Zod .strict() schema)"}
  Validate -- "Invalid / unknown key" --> ValErr(["Return isError=true\nInput validation error"])
  Validate -- "Valid" --> Dispatch["tool.router.ts -> executeTool()"]
  Dispatch --> Corr["Generate correlationId (UUID)\nLog mcp.tool.invoked"]
  Corr --> Resolve["auth.service.ts: resolveActor(MCP_ACTOR_ID)"]
  Resolve -- "Missing/Unknown/Inactive" --> AuthErr["Log authorization.denied + business.operation.failed\nReturn structured error envelope"]
  Resolve -- "Active Actor" --> Ctrl["Controller -> Service"]
  Ctrl --> Logic{"Role, tenant & business\nchecks pass?"}
  Logic -- "No (throws AppError)" --> BizErr["Rollback tx if started\nLog business.operation.failed\nReturn safe error code"]
  Logic -- "Yes" --> DB["Parameterized SQL / BEGIN IMMEDIATE"]
  DB --> Ok["Log business.operation.completed\nReturn { ok: true, correlationId, data }"]
  Ok --> OutVal["SDK validateToolOutput(outputSchema)"]
  OutVal --> Resp(["Return CallToolResult on stdout"])
```

## C. Request Creation Flow

Source file: [`diagrams/request-creation-flow.mmd`](diagrams/request-creation-flow.mmd)  
Implementation: `createAssistanceRequest()` in `src/services/assistance-request.service.ts`.

```mermaid
flowchart TD
  Start(["create_assistance_request"]) --> Role{"Role === CASE_WORKER?"}
  Role -- "No" --> Denied(["Throw PERMISSION_DENIED"])
  Role -- "Yes" --> Money["parseDollarsToCents(amount)\n(BigInt strict regex, > 0)"]
  Money -- "Invalid" --> BadAmt(["Throw INVALID_INPUT"])
  Money -- "Valid cents" --> TextCheck["Trim & check purpose (1..500)\nand optional notes (1..1000)"]
  TextCheck -- "Invalid" --> BadText(["Throw INVALID_INPUT"])
  TextCheck -- "Valid" --> Tx["runImmediateTransaction (BEGIN IMMEDIATE)"]
  Tx --> FindPart{"Participant exists &\nACTIVE in actor.nonprofitId?"}
  FindPart -- "No" --> NoPart["Rollback -> NOT_FOUND / INVALID_INPUT"]
  FindPart -- "Yes" --> FindFund{"Funding source exists &\nactive in actor.nonprofitId?"}
  FindFund -- "No" --> NoFund["Rollback -> NOT_FOUND / INVALID_INPUT"]
  FindFund -- "Yes" --> InsertReq["insertAssistanceRequest(status='PENDING')\n(does not reserve funds)"]
  InsertReq --> Audit["insertAuditLog(action='CREATE',\ncorrelationId)"]
  Audit --> Summary["computeFundingSummary()"]
  Summary --> Commit["COMMIT"]
  Commit --> Done(["Return { request, fundingSummary }"])
```

## D. Approval Flow

Source file: [`diagrams/approval-flow.mmd`](diagrams/approval-flow.mmd)  
Implementation: `approveAssistanceRequest()` in `src/services/assistance-request.service.ts`.

```mermaid
flowchart TD
  Start(["approve_assistance_request"]) --> Role{"Role === PROGRAM_MANAGER?"}
  Role -- "No" --> Denied(["Throw PERMISSION_DENIED"])
  Role -- "Yes" --> Tx["runImmediateTransaction (BEGIN IMMEDIATE)"]
  Tx --> Find{"Request exists in\nactor.nonprofitId?"}
  Find -- "No" --> NotFound["Rollback -> NOT_FOUND"]
  Find -- "Yes" --> Status{"Current status?"}
  Status -- "APPROVED" --> Dup["Rollback -> DUPLICATE_OPERATION"]
  Status -- "PAID or REJECTED" --> Invalid["Rollback -> INVALID_STATE_TRANSITION"]
  Status -- "PENDING" --> Calc["computeFundingSummary()\n(derived SQL aggregation)"]
  Calc --> CheckFunds{"availableCents >= amountCents?"}
  CheckFunds -- "No" --> NoFunds["Rollback -> INSUFFICIENT_FUNDS"]
  CheckFunds -- "Yes" --> Update["markRequestApproved\nWHERE id=? AND nonprofit_id=? AND status='PENDING'"]
  Update --> Rows{"changes === 1?"}
  Rows -- "No" --> Conflict["Rollback -> CONCURRENCY_CONFLICT"]
  Rows -- "Yes" --> Audit["insertAuditLog(action='APPROVE',\nbefore/after available, correlationId)"]
  Audit --> Refresh["computeFundingSummary()"]
  Refresh --> Commit["COMMIT"]
  Commit --> Done(["Return { request, fundingSummary }"])
```

## E. Rejection Flow

Source file: [`diagrams/rejection-flow.mmd`](diagrams/rejection-flow.mmd)  
Implementation: `rejectAssistanceRequest()` in `src/services/assistance-request.service.ts`.

```mermaid
flowchart TD
  Start(["reject_assistance_request"]) --> Role{"Role === PROGRAM_MANAGER?"}
  Role -- "No" --> Denied(["Throw PERMISSION_DENIED"])
  Role -- "Yes" --> Reason{"Optional reason trimmed\nlength 1..500?"}
  Reason -- "Invalid" --> BadInput(["Throw INVALID_INPUT"])
  Reason -- "Valid / omitted" --> Tx["runImmediateTransaction (BEGIN IMMEDIATE)"]
  Tx --> Find{"Request exists in\nactor.nonprofitId?"}
  Find -- "No" --> NotFound["Rollback -> NOT_FOUND"]
  Find -- "Yes" --> Status{"Current status?"}
  Status -- "REJECTED" --> Dup["Rollback -> DUPLICATE_OPERATION"]
  Status -- "APPROVED or PAID" --> Invalid["Rollback -> INVALID_STATE_TRANSITION"]
  Status -- "PENDING" --> Update["markRequestRejected\nWHERE id=? AND nonprofit_id=? AND status='PENDING'"]
  Update --> Rows{"changes === 1?"}
  Rows -- "No" --> Conflict["Rollback -> CONCURRENCY_CONFLICT"]
  Rows -- "Yes" --> Audit["insertAuditLog(action='REJECT',\nhasReason flag, correlationId)"]
  Audit --> Refresh["computeFundingSummary()\n(funding unchanged)"]
  Refresh --> Commit["COMMIT"]
  Commit --> Done(["Return { request, fundingSummary }"])
```

## F. Payment Flow

Source file: [`diagrams/payment-flow.mmd`](diagrams/payment-flow.mmd)  
Implementation: `recordPayment()` in `src/services/assistance-request.service.ts`.

```mermaid
flowchart TD
  Start(["record_payment"]) --> Role{"Role === FINANCE?"}
  Role -- "No" --> Denied(["Throw PERMISSION_DENIED"])
  Role -- "Yes" --> Ref{"Optional paymentReference\ntrimmed length 1..100?"}
  Ref -- "Invalid" --> BadInput(["Throw INVALID_INPUT"])
  Ref -- "Valid / omitted" --> Tx["runImmediateTransaction (BEGIN IMMEDIATE)"]
  Tx --> Find{"Request exists in\nactor.nonprofitId?"}
  Find -- "No" --> NotFound["Rollback -> NOT_FOUND"]
  Find -- "Yes" --> Status{"Current status?"}
  Status -- "PAID" --> Dup["Rollback -> DUPLICATE_OPERATION"]
  Status -- "PENDING or REJECTED" --> Invalid["Rollback -> INVALID_STATE_TRANSITION"]
  Status -- "APPROVED" --> Update["markRequestPaid (full amount)\nWHERE id=? AND nonprofit_id=? AND status='APPROVED'"]
  Update --> Rows{"changes === 1?"}
  Rows -- "No" --> Conflict["Rollback -> CONCURRENCY_CONFLICT"]
  Rows -- "Yes" --> Audit["insertAuditLog(action='PAY',\npaymentReference, correlationId)"]
  Audit --> Refresh["computeFundingSummary()\n(committed -> paid, available unchanged)"]
  Refresh --> Commit["COMMIT"]
  Commit --> Done(["Return { request, fundingSummary }"])
```

## G. Funding Summary Flow

Source file: [`diagrams/funding-summary-flow.mmd`](diagrams/funding-summary-flow.mmd)  
Implementation: `computeFundingSummary()` in `src/services/funding.service.ts`, `aggregateFundingTotals()` in `src/db/queries/funding.queries.ts`.

```mermaid
flowchart TD
  Start(["get_funding_summary(fundingSourceId)"]) --> FindFund["findFundingSourceInNonprofit(id, actor.nonprofitId)"]
  FindFund -- "Not found" --> NotFound(["Throw NOT_FOUND"])
  FindFund -- "Found (allocationCents)" --> Agg["aggregateFundingTotals()\nSingle SQL pass over assistance_requests"]
  Agg --> Totals["committed = SUM(APPROVED)\npaid = SUM(PAID)\ncounts = PENDING, APPROVED, REJECTED, PAID"]
  Totals --> Avail["availableCents = allocationCents - committedCents - paidCents"]
  Avail --> Inv["invariantValid = (available >= 0) AND\n(available + committed + paid === allocation)"]
  Inv --> Fmt["formatCentsToDollars() via BigInt\nReturn exact 2-decimal USD strings + integer cents"]
  Fmt --> Done(["Return FundingSummaryRecord"])
```

## H. Authentication & Authorization Flow

Source file: [`diagrams/authentication-flow.mmd`](diagrams/authentication-flow.mmd)  
Implementation: `resolveActor()` and `requireRole()` in `src/services/auth.service.ts`.

```mermaid
flowchart TD
  Start(["Tool Invocation"]) --> Env{"MCP_ACTOR_ID present\nand non-empty?"}
  Env -- "No" --> ReqErr["Log authorization.denied\nThrow IDENTITY_REQUIRED"]
  Env -- "Yes" --> Lookup["findStaffById(trimmedId)"]
  Lookup -- "Not found" --> UnkErr["Log authorization.denied\nThrow UNKNOWN_IDENTITY"]
  Lookup -- "Found" --> Active{"is_active === 1?"}
  Active -- "No" --> InactErr["Log authorization.denied\nThrow INACTIVE_IDENTITY"]
  Active -- "Yes" --> Actor["Build AuthenticatedActor\n(staffId, nonprofitId, role)\nLog identity.resolved"]
  Actor --> Mut{"Mutation requires\nspecific role?"}
  Mut -- "Read tool (all roles)" --> Scope["Proceed with nonprofitId tenant scope"]
  Mut -- "Write tool" --> RoleCheck{"actor.role in allowedRoles?"}
  RoleCheck -- "No" --> PermErr["Log authorization.denied\nThrow PERMISSION_DENIED"]
  RoleCheck -- "Yes" --> Scope
```

## I. Concurrent Approval Flow

Source file: [`diagrams/concurrency-flow.mmd`](diagrams/concurrency-flow.mmd)  
Implementation: `runImmediateTransaction()` in `src/db/connection.ts`, verified by `tests/concurrency.test.ts`.

```mermaid
flowchart TD
  Start(["Two Concurrent Approvals\n$700 Req A & $700 Req B on $1,000 Fund"]) --> Barrier["SharedArrayBuffer Barrier\nBoth workers start simultaneously"]
  Barrier --> A["Worker A: BEGIN IMMEDIATE"]
  Barrier --> B["Worker B: BEGIN IMMEDIATE"]
  A --> Lock{"SQLite RESERVED Lock"}
  B --> Lock
  Lock -- "Acquired first (e.g. A)" --> TxA["Worker A reads available = $1,000\nUpdates Req A -> APPROVED (changes=1)\nWrites APPROVE audit (corr-A)\nCOMMIT (available = $300)"]
  Lock -- "Waits (busy_timeout / retry)" --> Retry{"SQLITE_BUSY & attempts <= maxBusyRetries?"}
  Retry -- "Yes (after rollback)" --> Backoff["Jittered backoff (10ms..200ms + jitter)\nRetry full transaction"]
  Backoff --> Lock
  Retry -- "No (exhausted)" --> Conflict(["CONCURRENCY_CONFLICT"])
  TxA --> Release["Lock released"]
  Release --> TxB["Worker B acquires lock\nReads fresh available = $300\n$300 < $700 -> INSUFFICIENT_FUNDS\nROLLBACK (no audit row, no retry)"]
  TxB --> Final(["Final State: Committed=$700, Available=$300\nInvariant valid, 1 APPROVE audit row"])
```

## J. Error Handling & Rollback Flow

Source file: [`diagrams/error-handling-flow.mmd`](diagrams/error-handling-flow.mmd)  
Implementation: `src/common/errors.ts`, `src/db/connection.ts`, `src/mcp/tool-handler.ts`.

```mermaid
flowchart TD
  Err(["Error Raised During Tool Execution"]) --> Layer{"Where raised?"}
  Layer -- "MCP SDK validateToolInput" --> SdkErr["SDK returns isError=true\nInput validation error text"]
  Layer -- "Inside transaction work()" --> Rollback["SQLite auto-ROLLBACK\nLog database.transaction.rolled_back"]
  Rollback --> Busy{"isSqliteBusyError?\n(SQLITE_BUSY / SQLITE_LOCKED)"}
  Busy -- "Yes & attempt <= maxBusyRetries" --> Sleep["Atomics.wait jittered backoff\nRetry complete transaction"]
  Busy -- "No (business/other error)" --> Bubble["Re-throw error (never retry business rules)"]
  Layer -- "Auth / validation / controller" --> Bubble
  Bubble --> Map["toAppError(err)"]
  Map --> Check{"Error classification"}
  Check -- "AppError" --> KeepCode["Keep stable ErrorCode & publicMessage"]
  Check -- "SQLITE_BUSY/LOCKED" --> ConfCode["Map to CONCURRENCY_CONFLICT"]
  Check -- "Other SQLITE_*" --> DbCode["Map to DATABASE_ERROR\n(log internal cause to stderr only)"]
  Check -- "Unexpected Error" --> IntCode["Map to INTERNAL_ERROR\n(log internal cause to stderr only)"]
  KeepCode --> LogFail["Log business.operation.failed to stderr"]
  ConfCode --> LogFail
  DbCode --> LogFail
  IntCode --> LogFail
  LogFail --> Out(["Return { isError: true, ok: false,\nerror: { code, message, correlationId } }"])
```
