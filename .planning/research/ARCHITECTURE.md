# Architecture Research

**Question:** How should a TypeScript MCP server on BTP Cloud Foundry be structured with explicit tool registration, Streamable HTTP transport, and XSUAA auth?

**Research Type:** Project Research — Architecture dimension for MCP server on SAP BTP with explicit tool registration.

**Sources Analyzed:**
- `mcb-mcp-test/src/index.js` — Reference implementation: factory pattern, SSE transport, AsyncLocalStorage JWT, explicit tool registration
- `mcb-mcp-test/src/odata-client.js` — OData V4 client with SAP Cloud SDK, dual local/BTP mode
- `mcb-mcp-test/src/session-context.js` — AsyncLocalStorage JWT propagation pattern
- `mcb-mcp-test/src/tools/forms.js` — Representative explicit tool registration with Zod schemas
- `meli-mcp-bankstatement/src/index.ts` — Current Express server with StreamableHTTPServerTransport, session management, OAuth flow
- `meli-mcp-bankstatement/src/mcp-server.ts` — MCP server factory, tool registry initialization
- `meli-mcp-bankstatement/src/services/auth-service.ts` — XSUAA JWT middleware (`@sap/xssec`)
- `meli-mcp-bankstatement/src/services/destination-service.ts` — SAP Cloud SDK destination resolution
- `meli-mcp-bankstatement/src/services/sap-client.ts` — `executeHttpRequest` wrapping with dual destination
- `meli-mcp-bankstatement/src/services/token-manager.ts` — Proactive JWT refresh with `setTimeout`
- `meli-mcp-bankstatement/mta.yaml` — BTP CF deployment structure

---

## Answer

### Synthesis: Take the Best of Both Codebases

The new server combines two proven patterns:

- **From mcb-mcp-test**: explicit tool registration (`server.registerTool()`), OData V4 client with `executeHttpRequest`, AsyncLocalStorage JWT context, clean `createServer()` factory
- **From meli-mcp-bankstatement**: `StreamableHTTPServerTransport` with `enableJsonResponse: true` (Joule compatibility), XSUAA JWT middleware (`@sap/xssec`), dual destination pattern (discovery vs. execution), proactive token refresh via `TokenManager`

The key architectural shift is eliminating the 3-level discovery system entirely. Instead of registering tools that discover other tools at runtime, tools are declared statically against `C_BankStatementMonitorTP`. The server knows exactly what it exposes before any client connects.

### Component Boundaries

```
┌─────────────────────────────────────────────────────────────────────┐
│  HTTP Layer  (src/index.ts)                                         │
│  ─ Express + helmet/cors/rate-limit middleware                       │
│  ─ POST /mcp  → authenticate → getOrCreateSession → transport       │
│  ─ GET  /mcp  → server info JSON                                    │
│  ─ DELETE /mcp → terminate session                                  │
│  ─ HEAD /mcp  → health for Joule                                    │
│  ─ GET /health → { status, activeSessions }                         │
└───────────────────────────────┬─────────────────────────────────────┘
                                │ creates
┌───────────────────────────────▼─────────────────────────────────────┐
│  Session Layer  (src/index.ts → createServer())                     │
│  ─ Map<sessionId, { server, transport, createdAt }>                 │
│  ─ StreamableHTTPServerTransport (enableJsonResponse: true)         │
│  ─ One McpServer instance per session (SDK requirement)             │
│  ─ SessionContext: runWithJwt() wraps each POST /mcp handler        │
└──────┬──────────────────────────────┬───────────────────────────────┘
       │ registers                    │ calls
┌──────▼──────────┐        ┌──────────▼──────────────────────────────┐
│  Tool Layer      │        │  Auth Layer  (src/auth/)                │
│  src/tools/*.ts  │        │  ─ AuthService: JWT middleware           │
│  ─ explicit tools│        │     (@sap/xssec validateToken)          │
│    with Zod      │        │  ─ TokenManager: proactive refresh       │
│    schemas       │        │     (setTimeout, 5min buffer)           │
│  ─ one file per  │        │                                         │
│    domain area   │        └─────────────────────────────────────────┘
└──────┬──────────┘
       │ calls
┌──────▼──────────────────────────────────────────────────────────────┐
│  OData Client Layer  (src/odata-client.ts)                          │
│  ─ ODataClient class: query/read/create/update/delete/callAction    │
│  ─ getCurrentJwt() from AsyncLocalStorage for Principal Propagation │
│  ─ CSRF token fetch (HEAD request) before writes                    │
│  ─ BTP mode: executeHttpRequest(dest, jwt)                          │
│  ─ Local mode: direct fetch with basic/cookie auth                  │
└──────┬──────────────────────────────┬───────────────────────────────┘
       │ reads                        │ executes via
┌──────▼──────────────────────────────▼───────────────────────────────┐
│  Destination Layer  (src/services/destination-service.ts)           │
│  ─ getDestination({ destinationName, jwt })  ← SAP Cloud SDK       │
│  ─ Discovery destination: technical user (metadata reads)           │
│  ─ Execution destination: user JWT (Principal Propagation)          │
│  ─ Local fallback: env var `destinations` JSON array                │
└──────────────────────────────────────────────────────────────────────┘
```

