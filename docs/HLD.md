# High-Level Design (HLD) — Community Bridge MCP Server

This document describes the overall system architecture, boundaries, and component interactions of the implemented Community Bridge Emergency Assistance Funding MCP Server.

- Detailed technical specs & versions: [`docs/TRD.md`](TRD.md)
- Implementation-level design: [`docs/LLD.md`](LLD.md)
- Business requirements: [`docs/PRD.md`](PRD.md)
- Standalone diagram source: [`docs/diagrams/architecture.mmd`](diagrams/architecture.mmd)

## 1. System Overview & Architecture Style

Community Bridge is a **single-process, headless, layered MCP server** communicating exclusively over **stdio** (`stdin`/`stdout` for MCP JSON-RPC, `stderr` for structured logs) backed by a local **SQLite** database in **WAL** mode.

- **Style:** Layered monolith organized by technical responsibility (`common/`, `db/queries/`, `services/`, `controllers/`, `routers/`, `mcp/`).
- **Stateless per call:** Each tool call resolves its trusted identity and reads/writes authoritative SQLite state; there are no in-memory balances, caches, or mutexes acting as primary concurrency control.
- **No ORM:** All persistence uses parameterized raw SQL prepared statements via `better-sqlite3`.

## 2. High-Level Architecture Diagram

```mermaid
flowchart TB
  Client["MCP Client (Desktop App / Test Client / Demo)"]

  subgraph Transport["Stdio Transport Boundary"]
    Stdout["stdout (MCP JSON-RPC only)"]
    Stderr["stderr (Pino JSON logs only)"]
  end

  subgraph App["Community Bridge MCP Server (src/)"]
    Index["src/index.ts (Bootstrap & Shutdown)"]

    subgraph MCP["src/mcp/"]
      Server["server.ts (createMcpServer)"]
      Defs["tool-definitions.ts (10 Tool Schemas & Annotations)"]
      Handler["tool-handler.ts (executeTool Wrapper)"]
    end

    subgraph Routers["src/routers/"]
      Router["tool.router.ts (registerToolRoutes)"]
    end

    subgraph Controllers["src/controllers/"]
      PCtrl["participant.controller.ts"]
      FCtrl["funding.controller.ts"]
      RCtrl["assistance-request.controller.ts"]
    end

    subgraph Services["src/services/"]
      AuthSvc["auth.service.ts (resolveActor / requireRole)"]
      PSvc["participant.service.ts"]
      FSvc["funding.service.ts (computeFundingSummary)"]
      RSvc["assistance-request.service.ts"]
    end

    subgraph DB["src/db/"]
      Conn["connection.ts (openDatabase / runImmediateTransaction)"]
      subgraph Queries["src/db/queries/"]
        StaffQ["staff.queries.ts"]
        PartQ["participant.queries.ts"]
        FundQ["funding.queries.ts"]
        ReqQ["request.queries.ts"]
        AuditQ["audit.queries.ts"]
      end
    end

    subgraph Common["src/common/"]
      Config["config.ts (loadConfig)"]
      Logger["logger.ts (createLogger / logEvent)"]
      Money["money.ts (BigInt Cents)"]
      Schemas["schemas.ts (Zod .strict())"]
      Errors["errors.ts (AppError / ErrorCode)"]
      Types["types.ts (Domain Interfaces)"]
    end
  end

  SQLite[("SQLite DB (data/community-bridge.sqlite)\nWAL + FK ON + Immutability Trigger")]

  Client <--> Stdout
  Stdout <--> Index
  Index --> Config
  Index --> Logger
  Index --> Conn
  Index --> Server
  Server --> Router
  Router --> Defs
  Router --> Handler
  Defs --> Schemas
  Handler --> AuthSvc
  Handler --> PCtrl
  Handler --> FCtrl
  Handler --> RCtrl
  Handler --> Errors
  Handler --> Logger

  PCtrl --> PSvc
  FCtrl --> FSvc
  RCtrl --> RSvc

  AuthSvc --> StaffQ
  PSvc --> PartQ
  FSvc --> FundQ
  RSvc --> ReqQ
  RSvc --> PartQ
  RSvc --> FundQ
  RSvc --> AuditQ
  RSvc --> AuthSvc
  RSvc --> FSvc
  RSvc --> Money
  RSvc --> Conn

  StaffQ --> Conn
  PartQ --> Conn
  FundQ --> Conn
  ReqQ --> Conn
  AuditQ --> Conn
  Conn --> SQLite
  Logger --> Stderr
```

