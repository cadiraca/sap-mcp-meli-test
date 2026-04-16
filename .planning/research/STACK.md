# Stack Research: MCP Server on SAP BTP Cloud Foundry

**Research date:** 2026-04-10
**Research question:** What's the standard 2025-2026 stack for building an MCP server on SAP BTP Cloud Foundry with explicit tool registration, Streamable HTTP transport, and XSUAA auth?
**Scope:** TypeScript MCP server on BTP Cloud Foundry — replacing `meli-mcp-bankstatement` with explicit tool registration pattern from `mcb-mcp-test`.

---

## Recommended Stack

### Core: MCP Protocol

**`@modelcontextprotocol/sdk` — version `^1.29.0`**

- **Why this version:** 1.29.0 is the current latest stable (April 2026). v2.0.0-alpha.0 exists but is not recommended for production; v1.x will receive security updates for at least 6 months after v2 ships.
- **Why not v2 alpha:** v2 has breaking changes including removal of deprecated `.tool()`, `.prompt()`, `.resource()` methods. Until stable, the risk is not worth the gain.
- **Transport used:** `StreamableHTTPServerTransport` from `@modelcontextprotocol/sdk/server/streamableHttp.js`. Joule requires this transport with `enableJsonResponse: true` to receive `application/json` instead of `text/event-stream`.
- **Tool registration API:** `McpServer.registerTool(name, { description, inputSchema }, handler)` — the explicit registration pattern. The `inputSchema` takes a Zod `z.object(...)` schema. The SDK converts it to JSON Schema for the LLM and validates inputs at runtime before calling the handler.
- **Zod requirement:** Zod is now an internal runtime dependency of the SDK (dropped from `peerDependencies` as of ~1.27). The user project still needs Zod installed for writing `inputSchema` definitions, but the SDK itself no longer mandates a version range via peer deps.
- **SSE is deprecated:** `SSEServerTransport` is the old transport and should not be used for new implementations. Joule Studio does not support SSE-based destinations.
- **Confidence:** HIGH — actively maintained, 40,621+ dependents, weekly releases.

**Reference:** `mcb-mcp-test/src/index.js` uses `McpServer` + `registerTool` + `StdioServerTransport`. The new server will replace `StdioServerTransport` with `StreamableHTTPServerTransport` for BTP/Joule deployment.

---

### HTTP Server: Express

**`express` — version `^5.2.1`**

- **Why Express 5:** Express 5.1.0 became the npm `latest` tag in March 2025 after the 3-month stability period. Express 5.2.1 is the current release. Express 5 drops Node.js < 18, removes legacy APIs (`app.del()`, `app.param(fn)`), and fixes ReDoS vulnerabilities in path matching.
- **Why not Express 4:** Express 4 enters maintenance mode when v5 is active. New projects should use v5.
- **Why Express at all:** The MCP SDK's `StreamableHTTPServerTransport` requires an HTTP server to handle `POST /mcp`, `GET /mcp`, `DELETE /mcp`, `HEAD /mcp`. Express provides session management, middleware (CORS, security headers), and the `/health` endpoint. The SDK provides optional `@modelcontextprotocol/express` helpers for Host header validation.
- **Alternative considered:** Raw `node:http` — eliminates the dependency, but loses structured routing and middleware. Given BTP deployment complexity, Express is the pragmatic choice.
- **Confidence:** HIGH — stable, well-understood, widely used in SAP BTP samples.

---

### SAP Cloud SDK: Connectivity and HTTP Client

**`@sap-cloud-sdk/connectivity` — version `^4.5.1`**
**`@sap-cloud-sdk/http-client` — version `^4.5.1`**

