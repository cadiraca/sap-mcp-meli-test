# Project Research Summary

**Project:** BankStatementMonitorMCP v2 — Explicit Tool Registration Rebuild
**Domain:** MCP server on SAP BTP Cloud Foundry, SAP Joule Studio integration, OData V4
**Researched:** 2026-04-10
**Confidence:** HIGH

## Executive Summary

This project replaces the existing `meli-mcp-bankstatement` (3-level dynamic discovery) with a purpose-built MCP server exposing exactly 2–3 explicit tools over the `C_BankStatementMonitorTP` OData V4 entity to SAP Joule Studio. The expert approach for this domain is to use `McpServer.registerTool()` with Zod schemas and `StreamableHTTPServerTransport` (with `enableJsonResponse: true`), combining the explicit tool registration pattern from `mcb-mcp-test` with the Joule-compatible HTTP transport and XSUAA auth middleware from `meli-mcp-bankstatement`. The entity schema and all 5 validated Finance use cases are fully known at build time, making dynamic discovery strictly unnecessary and harmful to agent reliability.

The recommended architecture is a 6-layer stack: Express HTTP layer, per-session McpServer instances (factory pattern), tool layer (2–3 domain tools with Zod schemas), OData client using `executeHttpRequest`, XSUAA auth middleware, and MTA/CF deployment. The most critical design decision — confirmed by production failures in `meli-mcp-bankstatement` — is that Joule receives tool responses as `application/json` (not SSE), so `enableJsonResponse: true` is non-negotiable. The 10 KB Joule response cap drives all tool response design: every tool must use `$select` presets and a hard `$top` limit.

Key risks are concentrated in the integration surface: 5 pitfalls are rated Critical (wrong transport, destination URL with `/mcp` suffix, plain JSON Schema instead of Zod, 10 KB limit exceeded, one McpServer shared across sessions) and must be prevented from day one. The OData Principal Propagation chain (XSUAA JWT → `AsyncLocalStorage` → `executeHttpRequest` → OAuth2SAMLBearerAssertion) is the highest-complexity component and the most fragile in BTP environment-specific configuration. Build the OData client with dual local/BTP mode from the start to keep local development viable without a BTP connection.

---

## Key Findings

### Recommended Stack

