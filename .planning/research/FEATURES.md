# Features Research

**Question:** What features/tools do MCP servers for SAP financial data exposure typically have? What's table stakes vs differentiating for Joule Studio integration?

**Research Type:** Project Research — Features dimension for MCP server on SAP BTP with explicit tool registration for Bank Statement Monitor.

**Sources Analyzed:**
- `mcp-odata-cf-plan.md` — 5 validated functional test cases from Nadia Salgado (Finance, MercadoLibre)
- `Ejemplos Bancos.docx.md` — Original requirements document with real OData queries and field names
- `.planning/PROJECT.md` — Project scope, constraints, and key decisions
- `meli-mcp-bankstatement/` — Production reference: 3-level hierarchical discovery, Joule constraints, XSUAA auth
- `mcb-mcp-test/` — Production reference: explicit tool registration, 56 tools, Principal Propagation
- `meli-mcp-bankstatement/docs/MICROSOFT_COPILOT_COMPATIBILITY.md` — Lessons from Copilot/Joule integration

---

## Context

This research targets a **replacement MCP server** (v2) for `meli-mcp-bankstatement`, built with explicit tool registration against the single SAP OData V4 entity `C_BankStatementMonitorTP` (service `UI_BANKSTATEMENT_MONITOR`). The primary integration target is **SAP Joule Studio** running on BTP Cloud Foundry.

The 5 validated use cases from Finance drive all feature decisions:

1. Balance comparison: "What's the bank vs GL balance difference for CITI 88022 of MLA?"
2. Multi-filter balance: "Show bank vs GL balance for MPO / JPMOR / account 83756"
3. Missing statements (time-bound): "Which accounts haven't received a statement in 48 hours?"
4. Staleness ranking: "Which banks have gone 3+ days without a statement?"
5. Missing statements with metadata: "Show accounts without statements in the last 3 days with date and criticality"

---

## Table Stakes

These are features users (Finance analysts, Joule Agent) require or the integration silently fails.

### TS-1: `get_bank_statements` — Parameterized OData V4 Read

**What it is:** A single MCP tool that reads `C_BankStatementMonitorTP` with OData `$filter`, `$select`, `$orderby`, `$top`. Answers all 5 use cases by varying filter parameters.

**Minimum parameters:**
- `keyDate` / `keyDateFrom` / `keyDateTo` — the monitoring snapshot date (drives cases 1, 2, 3, 4, 5)
- `companyCode` — e.g. `"MLA"`, `"MPO"` (cases 1, 2)
- `houseBank` — e.g. `"CITI"`, `"JPMOR"` (cases 1, 2)
- `houseBankAccount` — e.g. `"88022"`, `"83756"` (cases 1, 2)
- `criticality` — `BkStmntMntrRsltOvrlCriticality` filter (cases 3, 5)
- `orderBy` — `BankStatementDate asc` for staleness ranking (case 4)
- `top` — capped at 50 (Joule 10 KB limit)

**Key OData fields returned:** `CompanyCode`, `HouseBank`, `HouseBankAccount`, `BankStatementDate`, `KeyDate`, `ClosingBalanceAmtInTransCrcy`, `GLAcctBalanceAmt`, `RelativeDifferenceAmount`, `BkStmntMntrRsltOvrlCriticality`, `BkStmntMntrRsltOvrlCritltyText`, `HsBkAcctProcgStsMessageText`, `HsBkAcctSqncStsMessageText`, `Currency`

**Complexity:** Medium. OData V4 filter construction, date range handling (`ge`/`le`), response truncation for Joule 10 KB limit.

**Dependencies:** ODataClient, AsyncLocalStorage JWT, execution destination (`s4ds4rt`/`s4ts4rt`).

**Why it's table stakes:** Without this one tool answering all 5 use cases, the server has no value. Every other feature is secondary to this.

---

### TS-2: XSUAA JWT Authentication + Principal Propagation