- **Why these packages:** The SAP Cloud SDK handles destination resolution, XSUAA token exchange, and Cloud Connector tunneling automatically. On BTP Cloud Foundry, `executeHttpRequest({ destinationName, jwt })` resolves the named destination from the Destination Service, exchanges the user JWT for an S/4HANA session token via OAuth2SAMLBearerAssertion, and routes through the Connectivity Service proxy if the backend is on-premise.
- **Why version 4.x:** v4 is the current major release (v4.5.1 as of Feb 2026). v3.x is no longer actively maintained except for critical security patches for up to 3 months. Version 4 releases bi-weekly.
- **Why NOT `@sap-cloud-sdk/odata-v2` or `@sap-cloud-sdk/odata-v4`:** The typed OData client packages generate strongly-typed request builders from EDMX metadata. For this server, OData calls are hand-written via `executeHttpRequest` (following the `mcb-mcp-test` pattern), which gives full control over URL construction, `$select`, `$filter`, `$top` parameters. The typed client would require code generation tooling and couples the server to generated artifacts — wrong tradeoff for explicit-registration architecture.
- **Principal Propagation pattern (proven in `mcb-mcp-test`):**
  ```js
  const jwt = getCurrentJwt(); // from AsyncLocalStorage
  await executeHttpRequest(
    { destinationName: 'S4_EXECUTION_DEST', jwt },
    { method: 'GET', url: `/sap/opu/odata4/...` }
  );
  ```
- **Known issue:** `forwardAuthToken: true` on destinations fetched from instance-level destination service has a known bug where the property is not mapped from `destination.originalProperties`. The workaround (used in `mcb-mcp-test`) is to pass `jwt` directly in the destination config object rather than relying on `forwardAuthToken`.
- **Confidence:** HIGH — official SAP library, production-proven in multiple BTP deployments.

---

### XSUAA Authentication

**`@sap/xssec` — version `^4.13.0`**
**`@sap/xsenv` — version `^4.x`**

- **Why `@sap/xssec` 4.x:** Latest is 4.13.0 (April 2026). v4 requires Node.js 18+ (matches our runtime). CVE-2023-49583 (privilege escalation) affects v3 < 3.6.0 — v4 is patched. Validates XSUAA-issued JWTs presented as Bearer tokens. Provides `createSecurityContext()` for token validation and scope checking.
- **Why `@sap/xsenv` 4.x:** Loads `VCAP_SERVICES` from Cloud Foundry environment. Provides `getServices({ xsuaa: { label: 'xsuaa' } })` to extract XSUAA credentials from the service binding. Also supports `default-env.json` for local development simulation of BTP bindings.
- **Scope of use:** Unlike `meli-mcp-bankstatement` which runs a full OAuth browser flow (`/oauth/authorize`, `/oauth/callback`), the v2 server does NOT do browser auth. Joule handles authentication externally. The server validates the incoming Bearer JWT from Joule via `xssec.createSecurityContext()` to confirm the token is legitimate and extract the user identity for Principal Propagation.
- **Confidence:** HIGH — official SAP library, mandatory for XSUAA JWT validation on BTP.

---

### Schema Validation

**`zod` — version `^3.25.76` (or `^4.x` when SDK fully supports it)**

