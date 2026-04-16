# Roadmap: Bank Statement Monitor MCP Server (v2)

## Overview

Build a purpose-built MCP server that exposes SAP bank statement data to SAP Joule Studio using explicit tool registration, XSUAA authentication, and Streamable HTTP transport. The journey runs from a bare Express server with a stub tool through XSUAA auth middleware, a verified OData V4 client against real SAP data, domain tools that answer Finance questions, and finally a production MTA deployment on BTP Cloud Foundry.

## Phases

**Phase Numbering:**
- Integer phases (1, 2, 3): Planned milestone work
- Decimal phases (2.1, 2.2): Urgent insertions (marked with INSERTED)

Decimal phases appear between their surrounding integers in numeric order.

- [x] **Phase 1: Foundation** - Runnable Express server with Streamable HTTP transport, session management, and a stub tool that proves the MCP + JSON response pipeline
- [x] **Phase 2: Authentication** - XSUAA JWT validation middleware, AsyncLocalStorage propagation, OAuth redirect flow, and proactive token refresh (completed 2026-04-11)
- [x] **Phase 3: OData and Tools** - Verified OData V4 client against C_BankStatementMonitorTP plus 4 domain tools that answer the five Finance use cases (completed 2026-04-11)
- [ ] **Phase 4: Deployment** - Production MTA deployment on SAP BTP Cloud Foundry with all service bindings and health check configured

## Phase Details

### Phase 1: Foundation
**Goal**: A developer can run the server locally and invoke a stub tool through the MCP protocol with Streamable HTTP JSON responses
**Depends on**: Nothing (first phase)
**Requirements**: TRNS-01, TRNS-02, TRNS-03, TRNS-04
**Success Criteria** (what must be TRUE):
  1. `GET /health` returns a JSON response with status 200
  2. `POST /mcp` without a session ID generates an `Mcp-Session-Id` header; subsequent requests with that ID are routed to the same McpServer instance
  3. A stub MCP tool responds with valid JSON (not SSE) when called via `curl -X POST /mcp`
  4. The server can be registered with `claude mcp add --transport http <url>/mcp --header "Authorization: Bearer <token>"` and the tool appears in the tool list
**Plans**: 2 plans

Plans:
- [x] 01-01-PLAN.md — Project scaffold: package.json, tsconfig.json, ESLint/Prettier, dependencies, placeholder src/types.ts and src/constants.ts
- [x] 01-02-PLAN.md — Streamable HTTP transport, session factory, ping stub tool, health endpoint, end-to-end verification with claude mcp add

### Phase 2: Authentication
**Goal**: Users with a valid XSUAA Bearer token can call MCP tools with their identity propagated through to the OData client layer
**Depends on**: Phase 1
**Requirements**: AUTH-01, AUTH-02, AUTH-03, AUTH-04, AUTH-05
**Success Criteria** (what must be TRUE):
  1. A request with a valid XSUAA JWT reaches the stub tool handler; a request with an invalid JWT is rejected with 401
  2. The JWT from the incoming request is accessible inside the tool handler via `AsyncLocalStorage` without being passed as a parameter
  3. `GET /.well-known/oauth-protected-resource` returns RFC 9728 metadata pointing to XSUAA so Claude Desktop can auto-discover and do the OAuth PKCE flow natively
  4. A JWT that will expire in under 5 minutes is automatically refreshed before the next tool call fails
**Plans**: 2 plans

Plans:
- [x] 02-01-PLAN.md — XSUAA JWT validation via `@sap/xssec`, RFC 9728 metadata router, AsyncLocalStorage JWT threading, auth middleware on /mcp endpoints
- [x] 02-02-PLAN.md — TokenManager proactive refresh scheduling, session lifecycle wiring, timer cleanup on session close

### Phase 02.1: OAuth Proxy (INSERTED)

