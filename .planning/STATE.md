# Project State

## Project Reference

See: .planning/PROJECT.md (updated 2026-04-10)

**Core value:** A single registered MCP tool that reads bank statement monitor data from SAP through Joule, proving the explicit-tool-registration pattern works end-to-end with XSUAA auth and Streamable HTTP.
**Current focus:** Phase 4 — Deployment

## Current Position

Phase: 4 of 4 (Deployment)
Plan: 1 of 2 in current phase
Status: In Progress
Last activity: 2026-04-13 — Completed Plan 01: Fixed SAP_EXECUTION_DESTINATION_NAME to s4destrt (TS4/UAT), built .mtar archive (112 KB); DEPL-01, DEPL-02 satisfied

Phase: 02.1-oauth-proxy
Plan: 2 of 2 in current phase (02.1-02 COMPLETE)
Status: Phase Complete

Progress: [████████░░] 85%

## Performance Metrics

**Velocity:**
- Total plans completed: 5
- Average duration: 3.8 min
- Total execution time: 19 min

**By Phase:**

| Phase | Plans | Total | Avg/Plan |
|-------|-------|-------|----------|
| 01-foundation | 2 | 5 min | 2.5 min |
| 02-authentication | 2 | 12 min | 6 min |
| 03-odata-and-tools | 2 | 5 min | 2.5 min |
| 04-deployment | 1 | 1 min | 1 min |

**Recent Trend:**
- Last 5 plans: 3 min, 4 min, 8 min, 3 min, 2 min
- Trend: stable

*Updated after each plan completion*
| Phase 02.1-oauth-proxy P01 | 2 | 2 tasks | 5 files |
| Phase 02.1-oauth-proxy P02 | 3 | 2 tasks | 4 files |

## Accumulated Context

### Decisions

Decisions are logged in PROJECT.md Key Decisions table.
Recent decisions affecting current work:

- [Init]: Explicit tool registration over 3-level discovery — full control, better Joule tool descriptions
- [Init]: `StreamableHTTPServerTransport` with `enableJsonResponse: true` — non-negotiable for Joule
- [Init]: SAP Cloud SDK `executeHttpRequest` for OData calls — handles PP, destination, Cloud Connector
- [Init]: AsyncLocalStorage for JWT propagation — proven in mcb-mcp-test, avoids parameter threading
- [Init]: Single entity `C_BankStatementMonitorTP` for v1 — minimum scope to prove end-to-end pattern
- [Phase 01-foundation]: Added jiti dev dep - ESLint 9.39.4 requires it to load TypeScript eslint.config.ts files
- [Phase 01-foundation]: type:module in package.json essential for Node16 module resolution with @modelcontextprotocol/sdk .js extension imports
- [Phase 01-foundation]: Flat layout at repo root (not nested subdirectory) - matches mcp-builder skill pattern
- [Phase 01-02]: onsessioninitialized callback is the ONLY correct place to store transport — SDK assigns session ID during initialize response, not before
- [Phase 01-02]: enableJsonResponse:true is non-negotiable for Joule/claude mcp add compatibility (SSE rejected by both)
- [Phase 01-02]: One McpServer + one StreamableHTTPServerTransport per session — createMcpServer() called inside POST /mcp handler for new sessions
- [Phase 02-01]: @sap/xssec v4 Promise API (createSecurityContext) — handles JWKS cache, key rotation, XSUAA scope format; v3 callback API is deprecated
- [Phase 02-01]: RS-only auth pattern via mcpAuthMetadataRouter — XSUAA is the authorization server, MCP server is resource server only (no token issuance)
- [Phase 02-01]: oauthMetadata.issuer = credentials.url exactly (no trailing slash, no path) — must match iss claim in XSUAA JWTs
- [Phase 02-01]: Side-effect import of bearerAuth.js in jwt-context.ts required for req.auth module augmentation to apply to Express Request type
- [Phase 02-01]: XsuaaService(credentials as any) — CJS typings mismatch in ESM project; skipLibCheck:true already set
- [Phase 02-authentication]: expiresAt ?? 0 fallback for optional AuthInfo.expiresAt in RS-only auth pattern — no timer scheduled without refresh token so fallback has no runtime impact
- [Phase 02-authentication]: TokenManager.clear() called in both transport.onclose AND DELETE /mcp — two distinct session termination paths both must cancel timers
- [Phase 03-01]: VCAP_SERVICES checked at query() call time (not constructor) — ensures dotenv loaded before first OData call
- [Phase 03-01]: getJwt() called fresh on every query() call — never cached, preserves per-request principal propagation
- [Phase 03-01]: encodeURIComponent for OData filter values (not URLSearchParams) — avoids Pitfall P6 (+vs%20)
- [Phase 03-01]: explicit jwt in executeHttpRequest — forwardAuthToken workaround applied unconditionally (safe regardless of SDK version)
- [Phase 03-01]: extractSapError digs through err.response.data and err.cause.response.data — err.message alone gives useless HTTP status messages
- [Phase 03-02]: ODataClient instance scoped to registerAllBankStatementTools() (not module-level) — JWT fetched fresh by ODataClient.query() on every call, never cached at tool level
- [Phase 03-02]: enforceSize() trims records array from tail — preserves earliest/most relevant records for date-ordered bank statement queries
- [Phase 03-02]: OData V4 date values unquoted in $filter (KeyDate ge 2026-01-01), string IDs single-quoted (CompanyCode eq 'MLA') — consistent with RESEARCH.md Pitfall 4
- [Phase 04-01]: SAP_EXECUTION_DESTINATION_NAME is s4destrt (TS4/UAT) — not s4ds4rt (DS4/dev). Locked decision, single-char difference, verified in mta.yaml.
- [Phase 02.1-oauth-proxy]: jose (SDK sub-dep) used for IAS JWT verification — @sap/xssec XSUAA-specific, fails on IAS iss claim
- [Phase 02.1-oauth-proxy]: Audience validation omitted from IAS verifier — IAS token aud format unverified until live testing; TODO comment added
- [Phase 02.1-oauth-proxy]: IAS credentials from plain env vars (not VCAP_SERVICES/@sap/xsenv) — IAS is external OAuth app, not BTP service binding
- [Phase 02.1-02]: skipLocalPkceValidation=false on IasOAuthServerProvider — SDK verifies MCP client PKCE locally; IAS validates server-generated PKCE independently
- [Phase 02.1-02]: GET /oauth/callback is plain Express route outside mcpAuthRouter — bridge between two PKCE legs
- [Phase 02.1-02]: TokenManager renamed xsuaaTokenUrl to tokenUrl — IdP-agnostic; IAS token endpoint used directly

### Roadmap Evolution

- Phase 02.1 inserted after Phase 2: OAuth Proxy (URGENT) — MCP server acts as its own OAuth 2.1 authorization server with DCR support, delegating user authentication to SAP IAS. Discovered during Phase 4 deployment that XSUAA does not support DCR, breaking Claude Desktop/mcp-remote OAuth flow.

### Pending Todos

None yet.

### Blockers/Concerns

- [Phase 3]: Verify empirically that `$top` and `$select` presets keep responses under 10 KB with real production data (forwardAuthToken workaround resolved: always pass jwt explicitly)

## Session Continuity

Last session: 2026-04-13
Stopped at: Completed 02.1-02-PLAN.md — IasOAuthServerProvider (two-leg PKCE proxy), mcpAuthRouter wired, /oauth/callback handler, requireBearerAuth on /mcp routes, DNS rebinding protection enabled, TokenManager adapted for IAS.
Resume file: None
