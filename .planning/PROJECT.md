# Bank Statement Monitor MCP Server (v2)

## What This Is

A new MCP server that replaces the current `meli-mcp-bankstatement` with a cleaner, explicit-tool-registration architecture. It exposes the SAP `UI_BANKSTATEMENT_MONITOR` OData V4 service (`C_BankStatementMonitorTP` entity) as hand-defined MCP tools, using XSUAA authentication, Streamable HTTP transport, and SAP Cloud SDK for Principal Propagation — compatible with SAP Joule Studio. The first milestone proves end-to-end: Joule Agent → MCP → XSUAA → OData V4 → real SAP financial data.

## Core Value

A single registered MCP tool that reads bank statement monitor data from SAP through Joule, proving the explicit-tool-registration pattern works end-to-end with XSUAA auth and Streamable HTTP.

## Requirements

### Validated

(None yet — ship to validate)

### Active

- [ ] Explicit tool registration (hand-defined tools with Zod schemas, not dynamic 3-level discovery)
- [ ] Streamable HTTP transport (`StreamableHTTPServerTransport` with `enableJsonResponse: true` for Joule compatibility)
- [ ] XSUAA authentication (OAuth 2.0 via SAP BTP, JWT validation and exchange)
- [ ] Principal Propagation to S/4HANA (user identity flows through to SAP Gateway via Cloud SDK)
- [ ] OData V4 client for `UI_BANKSTATEMENT_MONITOR` / `C_BankStatementMonitorTP`
- [ ] At least one read tool answering: "What's the bank vs GL balance difference for a given account?"
- [ ] Joule Studio integration (destination with `sap-joule-studio-mcp-server=true`, no `/mcp` suffix, 10KB response limit)
- [ ] BTP Cloud Foundry deployment (mta.yaml, xsuaa/destination/connectivity bindings)
- [ ] Health check endpoint (`GET /health`)
- [ ] Session context via AsyncLocalStorage for JWT propagation (pattern from mcb-mcp-test)
- [ ] `claude mcp add` compatible — standard MCP endpoints that work with `claude mcp add --transport http <url>`
- [ ] OAuth redirect flow (`/oauth/authorize` → XSUAA → `/oauth/callback`) so clients can authenticate before connecting

### Out of Scope

- Dynamic OData discovery (3-level hierarchical pattern) — replaced by explicit tools
- Multiple OData services — v1 focuses only on `UI_BANKSTATEMENT_MONITOR`
- SSE transport — Joule requires Streamable HTTP, not SSE
- Flat tool registry (`sap-tool-registry.ts`) — superseded by explicit registration
- Write operations — v1 is read-only for bank statement data

## Context

**Replacing:** The existing `meli-mcp-bankstatement/` TypeScript app (forked from `btp-sap-odata-to-mcp-server`) which uses dynamic 3-level discovery. The new server takes the best parts:
- From `meli-mcp-bankstatement`: corrected XSUAA auth flow, OData V4 discovery/parsing, dual destination pattern, token lifecycle management
- From `mcb-mcp-test`: explicit tool registration with `server.registerTool()`, OData V4 client with SAP Cloud SDK (`executeHttpRequest`), AsyncLocalStorage JWT propagation, clean factory pattern (`createServer()`)

**Target OData endpoint (validated):**
- Dev (DS4): `https://vhmcads4ci.rise.melisap.com:44300/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001`
- UAT (TS4): `https://vhmcats4ci.rise.melisap.com:44301/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001`
- Prod (PS4): `https://vhmcaps4ci.rise.melisap.com:44301/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001`

**BTP destinations:**
- Discovery: `MELI_mcp_AI` (BasicAuth, technical user — for metadata)
- Execution: `s4ds4rt` (Dev) / `s4ts4rt` (UAT) — OAuth2SAMLBearerAssertion for Principal Propagation

**Test questions the tool must answer (from functional test cases):**
1. "What's the bank vs GL balance difference for account CITI 88022 of MLA?"
2. "Show bank vs GL balance for MPO / JPMOR / account 83756"
3. "Which accounts haven't received a statement in 48 hours?"
4. "Which banks have gone 3+ days without a statement?"
5. "Show accounts without statements in the last 3 days with date and criticality"

**Key OData fields:** `CompanyCode`, `HouseBank`, `HouseBankAccount`, `BankStatementDate`, `KeyDate`, `ClosingBalanceAmtInTransCrcy`, `GLAcctBalanceAmt`, `RelativeDifferenceAmount`, `BkStmntMntrRsltOvrlCriticality`, `BkStmntMntrRsltOvrlCritltyText`, `HsBkAcctProcgStsMessageText`, `HsBkAcctSqncStsMessageText`, `Currency`

**Joule constraints:**
- 10 KB response limit per tool call
- Zod schemas required (MCP SDK v1.26+)
- Destination URL must NOT end in `/mcp` (Joule appends it)
- `sap-joule-studio-mcp-server = true` additional property required

**Fresh repo:** This project will live in its own repository, separate from `BankStatementMonitorMCP`.

## Constraints

- **Transport**: Streamable HTTP only — Joule does not support SSE destinations
- **Response size**: 10 KB max per tool response (Joule limit) — tools must limit `$top` and `$select`
- **Auth**: XSUAA + Principal Propagation mandatory — financial data requires user-scoped authorization (SOX/IFRS compliance)
- **Runtime**: Node.js on SAP BTP Cloud Foundry (256MB minimum)
- **Language**: TypeScript (strict mode, ES2022 target)
- **MCP SDK**: `@modelcontextprotocol/sdk` v1.26+ (Zod schema requirement)
- **SAP Cloud SDK**: `@sap-cloud-sdk/connectivity` + `@sap-cloud-sdk/http-client` for BTP destination resolution
- **OData version**: V4 only (`/sap/opu/odata4/sap/`)

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Explicit tool registration over 3-level discovery | Full control over which tools are deployed; better tool descriptions for Joule; no token waste on discovery steps | — Pending |
| Streamable HTTP over SSE | Joule Studio requires it; SSE is deprecated in MCP spec direction | — Pending |
| SAP Cloud SDK for OData calls | Handles destination resolution, JWT exchange, and Cloud Connector tunneling automatically | — Pending |
| AsyncLocalStorage for JWT context | Proven pattern from mcb-mcp-test; avoids threading JWT through every function | — Pending |
| Single entity (`C_BankStatementMonitorTP`) for v1 | Minimum viable scope to prove the pattern works end-to-end with Joule | — Pending |
| Fresh repository | Clean start without legacy code from the forked `btp-sap-odata-to-mcp-server` | — Pending |
| `claude mcp add` compatible with OAuth redirect | Users register with `claude mcp add bank-statement-monitor --transport http <url>`; OAuth flow provides token for subsequent requests | — Pending |

---
*Last updated: 2026-04-10 after initialization*