**Goal**: The MCP server acts as its own OAuth 2.1 authorization server with DCR support, delegating user authentication to SAP IAS. Users can connect via `claude mcp add --transport http` without manual token management — the browser opens, they authenticate with IAS, and the token is handled automatically.
**Depends on:** Phase 2
**Requirements**: AUTH-06
**Success Criteria** (what must be TRUE):
  1. `claude mcp add --transport http <url>/mcp` triggers a browser-based OAuth flow — user authenticates with IAS and the MCP connection is established without manual tokens
  2. The server exposes `/.well-known/oauth-authorization-server` metadata with DCR, authorization, and token endpoints
  3. `POST /oauth/register` accepts dynamic client registration from MCP clients
  4. After authentication, OData tools can query SAP S/4HANA using the IAS token for Principal Propagation
  5. Token refresh works automatically — sessions don't expire during normal use
**Plans:** 2/2 plans complete

Plans:
- [x] 02.1-01-PLAN.md — Auth infrastructure: IAS credential loader, IAS JWT verifier (jose + JWKS), in-memory DCR client store, auth code / pending authorization store
- [x] 02.1-02-PLAN.md — Server wiring: IasOAuthServerProvider + mcpAuthRouter + requireBearerAuth on /mcp, TokenManager adapted for IAS, DNS rebinding protection enabled

### Phase 3: OData and Tools
**Goal**: Joule (or Claude) can ask "What's the bank vs GL balance for account CITI 88022 of MLA?" and receive a correct, under-10-KB JSON answer from real SAP S/4HANA data
**Depends on**: Phase 2
**Requirements**: ODAT-01, ODAT-02, ODAT-03, TOOL-01, TOOL-02, TOOL-03
**Success Criteria** (what must be TRUE):
  1. `ODataClient.query()` returns real records from `C_BankStatementMonitorTP` with correct `$filter`, `$select`, and `$top` applied
  2. `get_balance_comparison` tool returns bank balance, GL balance, and difference for a given CompanyCode / HouseBank / HouseBankAccount
  3. `get_missing_statements` tool returns accounts that have not received a bank statement within the specified number of hours, filtered by criticality
  4. Both tool responses stay under 10 KB when measured against realistic production data volumes
  5. The OData client works in local development mode (direct `fetch`) and in BTP mode (`executeHttpRequest` with Principal Propagation) without code changes
**Plans**: 2 plans

Plans:
- [x] 03-01-PLAN.md — OData V4 client: dual local/BTP mode, `executeHttpRequest` with JWT, RFC 3986 encoding, SAP error extraction, constants and types
- [x] 03-02-PLAN.md — 4 bank statement MCP tools (get_balance_comparison, get_accounts_without_statement, get_banks_without_statement_days, get_accounts_missing_statement_detail) with Zod schemas, locked $select presets, 10 KB enforcement, server wiring

### Phase 4: Deployment
**Goal**: The server is running on SAP BTP Cloud Foundry, passing the CF health check, and accessible to Joule Studio as a registered MCP destination
**Depends on**: Phase 3
**Requirements**: DEPL-01, DEPL-02, DEPL-03
**Success Criteria** (what must be TRUE):
  1. `cf deploy` completes successfully and the app reaches the `running` state with all service bindings (xsuaa, destination, connectivity, application-logs) resolved
  2. The BTP CF health check passes (`GET /health` returns 200) and the app remains running after the check interval
  3. A Joule Studio destination pointing at the app root URL (without `/mcp` suffix) with `sap-joule-studio-mcp-server=true` can discover and invoke both tools
**Plans**: 2 plans

Plans:
- [x] 04-01-PLAN.md — Fix mta.yaml execution destination name (s4ds4rt to s4destrt), verify xs-security.json, build MTA archive
- [ ] 04-02-PLAN.md — Deploy MTA archive to BTP Cloud Foundry (TS4/UAT), verify health check, create Joule Studio destination in BTP Cockpit

## Progress

**Execution Order:**
Phases execute in numeric order: 1 → 2 → 3 → 4

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Foundation | 2/2 | Complete | 2026-04-10 |
| 2. Authentication | 2/2 | Complete   | 2026-04-11 |
| 2.1 OAuth Proxy (INSERTED) | 2/2 | Complete | 2026-04-13 |
| 3. OData and Tools | 2/2 | Complete | 2026-04-11 |
| 4. Deployment | 1/2 | In Progress | - |
