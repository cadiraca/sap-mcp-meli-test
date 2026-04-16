# Pitfalls

**Research Date:** 2026-04-10
**Scope:** MCP server on SAP BTP Cloud Foundry + SAP Joule Studio integration, explicit tool registration pattern

---

## P1: Wrong Transport for Joule (SSE instead of Streamable HTTP)

**Domain:** MCP transport, Joule integration
**Phase:** Phase 1 (foundational — must be correct from day one)

**What goes wrong:**
Using `SSEServerTransport` (the original MCP transport) instead of `StreamableHTTPServerTransport`. Joule Studio BTP destinations make HTTP POST requests — they do not hold open SSE connections. The existing `meli-mcp-bankstatement` started with SSE (as `mcb-mcp-test` still uses) and had to be retrofitted.

**Warning signs:**
- Joule agent receives no tool response or times out immediately
- BTP destination test shows `200 OK` on `GET /mcp` but tool calls never return results
- MCP Inspector works fine locally (it supports SSE) but Joule does not

**Prevention strategy:**
- Use `StreamableHTTPServerTransport` with `enableJsonResponse: true` from the start
- Never configure `SSEServerTransport` for a BTP-deployed server intended for Joule
- In `mta.yaml` health check, use `GET /health` not `GET /mcp` (SSE check would hang)
- Validate during development with `curl -X POST /mcp -H "Content-Type: application/json"` — response must be `application/json`, not `text/event-stream`

---

## P2: BTP Destination URL with `/mcp` Suffix

**Domain:** Joule Studio, BTP destination configuration
**Phase:** Phase 1

**What goes wrong:**
Configuring the BTP destination URL as `https://myapp.cfapps.region.hana.ondemand.com/mcp`. Joule Studio automatically appends `/mcp` to whatever URL is in the destination. The server receives requests at `/mcp/mcp` which matches no route, returns 404, and Joule silently fails.

**Warning signs:**
- Joule discovers the MCP server (destination is visible) but no tools appear
- HTTP logs show `POST /mcp/mcp` with 404 responses
- Works when tested directly from a browser or curl at `/mcp`

**Prevention strategy:**
- Destination URL must be the app root: `https://myapp.cfapps.region.hana.ondemand.com` (no path suffix)
- Add `sap-joule-studio-mcp-server = true` as an additional property — without it, Joule does not discover the server at all
- Test by manually calling `POST {destination-root}/mcp` (simulating what Joule does) before registering in Joule Studio

---

## P3: Missing Zod Schemas (JSON Schema Objects Accepted by TypeScript but Fail at Runtime)

**Domain:** MCP SDK, tool registration
**Phase:** Phase 1

**What goes wrong:**
Registering tools with plain JSON Schema objects (`{ type: 'object', properties: { ... } }`) instead of Zod schemas. `@modelcontextprotocol/sdk` v1.26+ requires Zod schemas for tool input validation. The TypeScript types may still compile cleanly, but at runtime the SDK throws when tools are invoked. This was hit in the first implementation.

**Warning signs:**
- `server.tool()` or `server.registerTool()` compiles without error but throws `TypeError` at tool invocation time
- Error message references schema parsing or `.parse()` internally
- Works with older SDK versions (pre-1.26) but breaks after upgrade

**Prevention strategy:**
- Pin `@modelcontextprotocol/sdk` to `>=1.26.0` and always use `z.object({...})` from `zod` for tool input schemas
- Never pass raw JSON Schema objects to `server.tool()` — even if TypeScript accepts it, the runtime validator rejects it
- In tool registration, use `server.tool('name', 'description', { param: z.string().describe('...') }, handler)` pattern
- Add a startup smoke test: register one tool and call it with valid input before binding to transport

---

## P4: 10 KB Joule Response Limit Exceeded Silently

**Domain:** Joule integration, tool response design
**Phase:** Phase 1 (design constraint), Phase 2+ (ongoing for additional tools)

**What goes wrong:**
Joule Studio caps tool responses at 10 KB. When a response exceeds this, Joule silently truncates or discards it — the LLM receives no data and the user gets a generic "no results" answer. The `C_BankStatementMonitorTP` entity set with many fields and many rows will easily exceed this limit with no filtering.