The stack is a minimal, high-confidence set with no experimental dependencies. `@modelcontextprotocol/sdk ^1.29.0` (current stable; v2 alpha is not production-ready), `express ^5.2.1` (stable since March 2025), `@sap-cloud-sdk/connectivity + http-client ^4.5.1` (official SAP library, bi-weekly release cadence), `@sap/xssec ^4.13.0` (CVE-patched, mandatory for XSUAA JWT validation), and `zod ^3.25.76` (NOT Zod 4 — SDK issue #1143 breaks `.describe()` propagation with Zod 4). Runtime is Node.js 18+ on BTP `nodejs_buildpack`. TypeScript 5.8.x with strict mode, ES2022 target, Node16 module resolution.

Key removal vs. `meli-mcp-bankstatement`: no `@sap-cloud-sdk/odata-v2/v4` typed clients, no `jsdom`/`@xmldom/xmldom` (no metadata parsing), no `axios` (go through SDK), no `winston` (structured console logging for v1), no `express-rate-limit` (deferred). Key addition vs. `mcb-mcp-test`: `@sap/xssec`, `@sap/xsenv`, `helmet`, and the full TypeScript compilation pipeline.

**Core technologies:**
- `@modelcontextprotocol/sdk ^1.29.0`: MCP server + `registerTool()` API — current stable, Zod-based tool schemas
- `express ^5.2.1`: HTTP server for MCP routes, health check, middleware — proven on BTP
- `@sap-cloud-sdk/connectivity + http-client ^4.5.1`: destination resolution, Principal Propagation, Cloud Connector tunneling
- `@sap/xssec ^4.13.0`: XSUAA JWT validation via `createSecurityContext()` — mandatory for BTP, CVE-patched
- `zod ^3.25.76`: tool input schemas — must be Zod, not plain JSON Schema; stay on v3 until SDK issue #1143 resolved
- `node:async_hooks` (built-in): `AsyncLocalStorage` for JWT propagation through async call chains
- `typescript ^5.8.x`: strict mode, ES2022, Node16 — proven with MCP SDK + SAP Cloud SDK combination

### Expected Features

The 5 validated Finance use cases (balance comparison per account, multi-filter balance, missing statements in N hours, staleness ranking, missing statements with metadata) drive all feature decisions. Every feature is assessed against these cases.

**Must have (table stakes):**
- `get_bank_statements` OData V4 read tool with `$filter`, `$select`, `$orderby`, `$top` — answers all 5 use cases
- XSUAA JWT authentication + Principal Propagation — required for SOX/IFRS compliance and SAP authorization enforcement
- `StreamableHTTPServerTransport` with `enableJsonResponse: true` — Joule will not receive responses without this
- Zod schemas on all tool inputs — SDK v1.26+ throws at runtime without them
- `GET /health` endpoint — required for BTP CF health check
- 10 KB response enforcement (`$top` cap at 50, `$select` presets, truncation flag) — Joule silently drops larger responses
- BTP CF deployment via `mta.yaml` with xsuaa, destination, connectivity bindings

**Should have (differentiators):**
- Distinct tools per use case: `get_balance_comparison` + `get_missing_statements` (instead of one mega-tool) — improves Joule tool selection accuracy
- Human-readable status fields in responses (`BkStmntMntrRsltOvrlCritltyText` etc. in default `$select`) — Joule presents these directly to Finance users
- Proactive JWT refresh (5 min before expiry) — prevents 401 errors in long Joule sessions
- Structured SAP-context-aware error messages (401/403/404 with actionable text) — eliminates support tickets
- `HEAD /mcp` support — required for Joule destination validation
- `AsyncLocalStorage` JWT context — clean tool code with no JWT parameter threading

**Defer (v2+):**
- Write operations (Create/Update/Delete on `C_BankStatementMonitorTP` is read-only; writes need approval workflows)
- Redis-backed session store for multi-instance CF deployment (in-memory is acceptable for v1 single instance)
- `@sap/logging` or full Winston integration (structured console logging sufficient for v1)
- `express-rate-limit` (add only if DOS protection becomes a requirement)
- OAuth browser flow (`/oauth/authorize`, `/oauth/callback`) — Joule handles auth externally

**Anti-features (do not build):**
- 3-level discovery tools (`discover-sap-data`, `get-entity-metadata`, `execute-sap-operation`) — replaced by this server
- Generic OData service catalog or multi-service support — recreates the problem being solved
- SSE transport — Joule does not support it
- Flat tool registry with machine-readable names (`read-C_BankStatementMonitorTP`)

### Architecture Approach

The architecture synthesizes the best patterns from both reference codebases: explicit `registerTool()` and `AsyncLocalStorage` JWT from `mcb-mcp-test`, and `StreamableHTTPServerTransport`, XSUAA middleware, and `TokenManager` from `meli-mcp-bankstatement`. The 3-level discovery system is eliminated entirely; all tools are declared statically against `C_BankStatementMonitorTP` at startup.

**Major components:**
1. **HTTP Layer** (`src/index.ts`) — Express + helmet/cors middleware, `POST/GET/DELETE/HEAD /mcp` routes, `GET /health`, per-request `runWithJwt()` wrapping
2. **Session Layer** — `Map<sessionId, { server, transport }>` with one `McpServer` instance per connection (SDK constraint); `StreamableHTTPServerTransport` with `enableJsonResponse: true`
3. **Auth Layer** (`src/auth/`) — `AuthService` with `@sap/xssec` JWT validation, `TokenManager` with proactive refresh via `setTimeout`
4. **Tool Layer** (`src/tools/*.ts`) — 2–3 domain tools with Zod schemas, calling `ODataClient` methods transparently
5. **OData Client Layer** (`src/odata-client.ts`) — `executeHttpRequest` wrapping with `getCurrentJwt()`, dual local/BTP mode, RFC 3986 percent-encoding for `$filter`
6. **Destination Layer** (`src/services/destination-service.ts`) — thin wrapper around `@sap-cloud-sdk/connectivity` `getDestination()`; execution destination passes user JWT, discovery destination uses technical user

Data flow: Joule POST /mcp → JWT validation → `runWithJwt(jwt, fn)` → tool handler → `ODataClient.query()` → `getCurrentJwt()` → `executeHttpRequest({ destinationName, jwt })` → SAP Gateway → `C_BankStatementMonitorTP` → JSON response (not SSE).

### Critical Pitfalls

18 pitfalls documented. Top 5 are Critical severity and must be addressed in Phase 1:

1. **SSE transport instead of Streamable HTTP** (P1) — use `StreamableHTTPServerTransport` with `enableJsonResponse: true` from day one; never use `SSEServerTransport` for Joule-targeted servers
2. **BTP destination URL with `/mcp` suffix** (P2) — destination URL must be the app root only; Joule appends `/mcp` automatically; add `sap-joule-studio-mcp-server = true` property
3. **Plain JSON Schema instead of Zod schemas** (P3) — all `registerTool()` calls must use `z.object({...})`; plain JSON Schema compiles but fails at runtime in SDK v1.26+
4. **10 KB Joule response limit exceeded silently** (P4) — compute response size in development; hard-code `$select` per tool; cap `$top` at 20–50; add `truncateForJoule()` helper
5. **One McpServer shared across connections** (P11) — always use `createServer()` factory returning a new `McpServer` per session; session map stores `{ server, transport }` pair

Additional High severity pitfalls: OData V4 URL encoding (`URLSearchParams` produces `+` not `%20`; use `encodeURIComponent` on values), Cloud SDK error body buried in `err?.cause?.response?.data`, `sap-client` header missing on OData requests (configure on BTP destination not in code), Principal Propagation JWT not reaching SAP (verify `AsyncLocalStorage` population and `OAuth2SAMLBearerAssertion` destination type), and poor tool descriptions misleading Joule LLM.

---

## Implications for Roadmap

Both reference codebases and all research files agree on the same 6-phase build order. The ordering is driven by component dependencies: auth cannot be tested without a server, tools cannot run without auth and an OData client, and deployment validation should happen early (Phase 1/2) to catch BTP issues before they block Phase 4+.

### Phase 1: Foundation
**Rationale:** Pure TypeScript/Node.js, no external dependencies, no SAP calls. Can be built and verified immediately without BTP access. Establishes the patterns all subsequent phases depend on.
**Delivers:** Runnable Express server with health check, Streamable HTTP transport, session factory, `AsyncLocalStorage` JWT context, Zod type definitions, and a stub tool that validates the transport + Zod + JSON response pipeline end-to-end.
**Addresses:** TS-3 (transport), TS-4 (Zod schemas), TS-5 (health endpoint), D-5 (HEAD /mcp), D-6 (AsyncLocalStorage)
**Avoids:** P1 (wrong transport — set correctly from start), P3 (Zod schemas from start), P11 (server factory pattern from start), P15 (DNS rebinding protection with `allowedHosts`)
**Research flag:** No additional research needed — all patterns are proven in reference codebases.

### Phase 2: Authentication
**Rationale:** XSUAA auth is a prerequisite for any real OData call. Once auth middleware works against a live XSUAA instance, the end-to-end POST /mcp → tool call loop can be validated with a stub tool before the real OData client exists.
**Delivers:** `AuthService` with `@sap/xssec` JWT validation middleware, `TokenManager` with proactive refresh, JWT extraction into `AsyncLocalStorage` per request.
**Addresses:** TS-2 (XSUAA JWT), D-3 (JWT refresh)
**Avoids:** P5 (Principal Propagation — JWT correctly extracted), P10 (token expiration — proactive refresh), P12 (`@sap/xssec` version pinned)
**Research flag:** No additional research needed — `@sap/xssec` usage is proven in `meli-mcp-bankstatement`.

### Phase 3: OData Client
**Rationale:** Highest-risk phase due to BTP environment-specific behavior (destination resolution, Cloud Connector, OAuth2SAMLBearerAssertion). Must have dual local/BTP mode from day one to keep development velocity. Build and verify against a real SAP system before tools are written on top of it.
**Delivers:** `ODataClient` class with `query()` method, `DestinationService` wrapper, verified `executeHttpRequest` + Principal Propagation chain, RFC 3986-correct query string encoding.
**Addresses:** Core of TS-1 (OData V4 read), TS-6 (response size management)
**Avoids:** P5 (JWT injection verified), P6 (URL encoding fixed), P8 (SAP error body extraction), P16 (`sap-client` header on destination)
**Research flag:** Needs validation against real SAP gateway early. The `forwardAuthToken` bug (known in `@sap-cloud-sdk/connectivity`) requires passing `jwt` directly rather than relying on destination property — confirm this is still the case with SDK v4.5.1.

### Phase 4: Tools
**Rationale:** Domain logic layer is cleanest to build once the OData client is verified. Tools can be developed and tested partially in parallel with Phase 3 using a mock OData client. Two distinct tools (not one mega-tool) improve Joule's selection accuracy and allow per-tool `$select` optimization.
**Delivers:** `get_balance_comparison` tool (use cases 1–2) and `get_missing_statements` tool (use cases 3–5) with Zod schemas, `$select` presets, 10 KB enforcement, SAP-context-aware error messages, human-readable status fields.
**Addresses:** D-1 (distinct tools), D-2 (status fields), D-4 (error messages), TS-1 + TS-6 (completed with `$select` and truncation)
**Avoids:** P4 (10 KB limit — presets and truncation), P17 (tool descriptions — use Finance use cases as description templates)
**Research flag:** No additional research needed. Tool descriptions should be validated by testing each of the 5 Finance use cases against Joule before Phase 5.

### Phase 5: Integration and Hardening
**Rationale:** Integration testing of the full stack (Joule → BTP destination → Express → Auth → OData → SAP) before deployment. Validates all the critical pitfalls under real conditions.
**Delivers:** End-to-end validated flow with real Joule queries, verified 10 KB compliance, error message quality review, logging for BTP log analysis.
**Addresses:** D-3 (JWT refresh under real load), D-4 (error message validation), TS-6 (10 KB verified with real data)
**Avoids:** P2 (destination URL verified), P4 (response size verified with production data), P8 (error body tested against real SAP errors)
**Research flag:** No additional research. Validation is empirical.

### Phase 6: Deployment
**Rationale:** `mta.yaml` and `xs-security.json` are template-derivable from `meli-mcp-bankstatement`, but should be deployed early (stub version in Phase 1–2) to catch service binding issues before they block Phase 4+.
**Delivers:** Production-ready MTA deployment on BTP CF with xsuaa, destination, and connectivity service bindings; CF health check configured; Joule Studio destination registered.
**Addresses:** TS-7 (BTP deployment)
**Avoids:** P2 (destination URL without `/mcp` suffix), P13 (in-memory session store documented as v1 limitation), P18 (MTA build config verified — `dist/` included, source excluded)
**Research flag:** No additional research needed — deployment model is identical to `meli-mcp-bankstatement`.

### Phase Ordering Rationale

- Phase 1 before Phase 2: session factory and transport must exist before auth middleware can be tested against it
- Phase 2 before Phase 3: OData calls require a valid JWT from XSUAA; auth must work before any real SAP call
- Phase 3 before Phase 4: tools call `ODataClient`; cannot write tools against an unverified client
- Phase 4 can partially overlap with Phase 3: tool handlers can be written against a mock `ODataClient` interface while the real client is being verified
- Phase 6 (stub) should happen in parallel with Phase 1–2: early CF deployment of a stub server catches `mta.yaml` and service binding issues before they block Phase 4+

### Research Flags

Needs additional validation during execution:
- **Phase 3 (OData Client):** Confirm `forwardAuthToken` workaround is still required with `@sap-cloud-sdk/connectivity ^4.5.1` — the bug was confirmed as present but the SDK releases bi-weekly; verify before writing the destination service wrapper.
- **Phase 4 (Tools):** Validate tool descriptions empirically by running the 5 Finance test cases through Joule before marking Phase 4 complete. Poor descriptions are a high-severity pitfall (P17) that cannot be verified without a live Joule session.

Standard patterns (skip additional research):
- **Phase 1:** Express + StreamableHTTPServerTransport pattern is fully documented and proven.
- **Phase 2:** `@sap/xssec ^4.13.0` usage is fully documented in `meli-mcp-bankstatement`.
- **Phase 6:** MTA deployment is identical to existing working deployment.

---

## Confidence Assessment

| Area | Confidence | Notes |
|------|------------|-------|
| Stack | HIGH | All packages are current stable releases. Zod 3 vs 4 decision is confirmed by SDK issue #1143. No version risks except `@sap/xssec` pinning (see Gaps). |
| Features | HIGH | 5 validated Finance use cases from real production user (Nadia Salgado). Entity fields verified against `Ejemplos Bancos.docx.md` and OData service. |
| Architecture | HIGH | Two working production codebases as reference. Component boundaries proven. AsyncLocalStorage + `executeHttpRequest` pattern is confirmed working in `mcb-mcp-test`. |
| Pitfalls | HIGH | 5 Critical pitfalls identified from production failures (not theory). P1, P2, P4, P6, P8 were all encountered in the existing `meli-mcp-bankstatement` implementation. |

**Overall confidence:** HIGH

### Gaps to Address

- **`@sap/xssec` version pinning:** Research recommends `^4.13.0` but also recommends pinning to an exact version. Determine exact version in `package.json` during Phase 2 implementation. Pin after verifying against the target BTP subaccount's XSUAA.
- **`forwardAuthToken` bug status:** Confirm whether passing `jwt` directly to `executeHttpRequest` is still required with SDK v4.5.1, or whether the destination property-based approach now works. The existing workaround is safe either way.
- **Joule 10 KB limit per-tool:** The 10 KB is a known cap, but the exact behavior (silent truncation vs. error) should be verified empirically during Phase 4/5 with real `C_BankStatementMonitorTP` data to confirm the `$top` and `$select` presets stay within budget.
- **Zod 4 upgrade timing:** SDK issue #1143 fix is not on a known timeline. Monitor SDK releases during development. Upgrade from Zod 3.25.x to Zod 4 is safe once the issue is resolved — no API changes required in tool schemas.

---

## Sources

### Primary (HIGH confidence)
- `mcb-mcp-test/` — Working production reference: explicit `registerTool()`, `AsyncLocalStorage`, `executeHttpRequest`, Zod schemas
- `meli-mcp-bankstatement/` — Working production reference: `StreamableHTTPServerTransport`, XSUAA auth, `TokenManager`, Joule deployment
- `meli-mcp-bankstatement/docs/MICROSOFT_COPILOT_COMPATIBILITY.md` — Joule transport requirements documented from production failures
- `mcp-odata-cf-plan.md` — 5 validated Finance use cases with real query parameters and field names
- `Ejemplos Bancos.docx.md` — Original requirements with real OData queries and expected SAP field names
- [MCP TypeScript SDK GitHub](https://github.com/modelcontextprotocol/typescript-sdk) — SDK issue #1143 (Zod 4 `.describe()` propagation bug)
- [SAP Cloud SDK JS GitHub](https://github.com/SAP/cloud-sdk-js) — `executeHttpRequest` + Principal Propagation documentation
- [@sap/xssec npm](https://www.npmjs.com/package/@sap/xssec) — v4.13.0 changelog, CVE patch status
- [Express 5.1.0 stable announcement](https://expressjs.com/2025/03/31/v5-1-latest-release.html) — confirmed stable since March 2025

### Secondary (MEDIUM confidence)
- [SAP Community: MCP Server for Joule Studio](https://community.sap.com/t5/technology-blog-posts-by-sap/from-prompt-to-production-creating-an-mcp-server-for-joule-studio-using-ai/ba-p/14338394) — Joule destination configuration patterns
- [MCP Transport Specification 2025-03-26](https://modelcontextprotocol.io/specification/2025-03-26/basic/transports) — Streamable HTTP specification
- [Zod v4 release notes](https://zod.dev/v4) — migration compatibility notes
- [TypeScript 5.8 announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-5-8/) — stable release confirmation

### Tertiary (reference only)
- [SAP Cloud SDK Destinations Guide](https://sap.github.io/cloud-sdk/docs/js/features/connectivity/destinations) — destination resolution patterns
- [Node.js AsyncLocalStorage docs](https://nodejs.org/api/async_context.html) — `AsyncLocalStorage` API reference

---

*Research completed: 2026-04-10*
*Ready for roadmap: yes*