- **Why Zod 3.25.x for now:** The MCP SDK (v1.29) explicitly tested against Zod 3. A known issue (SDK issue #1143) shows that when using Zod 4 schemas with `registerTool`, field `.describe()` values are NOT preserved in the JSON schema output — this breaks tool parameter descriptions for the LLM. Until this is fixed, stay on Zod 3.25.x.
- **Why NOT Zod 4 yet:** Zod 4 is available (latest: 4.3.6) but the SDK's `zod-to-json-schema` conversion path does not yet correctly propagate `.describe()` annotations from Zod 4 schemas. Parameter descriptions are essential for Joule to understand what each tool argument means.
- **Upgrade path:** Once SDK issue #1143 is resolved, upgrade to `zod@^4` and update schemas. No API changes needed — Zod 4 is backwards-compatible with Zod 3.25.x schemas.
- **Confidence:** HIGH for "use Zod 3.25.x now". MEDIUM for specific version to target when Zod 4 becomes safe.

---

### Session Context: JWT Propagation

**`node:async_hooks` — built-in (no install needed)**

- **Pattern:** `AsyncLocalStorage` from `node:async_hooks` is the proven pattern (from `mcb-mcp-test/src/session-context.js`) for threading the user JWT through async call chains without passing it as a function parameter everywhere.
- **Why this approach:** When Joule sends a POST to `/mcp` with `Authorization: Bearer <jwt>`, the Express middleware extracts the JWT and runs the MCP message handler inside `store.run({ jwt }, handler)`. Any downstream code (OData client) retrieves the JWT via `store.getStore()?.jwt`. This enables Principal Propagation to S/4HANA without polluting tool handler signatures.
- **Implementation (directly from `mcb-mcp-test`):**
  ```ts
  import { AsyncLocalStorage } from 'node:async_hooks';
  const store = new AsyncLocalStorage<{ jwt: string | null }>();
  export const getCurrentJwt = () => store.getStore()?.jwt ?? null;
  export const runWithJwt = (jwt: string | null, fn: () => unknown) =>
    jwt ? store.run({ jwt }, fn) : fn();
  ```
- **Node.js 24 note:** Node.js 24 includes an improved `AsyncContextFrame` implementation making ALS more efficient, but the API is unchanged — existing code works without modification.
- **Confidence:** HIGH — production-proven in `mcb-mcp-test`, standard Node.js pattern for request-scoped context.

---

### TypeScript

**`typescript` — version `^5.8.x`**

- **Why 5.8.x:** TypeScript 5.8 (March 2025) is the current stable release in the 5.x series. TypeScript 6.0 is a "bridge" release with deprecations targeting 7.0 (mid-2026, Go-based compiler). TypeScript 5.8 brings performance improvements in `--watch` mode and fixes for `require()` of ESM in `--module nodenext`. The existing codebase uses `"module": "Node16"` which is compatible with 5.8.
- **Note on TypeScript 6.0:** npm shows 6.0.2 as latest (April 2026). TypeScript 6 is mostly compatible with 5.x for type checking behavior but introduces deprecations. Stay on 5.8.x for this project unless specific 6.0 features are needed.
- **tsconfig targets to keep:** `"target": "ES2022"`, `"module": "Node16"`, `"moduleResolution": "Node16"`, `"strict": true`. These are proven with the existing MCP SDK + SAP Cloud SDK combination.
- **Confidence:** HIGH.

---

### Logging

**`@sap/logging` — version `^6.0.0`** (SAP BTP application-logs service integration)

OR

**`console.error` + structured JSON to stdout** (minimal alternative)

- **Why `@sap/logging`:** Integrates with the SAP BTP `application-logs` service (bound via `mta.yaml`). Provides correlation IDs, request tracing, and structured log output consumable by SAP's log analysis tools.
- **Alternative:** `winston` (v3.x) is already used in `meli-mcp-bankstatement`. For the new cleaner architecture, the simpler option is acceptable. `mcb-mcp-test` uses `console.error` for simplicity.
- **Recommendation:** Use `console.error` + structured JSON for v1 (minimum viable). Add `@sap/logging` or `winston` only when BTP log analysis is actively needed.
- **Confidence:** MEDIUM — logging is infrastructure, not correctness-critical for v1.

---

### Security Middleware

**`helmet` — version `^7.x`**
**`cors` — version `^2.8.x`**

- **Why helmet:** Sets standard HTTP security headers (CSP, HSTS, X-Frame-Options). Required for BTP deployment to pass security review.
- **Why cors:** Joule Studio makes cross-origin POST requests to `/mcp`. CORS headers must be set correctly. For Joule, `CORS_ALLOWED_ORIGINS` should include the Joule origin or be permissive in development.
- **Confidence:** HIGH — both are standard Express middleware, unchanged from `meli-mcp-bankstatement`.

---

### Runtime and Platform

**Node.js `>=18.0.0`** (BTP nodejs_buildpack provides 18.x or 20.x LTS)

- **Why 18+:** All dependencies require it (`@sap/xssec` 4.x, Express 5, MCP SDK 1.x).
- **BTP buildpack:** `nodejs_buildpack` on Cloud Foundry. Memory: 256M minimum. Disk: 1G.
- **Confidence:** HIGH.

---

### Build and Deployment

**`mbt` (Cloud MTA Build Tool) — for `mbt build` → produces `.mtar`**
**`cf` CLI — for `cf deploy`**
**`npm run build` — `tsc` compilation before `mbt build`**

- **mta.yaml resources required:**
  - `xsuaa` (application plan) — bound for JWT validation and OAuth configuration
  - `destination` (lite plan) — bound for resolving SAP system destinations
  - `connectivity` (lite plan) — bound for Cloud Connector tunneling to on-premise S/4HANA
  - `application-logs` (lite plan) — optional but recommended for log analysis
- **Build optimization:** Do NOT include `node_modules/` in the `.mtar` artifact — BTP runs `npm install` during staging. This avoids 58MB+ archive files and 10-minute deploy cycles.
- **Confidence:** HIGH — identical to existing `meli-mcp-bankstatement` deployment model.

---

## What NOT to Use

| Package / Approach | Reason to Avoid |
|---|---|
| `SSEServerTransport` | Deprecated in MCP spec; Joule Studio does not support SSE-based destinations. Use `StreamableHTTPServerTransport` only. |
| `@sap-cloud-sdk/odata-v4` (typed client) | Requires code generation from EDMX; couples server to generated artifacts. Use `executeHttpRequest` directly instead. |
| `@sap-cloud-sdk/resilience` | Adds circuit-breaker complexity unnecessary for v1. Add only if timeout/retry problems emerge in production. |
| `axios` (direct use) | SAP Cloud SDK uses axios internally; direct axios use bypasses the SDK's destination resolution and JWT injection. Always go through `executeHttpRequest`. |
| Dynamic OData discovery (3-level registry) | The 3-level `discover-sap-data` / `get-entity-metadata` / `execute-sap-operation` pattern from `meli-mcp-bankstatement` is explicitly out of scope. Explicit `registerTool` per operation. |
| OAuth browser flow (`/oauth/authorize`, `/oauth/callback`) | Joule handles auth externally. The server only validates incoming Bearer JWTs. No browser redirect flow needed. |
| `jsdom` / `@xmldom/xmldom` | Used in `meli-mcp-bankstatement` for OData V2 metadata XML parsing. With explicit tool registration and OData V4 only, metadata parsing is not needed. |
| `express-rate-limit` | Optional for v1. Add if DOS protection becomes a requirement after initial deployment. |
| Zod 4 (immediately) | Known issue: `.describe()` field annotations not propagated through SDK's `zod-to-json-schema` conversion. Use Zod 3.25.x until SDK issue #1143 is resolved. |
| `@modelcontextprotocol/sdk` v2.0.0-alpha | Alpha; breaking API changes; not recommended for production until stable release. |

---

## Summary: Exact Package List

```json
{
  "dependencies": {
    "@modelcontextprotocol/sdk": "^1.29.0",
    "@sap-cloud-sdk/connectivity": "^4.5.1",
    "@sap-cloud-sdk/http-client": "^4.5.1",
    "@sap/xssec": "^4.13.0",
    "@sap/xsenv": "^4.0.0",
    "cors": "^2.8.5",
    "express": "^5.2.1",
    "helmet": "^7.0.0",
    "zod": "^3.25.76"
  },
  "devDependencies": {
    "@types/cors": "^2.8.0",
    "@types/express": "^5.0.0",
    "@types/node": "^18.x",
    "typescript": "^5.8.0",
    "prettier": "^3.x",
    "eslint": "^9.x",
    "typescript-eslint": "^8.x"
  }
}
```

**Removed vs `meli-mcp-bankstatement`:**
- `@sap-cloud-sdk/odata-v2`, `@sap-cloud-sdk/odata-v4`, `@sap-cloud-sdk/resilience` — not needed
- `@xmldom/xmldom`, `jsdom` — no XML metadata parsing needed
- `axios` — not used directly; goes through SDK
- `winston` — replaced by structured console logging for v1
- `express-rate-limit` — deferred to v2
- `dotenv` — replaced by manual env parsing (mcb-mcp-test pattern) or kept as optional

**Added vs `mcb-mcp-test`:**
- `@sap/xssec`, `@sap/xsenv` — XSUAA JWT validation (not needed in mcb-mcp-test's local dev mode)
- `helmet` — security headers for BTP deployment
- TypeScript compilation pipeline (mcb-mcp-test uses plain JS)

---

## Confidence Summary

| Decision | Confidence | Rationale |
|---|---|---|
| `@modelcontextprotocol/sdk ^1.29.0` | HIGH | Current stable; v2 alpha not ready |
| `StreamableHTTPServerTransport` with `enableJsonResponse: true` | HIGH | Confirmed working in `meli-mcp-bankstatement`; Joule requirement documented |
| `McpServer.registerTool()` with Zod `inputSchema` | HIGH | Official API; used in `mcb-mcp-test` |
| `@sap-cloud-sdk/connectivity` + `http-client ^4.5.1` | HIGH | Current release; bi-weekly cadence |
| `executeHttpRequest({ destinationName, jwt })` for Principal Propagation | HIGH | Proven pattern in `mcb-mcp-test` |
| `@sap/xssec ^4.13.0` for JWT validation | HIGH | Latest; CVE-patched |
| `zod ^3.25.76` (not Zod 4) | HIGH | Zod 4 has known `.describe()` propagation issue with SDK |
| `express ^5.2.1` | HIGH | New stable default on npm since March 2025 |
| `AsyncLocalStorage` for JWT context | HIGH | Node.js built-in; proven pattern from `mcb-mcp-test` |
| `typescript ^5.8.x` | HIGH | Current stable; 6.0 exists but adds deprecations not yet needed |
| MTA deployment with `mbt` | HIGH | Identical to working `meli-mcp-bankstatement` deployment |
| Skip Zod 4 until SDK issue resolved | MEDIUM | Issue confirmed in SDK GitHub; fix timeline unknown |
| `console.error` over `winston`/`@sap/logging` for v1 | MEDIUM | Acceptable for v1; upgrade path clear if needed |

---

## Sources

- [@modelcontextprotocol/sdk npm](https://www.npmjs.com/package/@modelcontextprotocol/sdk)
- [MCP TypeScript SDK GitHub](https://github.com/modelcontextprotocol/typescript-sdk)
- [MCP Transport Specification 2025-03-26](https://modelcontextprotocol.io/specification/2025-03-26/basic/transports)
- [@sap-cloud-sdk/connectivity npm](https://www.npmjs.com/package/@sap-cloud-sdk/connectivity)
- [@sap-cloud-sdk/http-client npm](https://www.npmjs.com/package/@sap-cloud-sdk/http-client)
- [SAP Cloud SDK JS GitHub](https://github.com/SAP/cloud-sdk-js)
- [@sap/xssec npm](https://www.npmjs.com/package/@sap/xssec)
- [Zod npm](https://www.npmjs.com/package/zod)
- [Zod v4 release notes](https://zod.dev/v4)
- [Express 5.1.0 stable release announcement](https://expressjs.com/2025/03/31/v5-1-latest-release.html)
- [SAP Community: MCP Server for Joule Studio using AI Core](https://community.sap.com/t5/technology-blog-posts-by-sap/from-prompt-to-production-creating-an-mcp-server-for-joule-studio-using-ai/ba-p/14338394)
- [SAP Cloud SDK Destinations Guide](https://sap.github.io/cloud-sdk/docs/js/features/connectivity/destinations)
- [Node.js AsyncLocalStorage docs](https://nodejs.org/api/async_context.html)
- [TypeScript 5.8 announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-5-8/)
- [SDK issue #1143: Zod 4 descriptions not propagated](https://github.com/modelcontextprotocol/typescript-sdk/issues/1143)