**Warning signs:**
- Joule answers "I couldn't find any data" for queries that definitely return results (verified via direct OData call)
- Tool works correctly in MCP Inspector (no limit there) but fails in Joule
- Response JSON from a successful tool call is >10,000 bytes

**Prevention strategy:**
- Every tool that queries OData must enforce a hard `$top` limit (recommended: ≤20 rows for wide entities)
- Use `$select` to return only the fields needed to answer the specific question — never return full entity records
- Compute the expected response size in bytes during development: `JSON.stringify(sampleResponse).length`
- For bank statement monitor: pre-calculate which fields are needed per tool (`CompanyCode`, `HouseBank`, `HouseBankAccount`, `BankStatementDate`, `ClosingBalanceAmtInTransCrcy`, `GLAcctBalanceAmt`, `RelativeDifferenceAmount`, `BkStmntMntrRsltOvrlCriticality`) and hard-code `$select` rather than returning all ~30 fields
- Add a `truncateForJoule(data, maxBytes = 9500)` helper that truncates array results and adds a `"_truncated": true` flag before returning

---

## P5: Principal Propagation JWT Not Reaching SAP Gateway

**Domain:** XSUAA, SAP Cloud SDK, BTP destination, Principal Propagation
**Phase:** Phase 1

**What goes wrong:**
The user's XSUAA JWT must flow from the MCP request through to the OData V4 call so SAP evaluates the correct user's authorizations. The most common failure modes are: (a) passing no JWT at all to `executeHttpRequest`, (b) passing the wrong JWT (e.g., the service token, not the user token), or (c) using a destination type that does not support OAuth2SAMLBearerAssertion.

**Warning signs:**
- OData calls return data from a technical user account instead of the logged-in user
- 403 Forbidden from SAP Gateway even though the user has the required role
- Cloud SDK logs show destination fetched without JWT exchange (no SAML bearer flow)
- `getCurrentJwt()` returns `null` inside the tool handler (AsyncLocalStorage not populated)

**Prevention strategy:**
- Use `AsyncLocalStorage` (proven pattern from `mcb-mcp-test/src/session-context.js`) to propagate JWT across async calls without threading it through every function
- Wrap each MCP request handler with `runWithJwt(extractedJwt, () => transport.handleRequest(req, res, body))`
- Pass the user JWT to `executeHttpRequest`: `{ destinationName: BTP_DESTINATION, jwt: getCurrentJwt() }`
- Execution destination must be type `OAuth2SAMLBearerAssertion` (not BasicAuth) to enable Principal Propagation
- Discovery destination (for metadata reads) uses BasicAuth technical user — do not use it for data operations
- Verify during testing that the SAP audit log shows the correct user ID, not the technical user

---

## P6: OData V4 URL Encoding Breaks `$filter` Expressions

**Domain:** OData V4, HTTP encoding
**Phase:** Phase 1

**What goes wrong:**
Using `URLSearchParams` to encode OData query parameters converts spaces to `+` (application/x-www-form-urlencoded), but SAP OData V4 requires RFC 3986 percent-encoding (`%20`). Sending `$filter=CompanyCode+eq+'MLA'` returns a 400 Bad Request from SAP Gateway. This was an active bug in `odata-client.js` that was fixed via manual `encodeURIComponent()` per value.

**Warning signs:**
- OData filter calls return 400 Bad Request
- Direct curl with `%20`-encoded filter works; the same filter via the code fails
- `URLSearchParams.toString()` produces `+` for spaces in filter values

**Prevention strategy:**
- Never use `URLSearchParams` for OData query string construction
- Build query strings manually: `$filter=${encodeURIComponent(filterExpression)}`
- Only encode values — do not encode OData operator keywords (`$filter`, `$select`, `eq`, `and`, etc.)
- Reference implementation in `mcb-mcp-test/src/odata-client.js` lines 183-196: iterate entries, encode only values with `encodeURIComponent(String(v))`
- Add a unit test: `buildQueryString({ $filter: "CompanyCode eq 'MLA'" })` must produce `$filter=CompanyCode%20eq%20'MLA'` (not `+`)

---

## P7: CSRF Token Conflicts with Concurrent Requests

**Domain:** OData V4, CSRF tokens, SAP stateful sessions
**Phase:** Phase 2 (write operations, if added)