## 3. Major Components & Layer Responsibilities

| Layer / Folder | Responsibility |
| --- | --- |
| `src/index.ts` | Loads configuration, initializes stderr logger, verifies DB exists, opens SQLite, constructs `McpServer`, connects `StdioServerTransport`, handles graceful shutdown. |
| `src/mcp/` | Configures the official `McpServer`, centralizes tool metadata/schemas/annotations, and wraps every tool invocation with correlation ID, identity resolution, error mapping, and response formatting. |
| `src/routers/` | Registers the exact 10 MCP tools and maps each tool name to its controller function. |
| `src/controllers/` | Thin domain boundary decoupling MCP routing from business services. |
| `src/services/` | Enforces authentication, RBAC, tenant rules, state transitions, exact funding invariants, transaction boundaries, and transactional audit recording. |
| `src/db/` | Manages SQLite connection pragmas, `BEGIN IMMEDIATE` transaction retries, and pure parameterized raw SQL queries. |
| `src/common/` | Provides shared configuration, typed errors, Pino stderr logger, `BigInt` USD conversion, Zod schemas, and TypeScript interfaces. |

## 4. Communication, Trust & Security Boundaries

- **MCP client ↔ server:** JSON-RPC 2.0 over `stdio`. No network ports are opened. Tool discovery (`tools/list`) publishes titles, descriptions, JSON Schemas derived from Zod (`.strict()`), output schemas, and annotations.
- **Authentication boundary:** `MCP_ACTOR_ID` is read exclusively from the process environment (never from tool arguments) and verified against `staff` on every invocation inside `tool-handler.ts`. Missing, unknown, or inactive identities fail closed.
- **Authorization & tenant boundary:** `requireRole()` enforces role-level permissions in services. Tenant isolation is enforced in depth:
  1. Application layer: every query binds `actor.nonprofitId`.
  2. Schema layer: composite foreign keys reference `(id, nonprofit_id)`.
  3. Input layer: Zod `.strict()` rejects spoofed `staffId`, `role`, or `nonprofitId` fields.
- **Observability boundary:** Operational logs go exclusively to `stderr` via Pino (redacting PII and secrets). Immutable business audit records (`CREATE`, `APPROVE`, `REJECT`, `PAY`) are persisted in SQLite `audit_logs` inside the same transaction as the state change, linked by `correlation_id`.

## 5. Business Logic & Database Interaction

- **Reads:** Route straight through `controller → service → db/queries` using tenant-scoped `SELECT` queries. Funding summaries derive `committed`, `paid`, and `available` on the fly in one SQL aggregation pass over `assistance_requests`.
- **Mutations:** Route through `controller → assistance-request.service.ts` where RBAC and input checks run first, followed by a `BEGIN IMMEDIATE` SQLite transaction performing tenant-scoped reads, status/budget validation, conditional `UPDATE ... WHERE status = ...`, and `INSERT INTO audit_logs` atomically.
- **Concurrency:** Multiple MCP server processes or worker connections targeting the same SQLite file serialize writes via WAL + `busy_timeout` + `BEGIN IMMEDIATE` + bounded `SQLITE_BUSY` retries.

## 6. Runtime & Deployment Model

- Runs locally as a child process spawned per MCP client session (each session configured with one `MCP_ACTOR_ID` and a shared `DATABASE_PATH`).
- Database initialization/reset is explicitly decoupled (`pnpm db:reset` runs `scripts/reset-db.ts`); normal startup fails fast if the database file is missing.
- **External dependencies (runtime):** `@modelcontextprotocol/sdk`, `better-sqlite3`, `dotenv`, `pino`, `zod`. No external network services, brokers, or cloud APIs are called.
- **Production evolution note:** In a hosted deployment, replace `StdioServerTransport` + `MCP_ACTOR_ID` with Streamable HTTP + OAuth 2.0/OIDC JWT validation (JWKS), server-side subject→staff/tenant resolution, and PostgreSQL for multi-node write scaling.