**What it is:** Every tool call is executed under the authenticated user's identity (not a technical user). Joule passes the user's JWT in `Authorization: Bearer` header. The server validates it via `@sap/xssec.createSecurityContext()` and forwards it to SAP OData V4 via `executeHttpRequest({ destinationName, jwt })` triggering OAuth2SAMLBearerAssertion exchange at the BTP destination.

**Why it's table stakes:**
- Financial data (bank balances, GL differences) requires user-scoped authorization. SOX/IFRS compliance mandates audit trails — who queried what, when.
- Without it, the OData call either fails (401) or executes as a shared technical user (audit violation).
- SAP S/4HANA authorization objects at the OData layer enforce company code access per user; a shared technical user bypasses this entirely.

**Complexity:** High. Depends on `xs-security.json` scope configuration, correct destination type (`OAuth2SAMLBearerAssertion`), and `executeHttpRequest` JWT injection. Proven in both reference codebases.

**Dependencies:** `@sap/xssec`, `@sap-cloud-sdk/connectivity`, BTP XSUAA service binding, BTP destination service binding.

---

### TS-3: Streamable HTTP Transport with `enableJsonResponse: true`

**What it is:** `StreamableHTTPServerTransport` (not SSE) with JSON responses on POST `/mcp`. This is the transport mode Joule Studio requires.

**Why it's table stakes:**
- Joule Studio makes standard HTTP POST requests to BTP destinations. It does not hold SSE connections open.
- Without `enableJsonResponse: true`, the transport falls back to `text/event-stream`, and Joule receives no response.
- The existing `meli-mcp-bankstatement` learned this through production failures and retrofitted it. The new server must have it from day one.

**Complexity:** Low. One flag on transport constructor. But silently catastrophic if wrong.

**Dependencies:** `@modelcontextprotocol/sdk` v1.26+, `StreamableHTTPServerTransport`.

---

### TS-4: Zod Schemas on All Tool Inputs

**What it is:** Every tool's `inputSchema` must be a Zod object (not a plain JSON Schema object). MCP SDK v1.26+ enforces this at runtime.

**Why it's table stakes:**
- SDK throws at tool registration if Zod is not used. No Zod = no tools registered = Joule sees an empty server.
- Joule Studio requires well-described parameters. Zod `.describe()` calls provide the parameter documentation Joule uses to infer tool arguments from user natural language.

**Complexity:** Low. Pure TypeScript, no runtime dependencies beyond `zod`.

**Dependencies:** `zod` package.

---

### TS-5: `GET /health` Endpoint

**What it is:** Returns `200 OK` with `{ status: "healthy", activeSessions: N }`. Used by BTP CF health check during deployment and by Joule destination connectivity verification.

**Why it's table stakes:**
- Without a health check, CF will restart the app continuously or Joule marks the destination as unreachable.
- BTP deployment (`mta.yaml`) requires a health check URL. `/health` is the convention.

**Complexity:** Trivial. One Express route.

---

### TS-6: 10 KB Response Enforcement

**What it is:** All tool responses are constrained to fit within Joule's 10 KB per-call limit. This means:
- `$top` defaults to 20 and is capped at 50
- `$select` restricts to fields relevant to the use case
- Response includes a `truncated: true` flag and `totalCount` when capped

**Why it's table stakes:**
- Joule silently drops tool responses over 10 KB. The agent receives `null` where it expects data.
- `C_BankStatementMonitorTP` returns ~50+ fields per record. Without `$select`, a 20-record response exceeds 10 KB.

**Complexity:** Medium. Requires computing response size before returning, implementing `$select` presets per use case.

**Dependencies:** TS-1 (`get_bank_statements`).

---

### TS-7: BTP Cloud Foundry Deployment (`mta.yaml`)