**What goes wrong:**
SAP OData write operations (POST, PATCH, DELETE) require a CSRF token fetched via a prior `HEAD` or `GET` with `x-csrf-token: Fetch`. If two concurrent requests fetch CSRF tokens, they may get different tokens for different SAP session cookies, and the subsequent write with the wrong token/cookie pairing will fail with 403. The `mcb-mcp-test` CLAUDE.md explicitly warns: "Always call these tools sequentially, never in parallel. SAP session is single-threaded — concurrent calls cause CSRF token conflicts."

**Warning signs:**
- Write operations fail intermittently with 403 Forbidden
- Single-threaded calls always succeed; concurrent calls fail unpredictably
- CSRF token re-fetch after 403 fixes it temporarily but the problem recurs under load

**Prevention strategy:**
- For v1 (read-only): this pitfall does not apply — no CSRF handling needed for GET requests
- If write operations are added later: serialize writes per user session (queue write requests)
- Re-fetch CSRF token per user when JWT is present (different users have different S/4 sessions)
- Never share a CSRF token between users or sessions
- Store CSRF token as session-scoped (keyed by user JWT or session ID), not as a singleton

---

## P8: Cloud SDK Error Body Hidden Behind Nested Properties

**Domain:** SAP Cloud SDK, error handling
**Phase:** Phase 1

**What goes wrong:**
When `executeHttpRequest` throws, the actual SAP error message is buried in `err?.response?.data` or `err?.cause?.response?.data` — two different locations depending on how the SDK wraps the error. Logging only `err.message` produces a useless generic message. The original `meli-mcp-bankstatement` had error messages like "Request failed with status code 400" with no SAP error details, making debugging nearly impossible.

**Warning signs:**
- Tool errors surface "Request failed with status code 400/403/404" with no additional context
- SAP Gateway error details (`error.message.value`) are invisible in logs
- Debugging requires enabling full request/response logging at the infrastructure level

**Prevention strategy:**
- Always extract SAP error body from both `err?.response?.data` and `err?.cause?.response?.data`
- Log the SAP error body as structured JSON: `logger.error({ sapStatus: status, sapError: data?.error })`
- Use the error extraction pattern from `mcb-mcp-test/src/odata-client.js` lines 89-97:
  ```javascript
  const status = err?.response?.status ?? err?.cause?.response?.status;
  const data   = err?.response?.data   ?? err?.cause?.response?.data;
  throw new Error(`OData ${method} failed (${status}): ${data?.error?.message?.value ?? JSON.stringify(data)}`);
  ```
- Expose SAP error messages back to the MCP tool response (sanitized) so the LLM can report them meaningfully to the user

---

## P9: `discoveryReady` Race Condition on Startup

**Domain:** Server lifecycle, session management
**Phase:** Phase 1

**What goes wrong:**
If the MCP server begins accepting requests before OData metadata is loaded (or before destination service is initialized), tool calls fail with "service not found" or "destination not initialized" errors. The existing `meli-mcp-bankstatement` implements a `discoveryReady` promise guard, but only for sessions created during startup. Sessions created via a stale-session recovery path could bypass the guard.

**Warning signs:**
- Immediate tool calls after server restart fail but succeed 5-10 seconds later
- Health check returns 200 but tools return errors
- BTP health check passes (just checks `/health`) while tools are still warming up

**Prevention strategy:**
- For explicit tool registration (v2 pattern): tools are registered at startup with hardcoded schemas — no discovery wait needed. This eliminates the race condition entirely.
- Still: initialize the OData client and verify connectivity to the destination in a startup check before binding the server to the port
- Return `503 Service Unavailable` from `/health` during initialization (not `200 OK`), so BTP health checks don't pass prematurely
- Log the startup sequence with timestamps: `[startup] Destination initialized in 1.2s`, `[startup] Server ready`

---

## P10: Token Expiration Mid-Session (Long-Running Joule Sessions)

**Domain:** XSUAA tokens, session management
**Phase:** Phase 1

**What goes wrong:**
XSUAA access tokens expire after 3600 seconds (1 hour, configured in `xs-security.json`). In a long Joule session, a user's JWT becomes invalid mid-conversation. Subsequent OData calls return 401. Without proactive refresh, the user must restart the session. The first implementation had a potential race condition where two concurrent requests could both attempt token refresh simultaneously.