**What talks to what:**

| Component | Calls | Called by |
|---|---|---|
| `index.ts` (HTTP) | `AuthService.authenticateJWT()`, `createServer()`, `SessionContext.runWithJwt()` | MCP clients (Joule, Claude), browser |
| `createServer()` factory | `McpServer` constructor, tool registration functions | `index.ts` per-session |
| Tool files (`src/tools/*.ts`) | `ODataClient` methods, `getCurrentJwt()` | `createServer()` at registration time |
| `ODataClient` | `DestinationService.getDestination()`, SAP Cloud SDK `executeHttpRequest()` | Tool handlers |
| `AuthService` | `@sap/xssec.createSecurityContext()`, `TokenManager` | `index.ts` middleware |
| `TokenManager` | `AuthService.refreshAccessToken()`, `setTimeout` | `AuthService` |
| `SessionContext` | `AsyncLocalStorage.run()` / `.getStore()` | `index.ts` (write), `ODataClient` (read) |

### Data Flow

**Session Initialization (POST /mcp with initialize request):**

```
Client (Joule)
  │ POST /mcp  Authorization: Bearer <user-jwt>
  │            body: { jsonrpc: "2.0", method: "initialize", ... }
  ▼
Express middleware
  ├─ helmet, cors, rate-limit
  └─ AuthService.authenticateJWT()
       ├─ Extract Bearer token from header
       ├─ xssec.createSecurityContext(token, xsuaaCredentials)
       └─ Attach { jwtToken, authInfo } to req
  ▼
POST /mcp handler
  ├─ isInitializeRequest(req.body) → true
  ├─ createServer()  →  McpServer + all tools registered
  ├─ new StreamableHTTPServerTransport({ sessionIdGenerator, enableJsonResponse: true })
  ├─ mcpServer.connect(transport)
  └─ sessions.set(newSessionId, { server, transport, createdAt })
  ▼
Response: { sessionId: "uuid", ... }  +  Mcp-Session-Id header
```

**Tool Call (POST /mcp with existing session):**

```
Client (Joule)
  │ POST /mcp  Mcp-Session-Id: <uuid>  Authorization: Bearer <user-jwt>
  │            body: { jsonrpc: "2.0", method: "tools/call", params: { name: "get_bank_statements", ... } }
  ▼
AuthService.authenticateJWT()
  └─ validates JWT, attaches req.jwtToken
  ▼
POST /mcp handler
  ├─ sessions.get(sessionId) → existing session
  └─ runWithJwt(req.jwtToken, () => transport.handleRequest(req, res, body))
       │  AsyncLocalStorage stores JWT for this async call tree
       ▼
    Tool handler (e.g. get_bank_statements)
       ├─ Zod validates input
       └─ ODataClient.query('C_BankStatementMonitorTP', { filter, top, select })
            ├─ getCurrentJwt()  →  user JWT from AsyncLocalStorage
            └─ executeHttpRequest(
                 { destinationName: 'MELI_mcp_AI', jwt },  ← BTP Cloud SDK
                 { method: 'GET', url: '/...', headers }
               )
            ▼
         SAP OData V4 Gateway (Principal Propagation via Cloud Connector)
            ▼
         C_BankStatementMonitorTP response (JSON)
            ▼
       Tool returns { content: [{ type: 'text', text: JSON.stringify(data) }] }
       ▼
Response: JSON-RPC result (not SSE, because enableJsonResponse: true)
```

