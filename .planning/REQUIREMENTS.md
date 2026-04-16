# Requirements: Bank Statement Monitor MCP Server (v2)

**Defined:** 2026-04-10
**Core Value:** A single registered MCP tool that reads bank statement monitor data from SAP through Joule, proving the explicit-tool-registration pattern works end-to-end with XSUAA auth and Streamable HTTP.

## v1 Requirements

Requirements for initial release. Each maps to roadmap phases.

### Transport & Protocol

- [x] **TRNS-01**: Server exposes `POST /mcp`, `GET /mcp`, `DELETE /mcp`, `HEAD /mcp` endpoints using `StreamableHTTPServerTransport` with `enableJsonResponse: true`
- [x] **TRNS-02**: Server manages `Mcp-Session-Id` header — generates on first request, validates on subsequent requests, one McpServer instance per session
- [x] **TRNS-03**: Server exposes `GET /health` returning JSON status for BTP CF health checks
- [x] **TRNS-04**: Server is compatible with `claude mcp add --transport http <url>/mcp --header "Authorization: Bearer <token>"` registration

### Authentication & Security

- [x] **AUTH-01**: Server validates incoming Bearer JWT tokens against XSUAA instance using `@sap/xssec`
- [x] **AUTH-02**: Server propagates user identity to S/4HANA via SAP Cloud SDK `executeHttpRequest({ destinationName, jwt })` for Principal Propagation
- [x] **AUTH-03**: Server uses `AsyncLocalStorage` to thread JWT from Express request through to OData client without parameter passing
- [x] **AUTH-04**: Server exposes `/oauth/authorize` → XSUAA redirect → `/oauth/callback` flow so users can acquire Bearer tokens for `claude mcp add` registration
- [x] **AUTH-05**: Server proactively refreshes JWT tokens 5 minutes before expiry via `TokenManager`

### Bank Statement Tools

- [x] **TOOL-01**: Server registers a `get_balance_comparison` tool with Zod schema that reads `C_BankStatementMonitorTP` filtered by CompanyCode, HouseBank, HouseBankAccount, and KeyDate — returning bank balance, GL balance, and difference
- [x] **TOOL-02**: Server registers a `get_missing_statements` tool with Zod schema that reads `C_BankStatementMonitorTP` filtered by date range and criticality — returning accounts without recent bank statements (implemented as 3 tools: get_accounts_without_statement, get_banks_without_statement_days, get_accounts_missing_statement_detail)
- [x] **TOOL-03**: Tool responses stay under 10 KB by using `$select` with only relevant fields and limiting `$top` (enforced via enforceSize() with 9500 B cap)

### OData Client

- [x] **ODAT-01**: OData V4 client uses SAP Cloud SDK `executeHttpRequest` for BTP mode and direct `fetch` for local development mode
- [x] **ODAT-02**: OData V4 client supports `$filter`, `$select`, `$top`, `$orderby`, `$skip` query parameters with correct URL encoding (`%20` not `+`)
- [x] **ODAT-03**: OData V4 client targets service path `/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001`

### Deployment

- [x] **DEPL-01**: Project builds as MTA archive (`mta.yaml`) with xsuaa, destination, connectivity, and application-logs service bindings
- [x] **DEPL-02**: `xs-security.json` defines scopes (`BankStatementMonitor.Read`), role templates, and OAuth2 redirect URIs
- [ ] **DEPL-03**: Project deploys to SAP BTP Cloud Foundry via `cf deploy`

## v2 Requirements

Deferred to future release. Tracked but not in current roadmap.

### Tools Expansion

- **TOOL-04**: Additional tools for remaining test cases (banks with N+ days without statements, criticality breakdown)
- **TOOL-05**: Joule destination configuration with `sap-joule-studio-mcp-server=true` additional property

### Security Hardening

- [x] **AUTH-06**: DNS rebinding protection enabled in production
- **AUTH-07**: CORS restricted to specific MCP client domains
- **AUTH-08**: Rate limiting per user session

### Observability

- **OBS-01**: Structured logging via Winston with request correlation IDs
- **OBS-02**: BTP Application Logging Service integration

## Out of Scope

| Feature | Reason |
|---------|--------|
| 3-level discovery tools (discover/metadata/execute) | Replaced by explicit tool registration — full control over what's exposed |
| Multiple OData services | v1 proves pattern with single service; expand later via env config |
| SSE transport | Joule requires Streamable HTTP; SSE deprecated in MCP spec direction |
| Write operations to SAP | `C_BankStatementMonitorTP` is read-only monitoring view; writes fail with 405 |
| Flat tool registry (per-operation naming) | Machine-generated names useless for Joule agent tool selection |
| Runtime OData metadata introspection | Schema known at build time; adds startup latency |
| Zod 4 | SDK issue #1143 — `.describe()` annotations not propagated; stay on Zod 3.x |

## Traceability

Which phases cover which requirements. Updated during roadmap creation.

| Requirement | Phase | Status |
|-------------|-------|--------|
| TRNS-01 | Phase 1 | Complete |
| TRNS-02 | Phase 1 | Complete |
| TRNS-03 | Phase 1 | Complete |
| TRNS-04 | Phase 1 | Complete |
| AUTH-01 | Phase 2 | Complete |
| AUTH-02 | Phase 2 | Complete |
| AUTH-03 | Phase 2 | Complete |
| AUTH-04 | Phase 2 | Complete |
| AUTH-05 | Phase 2 | Complete |
| TOOL-01 | Phase 3 | Complete |
| TOOL-02 | Phase 3 | Complete |
| TOOL-03 | Phase 3 | Complete |
| ODAT-01 | Phase 3 | Complete |
| ODAT-02 | Phase 3 | Complete |
| ODAT-03 | Phase 3 | Complete |
| DEPL-01 | Phase 4 | Complete |
| DEPL-02 | Phase 4 | Complete |
| DEPL-03 | Phase 4 | Pending |

**Coverage:**
- v1 requirements: 18 total
- Mapped to phases: 18
- Unmapped: 0

---
*Requirements defined: 2026-04-10*
*Last updated: 2026-04-11 after Phase 3 Plan 02 completion — TOOL-01, TOOL-02, TOOL-03 complete (4 bank statement tools: get_balance_comparison, get_accounts_without_statement, get_banks_without_statement_days, get_accounts_missing_statement_detail; enforceSize() 9500 B cap)*