**Warning signs:**
- Tool calls succeed early in a session but begin returning 401 errors after ~50 minutes
- Logs show "JWT expired" or "invalid_token" errors from SAP Gateway
- Two rapid consecutive calls both attempt a token refresh and one fails with "token already refreshed"

**Prevention strategy:**
- In the Joule model: Joule handles its own session token; the MCP server receives a fresh JWT on each request via the Authorization header — there is no server-side refresh needed if the JWT is always extracted from the request, not stored
- If JWT is stored server-side for replay: implement proactive refresh 5 minutes before expiry with an in-flight deduplication guard: `Map<userId, Promise<Token>>`
- Design the async local storage pattern so the JWT is always taken from the current request context, not from a stored session token — this makes token expiry a non-issue for Joule
- Validate JWT expiry on each request before using it; return a clear `401` with `WWW-Authenticate: Bearer error="token_expired"` if expired

---

## P11: MCP SDK Requires One Server Instance Per Transport Connection

**Domain:** MCP SDK architecture
**Phase:** Phase 1

**What goes wrong:**
Attempting to reuse a single `McpServer` instance across multiple HTTP connections. The MCP SDK requires a 1:1 mapping between server instance and transport connection. If one McpServer is shared, tool calls from different sessions interfere with each other and state leaks between users. The `mcb-mcp-test` CLAUDE.md states this explicitly: "1 McpServer per SSE connection: MCP SDK constraint. `createServer()` factory in `src/index.js`."

**Warning signs:**
- Tool responses from one user appear in another user's session
- JWT from User A is used for an OData call initiated by User B
- Intermittent wrong-user data in tool responses under concurrent load

**Prevention strategy:**
- Always use a factory function `createServer()` that returns a new `McpServer` instance per connection
- Session map stores `{ server: McpServer, transport: StreamableHTTPServerTransport }` per session ID
- Never mutate shared state on the server instance; use `AsyncLocalStorage` for per-request context instead
- On `transport.onclose`, delete the session map entry and allow GC to collect the server instance

---

## P12: `@sap/xssec` and `@sap/xsenv` Version Lock-In

**Domain:** SAP-specific packages, dependency management
**Phase:** Phase 1

**What goes wrong:**
`@sap/xssec` and `@sap/xsenv` are SAP-controlled packages with irregular release cadences. Major version bumps (e.g., xssec 3.x → 4.x) change the JWT validation API (`createSecurityContext` callback vs. promise), and the package names changed in v4 (now published under `@sap/xssec` v4 uses different import paths). Using the wrong version silently breaks JWT validation — no error is thrown, but `getGrantedScopes()` returns empty or `getUserName()` returns undefined.

**Warning signs:**
- JWT validation appears to succeed (`createSecurityContext` resolves) but user claims are empty
- `authInfo.getUserName()` returns undefined or empty string for a known-good JWT
- Works in one BTP subaccount (with matching XSUAA service version) but fails in another

**Prevention strategy:**
- Pin `@sap/xssec` and `@sap/xsenv` to exact versions in `package.json` (`"@sap/xssec": "3.6.1"`)
- Test JWT validation with a real XSUAA token from the target subaccount before deploying
- Prefer the simpler pattern: validate only expiry and signature manually using `jsonwebtoken` + XSUAA JWKS endpoint, reserving `xssec` only for full scope validation
- Document in `CLAUDE.md` which xssec version is required and why it must not be auto-upgraded

---

## P13: In-Memory Session Store Does Not Survive CF Restarts or Multi-Instance Deployment

**Domain:** BTP Cloud Foundry, session management, scaling
**Phase:** Phase 1 (single-instance acceptable), Phase 3+ (multi-instance)

**What goes wrong:**
Sessions are stored in a `Map` in process memory. When BTP restarts the app (crash, re-stage, rolling deploy, or memory limit exceeded), all active sessions are lost. Joule reconnects with a stale `mcp-session-id` header, receives a 400 "Invalid session ID" response, and the conversation is broken. With multiple CF instances (horizontal scaling), a request routed to instance B cannot find a session created on instance A.

**Warning signs:**
- After any CF restart, all active Joule conversations return errors until users restart the chat
- 400 "Bad Request: No valid session ID provided" in logs shortly after a deployment
- With `cf scale -i 2`, approximately half of tool calls fail with session-not-found errors