**What it is:** The server deploys as an MTA on SAP BTP CF with bindings for:
- `xsuaa` (application plan) — for JWT validation
- `destination` (lite plan) — for resolving `MELI_mcp_AI` and `s4ds4rt`/`s4ts4rt`
- `connectivity` (lite plan) — for Cloud Connector tunneling to on-premise S/4HANA

**Why it's table stakes:**
- Without the CF deployment, there is no Joule integration. It only works as a local dev tool.
- All three service bindings are required; missing any one causes startup failure.

**Complexity:** Low-medium. Template from `meli-mcp-bankstatement/mta.yaml` and `mcb-mcp-test/mta.yaml`. Risk is in service plan availability in the BTP subaccount.

---

## Differentiators

These features create meaningful value over a minimal implementation. Not required for initial validation but create a better agent experience.

### D-1: Distinct Tools Per Use Case (vs. One Mega-Tool)

**What it is:** Instead of one `get_bank_statements` tool with many optional parameters, expose 2–3 tools with clear, narrow purposes:
- `get_balance_comparison` — answers cases 1 and 2 (bank vs GL balance for a specific account)
- `get_missing_statements` — answers cases 3, 4, and 5 (accounts without recent statements, with staleness/criticality)

**Why it differentiates:**
- Joule selects tools based on tool name and description. A tool named `get_missing_statements` with a description "Find bank accounts that have not received a statement within a date range" is far more reliably selected by Joule for case 3 than a generic `get_bank_statements` tool.
- Narrow tools allow `$select` presets optimized per use case, reducing token cost and staying within the 10 KB limit without user-specified field lists.
- Tool descriptions can include concrete examples from the validated test cases, improving Joule's ability to match user intent to the right tool.

**Complexity:** Low-medium. Same OData client, different default parameters and `$select` presets.

**Dependencies:** TS-1 (OData client), TS-4 (Zod schemas).

**Trade-off:** More tools = larger `tools/list` response. With 2–3 tools this is not a concern. Would become a concern above ~20 tools.

---

### D-2: Human-Readable Status Fields in Response

**What it is:** Map numeric criticality codes to descriptive labels in the tool response, alongside the raw values:

```json
{
  "overallStatus": "Error",
  "overallCriticality": 1,
  "processingStatus": "No bank statement was available during the expected date range.",
  "sequenceStatus": "The bank statement series is complete.",
  "reconciliationStatus": "All the bank statement items have been posted."
}
```

**Why it differentiates:**
- Joule's response to the user is generated directly from the tool output. If the tool returns `"BkStmntMntrRsltOvrlCriticality": 1`, the agent must infer that "1 = Error" from context. The response quality is better when the tool provides the text directly.
- Finance analysts using Joule expect SAP terminology (the F6388 app shows these exact status texts).
- The OData entity already includes `*Text` fields (e.g. `BkStmntMntrRsltOvrlCritltyText = "Error"`); this differentiator is about surfacing them reliably in every response by including them in the default `$select`.

**Complexity:** Trivial. OData already returns text fields; ensure they are in the default `$select` preset.

**Dependencies:** TS-1, D-1.

---

### D-3: Proactive JWT Refresh (TokenManager)

**What it is:** Background token refresh 5 minutes before the XSUAA access token expires (1-hour lifetime). The `TokenManager` from `meli-mcp-bankstatement` handles this with `setTimeout`. The user's session stays alive across the token boundary without any visible interruption.

**Why it differentiates:**
- Without proactive refresh, Finance analysts using Joule in a long session (common for month-end monitoring) get 401 errors mid-query with no clear signal.
- The `meli-mcp-bankstatement` codebase identified this as a production issue (long sessions in Claude Desktop and Joule).
- The pattern is proven (`src/services/token-manager.ts`) and has no significant complexity cost.

**Complexity:** Low. Copy-paste from `meli-mcp-bankstatement`, adapt for new auth flow.

**Dependencies:** TS-2 (XSUAA auth), XSUAA refresh token grant.

---

### D-4: Structured Error Messages (SAP-Context-Aware)