**JWT Refresh (background, transparent):**

```
TokenManager.scheduleRefresh(userId, expiresIn)
  └─ setTimeout(delay = expiresIn - 5min)
       ▼ (fires 5 min before expiry)
     AuthService.refreshAccessToken(refreshToken)
       └─ POST XSUAA /oauth/token  grant_type=refresh_token
            ▼
          TokenManager.storeTokens(userId, newAccessToken, newExpiresIn)
```

### Suggested Build Order

The components have clear dependency relationships. Build in this order to always have a runnable, testable state at each step.

**Phase 1 — Foundation (no SAP calls yet)**

1. `src/utils/logger.ts` — Winston structured logger; no dependencies; needed by everything
2. `src/session-context.ts` — AsyncLocalStorage `getCurrentJwt()` + `runWithJwt()`; no dependencies; pure Node.js
3. `src/types/sap-types.ts` — TypeScript interfaces (ODataEntity, ToolResponse types); no runtime dependencies
4. `tsconfig.json`, `package.json`, `.env.example`, `default-env.json.example` — project setup

**Phase 2 — Auth (XSUAA integration)**

5. `src/auth/token-manager.ts` — in-memory token store + proactive refresh; depends on AuthService interface only
6. `src/auth/auth-service.ts` — `@sap/xssec` JWT validation, `authenticateJWT()` middleware, refresh token exchange; depends on TokenManager

**Phase 3 — OData Client (SAP connectivity)**

7. `src/odata-client.ts` — `ODataClient` class: `query`, `read`, `create`, `update`, `delete`, `callAction`; depends on `getCurrentJwt()`, SAP Cloud SDK; dual local/BTP mode from day one
8. `src/services/destination-service.ts` — thin wrapper around `getDestination()` from `@sap-cloud-sdk/connectivity`

**Phase 4 — Tools (domain logic)**

9. `src/tools/bank-statements.ts` — `get_bank_statements`, `get_bank_statement_detail`; depends on `ODataClient`
10. Additional tool files per domain area (one file per entity grouping)

**Phase 5 — Server Wiring**

11. `src/server-factory.ts` — `createServer()` factory: instantiates `McpServer`, calls all `register*Tools()` functions; depends on all tool files
12. `src/index.ts` — Express app: middleware, `/mcp` routes, session map, `runWithJwt` wrapping; depends on `createServer()`, `AuthService`, `SessionContext`

**Phase 6 — Deployment**

13. `mta.yaml` — MTA descriptor: Node.js module + xsuaa/destination/connectivity bindings
14. `xs-security.json` — XSUAA scopes, role templates, OAuth2 redirect URIs

**Dependency graph (build order mirrors this):**

```
logger, session-context, sap-types
    ↓
token-manager → auth-service
    ↓
destination-service → odata-client
    ↓
tools/bank-statements.ts (+ other tool files)
    ↓
server-factory.ts
    ↓
index.ts (Express)
    ↓
mta.yaml + xs-security.json
```

### Critical Patterns to Carry Forward

**1. One McpServer instance per transport connection (SDK constraint)**

The MCP SDK does not allow one server to connect to multiple transports. The `createServer()` factory pattern from mcb-mcp-test handles this correctly: call it once per incoming SSE/HTTP session, never share server instances.

```typescript
// index.ts — per-session server creation
const server = createServer();           // fresh McpServer each time
const transport = new StreamableHTTPServerTransport({
  sessionIdGenerator: () => newSessionId,
  enableJsonResponse: true,              // mandatory for Joule (no SSE)
  enableDnsRebindingProtection: false,   // needed for MCP Inspector dev
});
await server.connect(transport);
sessions.set(newSessionId, { server, transport, createdAt: new Date() });
```

**2. AsyncLocalStorage for JWT propagation (not parameter threading)**

The JWT must reach the OData client without being passed through every function. AsyncLocalStorage (proven in mcb-mcp-test) is the correct pattern. Each incoming POST /mcp is wrapped in `runWithJwt(jwt, fn)` so `getCurrentJwt()` works anywhere in the call tree.