**Prevention strategy:**
- For v1 (single instance): acceptable. Document the limitation in `CLAUDE.md`.
- Implement stateless session handling: on receiving an unknown `mcp-session-id`, create a new session with that ID rather than rejecting with 400 — Joule will naturally re-initialize
- For multi-instance: move session state to a CF-bound Redis service (`cf create-service redis ...`)
- Configure CF with session affinity (`SESSION_COOKIE` sticky sessions) as an interim measure
- Implement graceful re-initialization: when `mcp-session-id` is not found, treat the next `initialize` request as a fresh session

---

## P14: OData V4 Namespace Prefix Required in Function/Action Calls

**Domain:** OData V4, SAP Gateway
**Phase:** Phase 2+ (if actions are added)

**What goes wrong:**
OData V4 bound functions and actions require the fully-qualified namespace prefix: `EntitySet(key)/com.sap.gateway.srvd.sap.ui_bankstatement_monitor.v0001.ActionName`. Calling `EntitySet(key)/ActionName` (without namespace) returns 404. The namespace varies per service and must be extracted from `$metadata`. This bit `mcb-mcp-test` (see `callAction` in `odata-client.js` line 266: hardcoded namespace `com.sap.gateway.srvd_a2x.sap.zform_ui_srv_solped.v0001`).

**Warning signs:**
- Action/function calls return 404 even though the action exists in `$metadata`
- Direct OData calls via Postman work when namespace is included; code-generated calls don't include it
- `$metadata` shows the action under a namespace but the code calls it without namespace

**Prevention strategy:**
- For v1 (read-only `C_BankStatementMonitorTP`): no actions — this pitfall does not apply
- If actions are needed: extract namespace from `$metadata` at startup, store it, prepend to all action/function calls
- Do not hardcode namespaces — they change between service versions and environments (DS4 vs TS4 vs PS4)

---

## P15: `enableDnsRebindingProtection: false` Required for MCP Inspector but Breaks Security

**Domain:** MCP SDK, local development, security
**Phase:** Phase 1

**What goes wrong:**
`StreamableHTTPServerTransport` has DNS rebinding protection enabled by default, which rejects requests with `Host` headers it doesn't recognize. This blocks MCP Inspector running on `localhost:6274`. Disabling it globally (`enableDnsRebindingProtection: false`) creates a real DNS rebinding vulnerability in production.

**Warning signs:**
- MCP Inspector cannot connect locally — transport rejects the request with a 403
- After disabling, all hosts are accepted including potentially malicious ones

**Prevention strategy:**
- Use the `allowedHosts` whitelist instead of disabling protection entirely: `allowedHosts: ['127.0.0.1', 'localhost', 'myapp.cfapps.region.hana.ondemand.com']`
- In production, set `allowedHosts` to only the BTP app domain(s) — read from `ALLOWED_HOSTS` env var
- In development, add `localhost` and `127.0.0.1` explicitly
- Never set `enableDnsRebindingProtection: false` in production

---

## P16: `$metadata` Fetch Fails Due to SAP Client `sap-client` Header Missing

**Domain:** SAP Gateway, HTTP headers, multi-client systems
**Phase:** Phase 1

**What goes wrong:**
SAP S/4HANA systems with multiple clients (e.g., client 200 for dev, client 400 for prod) require the `sap-client` header on OData requests. If missing, the gateway uses a default client that may not have the service activated, returning 404 for the service URL. The `C_BankStatementMonitorTP` endpoint is activated per-client — calling without `sap-client` header goes to the wrong client.

**Warning signs:**
- OData service returns 404 in BTP deployment but works in direct SAP GUI testing
- `$metadata` fetch fails; no entity sets discovered
- Works in local dev with proxy (proxy may add `sap-client` automatically) but fails in BTP

**Prevention strategy:**
- Configure `sap-client` as an additional property on the BTP destination (not in code) — BTP Cloud SDK injects it automatically from destination properties
- Verify the destination has `sap-client = 400` (or appropriate client) under Additional Properties in BTP cockpit
- Test by fetching `$metadata` directly from the destination URL with `sap-client` header in Postman/curl to confirm client is correct before writing code

---

## P17: Tool Description Quality Directly Impacts Joule Behavior

**Domain:** MCP tool design, Joule LLM behavior
**Phase:** Phase 1