**What it is:** When OData calls fail, return actionable error messages that explain the SAP context, not just the HTTP status:

```
401: "Authentication expired. Your session token has expired. Please re-authenticate via Joule."
403: "Authorization denied. Your user account does not have access to company code MPO. Contact your SAP administrator."
404: "No data found for the specified filters. Check that KeyDate, CompanyCode, and HouseBank are valid SAP master data values."
```

**Why it differentiates:**
- Generic `"HTTP 403"` errors leave Finance analysts without actionable next steps.
- SAP OData errors include error detail in `err.response.data.error.message.value`. Surfacing this is simple but rarely done.
- Joule presents tool error text directly to the user; a well-written error message eliminates support tickets.

**Complexity:** Low. Pattern from `meli-mcp-bankstatement/src/utils/error-handler.ts`.

**Dependencies:** ODataClient error handling.

---

### D-5: `HEAD /mcp` Support for Joule Destination Validation

**What it is:** Respond to `HEAD /mcp` with `200 OK` and appropriate MCP headers. Joule Studio validates destinations using a HEAD request to the `/mcp` endpoint before listing tools.

**Why it differentiates:**
- Without HEAD support, Joule marks the destination as unreachable even if POST tool calls would work.
- Proven requirement from `CLAUDE.md`: "The Express routes (`GET /mcp`, `POST /mcp`, `DELETE /mcp`, `HEAD /mcp`) are already configured to match what Joule expects."

**Complexity:** Trivial. One Express route.

---

### D-6: `AsyncLocalStorage` JWT Context (Zero-Threading Pattern)

**What it is:** Use Node.js `AsyncLocalStorage` (proven in `mcb-mcp-test/src/session-context.js`) to propagate the user's JWT through the async call tree without passing it as a function parameter at every level. Each `POST /mcp` request is wrapped in `runWithJwt(jwt, fn)`. The OData client calls `getCurrentJwt()` transparently.

**Why it differentiates:**
- Without this pattern, JWT must be explicitly threaded through every function call: `express handler → tool handler → OData client → destination service`. This is error-prone and creates coupling.
- The pattern allows tool files (`src/tools/bank-statements.ts`) to be written without any JWT parameter, making them clean and testable in isolation with a mock context.
- Avoids the alternative of storing JWT on a session object shared across async boundaries (race condition risk).

**Complexity:** Low. Pure Node.js, no dependencies. 15 lines of code.

**Dependencies:** None.

---

## Anti-Features

These are capabilities to deliberately NOT build. Building them wastes time or creates risk without proportional value.

### AF-1: 3-Level Discovery Tools (`discover-sap-data`, `get-entity-metadata`, `execute-sap-operation`)

**Do not build.** The dynamic discovery pattern from `meli-mcp-bankstatement` is the primary thing this server replaces. The entity (`C_BankStatementMonitorTP`) and its fields are known and stable. Discovery tools add 2 extra round trips before any real data is returned, consume Joule's 10 KB budget on metadata, and give the agent more opportunities to pick the wrong tool.

**Risk if built:** Joule will sometimes call `discover-sap-data` when the user wants bank statement data. The agent wastes a turn on discovery instead of answering the question.

---

### AF-2: Write Operations (Create, Update, Delete)

**Do not build for v1.** The `C_BankStatementMonitorTP` entity is a monitoring view — it is a read-only projection. Writes go to the underlying bank statement tables, not this entity. Write tools would fail with OData 405 errors and confuse the agent.

**Also:** SOX/IFRS financial data requires additional approval workflows before any write. Exposing write tools without those controls creates audit risk.

**If needed later:** A separate `trigger_statement_reprocessing` tool with an explicit CSRF-protected action call is the right shape, not generic CRUD.

---

### AF-3: OAuth Browser Flow (`/oauth/authorize`, `/oauth/callback`)