```typescript
// index.ts — wrap each tool call dispatch
await runWithJwt(req.jwtToken, () => transport.handleRequest(req, res, body));

// odata-client.ts — reads JWT transparently
const jwt = getCurrentJwt();
return jwt
  ? { destinationName: EXECUTION_DEST, jwt }
  : { destinationName: DISCOVERY_DEST };
```

**3. Zod schemas on every tool (SDK v1.26+ requirement)**

MCP SDK v1.26+ rejects plain JSON Schema objects. All tools must use Zod for input validation:

```typescript
server.registerTool('get_bank_statements', {
  description: '...',
  inputSchema: z.object({
    companyCode: z.string().describe('SAP company code, e.g. "MLA"'),
    houseBank: z.string().describe('House bank identifier, e.g. "CITI"').optional(),
    top: z.number().max(50).describe('Max results — keep ≤50 for Joule 10KB limit').optional(),
  }),
}, async ({ companyCode, houseBank, top = 20 }) => {
  // handler
});
```

**4. enableJsonResponse: true on transport (Joule compatibility)**

Without this, `StreamableHTTPServerTransport` uses `text/event-stream` (SSE) for POST responses. SAP Joule Studio only supports JSON responses over HTTP. This flag makes POST /mcp return `application/json`.

**5. XSUAA JWT validation via @sap/xssec (not manual JWT decode)**

The `meli-mcp-bankstatement` auth-service pattern is correct and must be carried forward. Using `xssec.createSecurityContext()` validates the JWT signature against XSUAA's public keys and extracts auditable user claims. Manual JWT decode (`jwt.verify`) does not perform SAP-specific claim validation.

**6. Dual destination (discovery vs. execution)**

Keep the split from `meli-mcp-bankstatement`:
- `MELI_mcp_AI` (or equivalent) — technical BasicAuth user for metadata reads at startup (if any); or use the same destination with the JWT for all calls if the OData service is user-scoped only
- Execution destination (`s4ds4rt` / `s4ts4rt`) with `jwt` — for all `C_BankStatementMonitorTP` reads; SAP Gateway exchanges JWT for an S/4HANA session via OAuth2SAMLBearerAssertion

### What NOT to Carry Forward

| Pattern | Source | Reason to drop |
|---|---|---|
| `HierarchicalSAPToolRegistry` (3-level discovery) | `meli-mcp-bankstatement` | Replaced by explicit tools; adds token cost and complexity with no benefit for a single known entity |
| `SAPDiscoveryService` (catalog crawl) | `meli-mcp-bankstatement` | Not needed when service URL is statically configured |
| `/oauth/authorize` + `/oauth/callback` browser flow | `meli-mcp-bankstatement` | Joule handles OAuth externally; server only validates incoming JWTs |
| SSE transport (`SSEServerTransport`) | `mcb-mcp-test` | Replaced by `StreamableHTTPServerTransport`; Joule requires Streamable HTTP |
| `SAPToolRegistry` (flat, per-operation tools) | `meli-mcp-bankstatement` | Explicit domain tools are cleaner; flat registry generates tool names dynamically which is harder to describe well |
| JavaScript (not TypeScript) | `mcb-mcp-test` | New server is TypeScript strict mode; type safety on BTP service credentials is critical |

---

## Implications for Build Phases

**Phase 1 (Foundation) can start immediately** — no SAP connectivity needed; logger, types, session-context are pure TypeScript with no external dependencies.

**Phase 2 (Auth) unblocks integration testing** — once `authenticateJWT()` middleware works against a real XSUAA instance, the POST /mcp → tool call loop can be validated end-to-end with a stub tool.

**Phase 3 (OData Client) is the riskiest step** — the `executeHttpRequest` + destination + Principal Propagation chain has environment-specific behavior. Dual local/BTP mode (detecting `VCAP_SERVICES`) means local development remains viable without a BTP connection.

**Phase 4 (Tools) can be developed in parallel** with Phase 3 — tool handler functions can be written against an interface and tested with a mock OData client before the real client is wired.

**Phase 5 (Server Wiring) is pure composition** — no new logic, only connecting the components built in phases 1–4. If phases 1–4 are solid, Phase 5 is low risk.

**Phase 6 (Deployment) should be validated early** — deploying a stub server (health check only) to CF in Phase 1 or 2 catches mta.yaml issues and service binding problems before they block the real deployment.

---

*Researched: 2026-04-10*