**What goes wrong:**
Joule Studio's LLM decides which tool to call based on the tool name and description. Vague descriptions like "Gets bank statement data" result in Joule hallucinating field names, applying wrong filters, or not calling the tool at all. Generic tool names collision ("get_data") cause Joule to pick the wrong tool. Since the explicit-tool-registration pattern in v2 relies on hand-crafted tools, poor descriptions are entirely the developer's responsibility.

**Warning signs:**
- Joule answers the question with made-up numbers instead of calling the tool
- Joule calls the tool but passes wrong field names or filter expressions (e.g., `BankAccount` instead of `HouseBankAccount`)
- Joule calls discover-style tools repeatedly when one well-described tool should suffice

**Prevention strategy:**
- Write tool descriptions from the perspective of the question being answered, not the implementation: "Returns the bank vs GL balance comparison for a specific house bank account. Use when the user asks about balance differences, reconciliation status, or statement criticality."
- Include field name hints in parameter descriptions: `HouseBankAccount: z.string().describe("SAP house bank account code, e.g. 88022 or 83756")`
- Include example values in enum descriptions: `CompanyCode: z.string().describe("SAP company code, e.g. MLA, MPO, MLO")`
- Test each tool description by asking Joule the exact natural-language questions from the functional test cases and checking that the correct tool is called with correct parameters

---

## P18: MTA Build Excludes Source Files Needed at Runtime

**Domain:** SAP BTP deployment, MTA, build pipeline
**Phase:** Phase 1

**What goes wrong:**
`mta.yaml` build configuration `npm i && npm run build` compiles TypeScript to `dist/`, but if `build-parameters.ignore` in `mta.yaml` lists directories incorrectly, or if `package.json` `files` field is too restrictive, the deployed app is missing files (e.g., `public/`, `dist/services/`, or `.env.example`). The app starts fine locally but crashes on CF with `MODULE_NOT_FOUND`.

**Warning signs:**
- `cf logs --recent` shows `Error: Cannot find module './services/destination-service.js'`
- App crashes immediately after deploy with exit code 1
- Works with `npm run start` locally but fails in CF

**Prevention strategy:**
- In `mta.yaml`, set `build-parameters.ignore` to only exclude source development files: `[".git", "node_modules", "src", "*.ts"]` — never ignore `dist/`
- Verify the built `.mtar` archive contents: `unzip -l *.mtar` and check `dist/` is included
- The `build` section must run `npm ci --production=false && npm run build` (not `npm install --production`) to ensure TypeScript compiler is available during build
- Set `start` command in `mta.yaml` to `node dist/index.js` and verify this matches the actual output path

---

## Summary Table

| # | Pitfall | Domain | Phase | Severity |
|---|---------|--------|-------|----------|
| P1 | SSE transport instead of Streamable HTTP | Transport | 1 | Critical |
| P2 | Destination URL with `/mcp` suffix | Joule config | 1 | Critical |
| P3 | Plain JSON Schema instead of Zod schemas | MCP SDK | 1 | Critical |
| P4 | 10 KB Joule response limit exceeded | Tool design | 1 | Critical |
| P5 | Principal Propagation JWT not reaching SAP | Auth | 1 | Critical |
| P6 | OData V4 URL encoding breaks `$filter` | OData | 1 | High |
| P7 | CSRF token conflicts under concurrency | OData writes | 2+ | High |
| P8 | Cloud SDK error body hidden in nested properties | Error handling | 1 | High |
| P9 | `discoveryReady` race condition on startup | Lifecycle | 1 | Medium |
| P10 | Token expiration mid-session | XSUAA | 1 | High |
| P11 | Single McpServer shared across connections | MCP SDK | 1 | Critical |
| P12 | `@sap/xssec` version lock-in | Dependencies | 1 | Medium |
| P13 | In-memory session store lost on CF restart | BTP infra | 1 | Medium |
| P14 | OData V4 namespace prefix required for actions | OData | 2+ | Medium |
| P15 | DNS rebinding protection disabled globally | Security | 1 | Low |
| P16 | `sap-client` header missing on OData requests | SAP Gateway | 1 | High |
| P17 | Poor tool descriptions mislead Joule LLM | Tool design | 1 | High |
| P18 | MTA build excludes runtime files | Deployment | 1 | Medium |

---

*Pitfalls audit: 2026-04-10*