**Do not build.** Joule Studio handles OAuth externally via its BTP destination configuration. The MCP server only receives already-validated JWTs. Building a browser-based OAuth flow adds complexity with no Joule user benefit, and the redirect URI management in XSUAA requires extra configuration that is a deployment risk.

**For local development:** Use a `.env` file with `USER_JWT` containing a directly obtained token. This is what `mcb-mcp-test` does.

---

### AF-4: Multiple OData Services / Generic Service Discovery

**Do not build for v1.** The server's scope is `UI_BANKSTATEMENT_MONITOR` only. Adding a generic OData service catalog crawler recreates the problem the new server is designed to solve. If other OData services are needed, they get a separate MCP server or a new explicit tool file in this server.

**Risk if built:** The server becomes a generic OData proxy again, with all the discovery complexity, and the explicit tool advantage (clear names, tight descriptions, optimized responses) is lost.

---

### AF-5: SSE Transport

**Do not build.** Joule requires Streamable HTTP. SSE (`SSEServerTransport`) is the legacy transport from MCP SDK v0.x. The existing `mcb-mcp-test` uses SSE because it connects to a CAP-based client, not Joule directly. For this server, SSE would mean Joule tool calls never return a response.

---

### AF-6: Flat Tool Registry Per OData Operation

**Do not build.** The flat tool registry pattern (one tool per entity × operation combination: `read-C_BankStatementMonitorTP`, `create-C_BankStatementMonitorTP`, etc.) generates tools with machine-readable names that Joule cannot map to user intent. Tools named `get_balance_comparison` and `get_missing_statements` are infinitely more useful to an agent than `read-C_BankStatementMonitorTP`.

---

### AF-7: OData Metadata Endpoint / Schema Introspection at Runtime

**Do not build for v1.** The entity schema is known at build time and encoded in Zod schemas. Fetching `$metadata` at runtime to dynamically build tool schemas adds startup latency, a dependency on the technical user destination at boot, and potential failures before the first session is established.

**If schema evolves:** Update the TypeScript types and Zod schemas in the tool file. This is a code change, not a runtime concern.

---

## Feature Dependencies Map

```
TS-2 (XSUAA Auth) ──────────────────────────────┐
TS-3 (Streamable HTTP) ─────────────────────────┤
TS-4 (Zod Schemas) ─────────────────────────────┤
TS-7 (BTP Deployment) ──────────────────────────┼──► D-4 (Error Messages)
                                                  │
TS-1 (get_bank_statements) ─────────────────────┤
  └──► TS-6 (10 KB Enforcement) ─────────────────┤──► D-1 (Distinct Tools)
         └──► D-2 (Status Fields)                │       └──► D-2 (Status Fields)
                                                  │
D-1 (Distinct Tools) ───────────────────────────┤
D-6 (AsyncLocalStorage) ────────────────────────┘──► TS-1 (enables clean tool code)

TS-5 (/health) ── independent
D-3 (JWT Refresh) ── depends on TS-2
D-5 (HEAD /mcp) ── independent
```

---

## Build Sequence Recommendation

Phase 1 (Foundation — no SAP calls):
- TS-4 (Zod schemas and type definitions)
- TS-3 (transport configuration)
- TS-5 (`/health` endpoint)
- D-5 (`HEAD /mcp`)
- D-6 (AsyncLocalStorage)

Phase 2 (Auth):
- TS-2 (XSUAA JWT validation)
- D-3 (JWT refresh)

Phase 3 (OData Client):
- TS-1 (`get_bank_statements` OData call)
- TS-6 (10 KB enforcement + `$select` presets)

Phase 4 (Tools and Polish):
- D-1 (split into `get_balance_comparison` + `get_missing_statements`)
- D-2 (status field defaults in `$select`)
- D-4 (structured error messages)

Phase 5 (Deployment):
- TS-7 (`mta.yaml`, `xs-security.json`)

---

*Researched: 2026-04-10*
