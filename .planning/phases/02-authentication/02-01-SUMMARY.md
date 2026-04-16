---
phase: 02-authentication
plan: 01
subsystem: auth
tags: [xsuaa, jwt, asynclocalstorage, oauth2, rfc9728, mcp-sdk, sap-xssec, sap-xsenv, bearer-auth]

# Dependency graph
requires:
  - phase: 01-foundation
    provides: Express server with StreamableHTTPServerTransport + session management + ping tool scaffold

provides:
  - XSUAA JWT validation on all /mcp endpoints via @sap/xssec v4 + requireBearerAuth middleware
  - RFC 9728 protected resource metadata at /.well-known/oauth-protected-resource (XSUAA as auth server)
  - AsyncLocalStorage JWT threading from Express middleware to MCP tool handlers (getJwt(), getJwtContext())
  - Server exits with code 1 and clear instructions when XSUAA credentials not found
  - Ping tool proves end-to-end auth by returning authenticated=true and clientId from JWT context

affects:
  - 02-authentication (Plan 02: TokenManager proactive refresh uses REFRESH_MARGIN_SECONDS from constants.ts and JwtContext from types.ts)
  - 03-odata-tools (OData client will call getJwt() via AsyncLocalStorage for SAP Cloud SDK principal propagation)

# Tech tracking
tech-stack:
  added:
    - "@sap/xssec ^4.13.0 — offline JWKS-cached XSUAA JWT validation via XsuaaService + createSecurityContext"
    - "@sap/xsenv ^6.2.0 — reads XSUAA credentials from VCAP_SERVICES (BTP) or default-env.json (local dev)"
    - "node:async_hooks AsyncLocalStorage — JWT context threading without parameter passing"
    - "mcpAuthMetadataRouter, requireBearerAuth, getOAuthProtectedResourceMetadataUrl from @modelcontextprotocol/sdk (already installed)"
  patterns:
    - "RS-only OAuth 2.1 pattern: MCP server is resource server only, delegates auth to XSUAA authorization server"
    - "OAuthTokenVerifier adapter: thin wrapper mapping @sap/xssec createSecurityContext result to MCP SDK AuthInfo shape"
    - "AsyncLocalStorage JWT threading: jwtContextMiddleware populates store after requireBearerAuth; tool handlers call getJwt() without parameter"
    - "Startup credential gate: getXsuaaCredentials() called before any route registration; process.exit(1) if missing"
    - "Fake request pattern: { headers: { authorization: Bearer ${token} } } required by xssec createSecurityContext API"

key-files:
  created:
    - src/auth/xsuaa-credentials.ts
    - src/auth/xsuaa-verifier.ts
    - src/auth/jwt-context.ts
  modified:
    - src/index.ts
    - src/tools/ping.ts
    - src/types.ts
    - src/constants.ts
    - package.json

key-decisions:
  - "Use @sap/xssec v4 Promise API (createSecurityContext) — handles JWKS cache, key rotation, XSUAA-specific scope format automatically"
  - "RS-only auth pattern via mcpAuthMetadataRouter (not mcpAuthRouter) — XSUAA is the authorization server, this server is resource server only"
  - "XSUAA issuer = credentials.url exactly (no trailing slash, no path) — must match iss claim in JWT or offline validation fails"
  - "import @modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js in jwt-context.ts to apply req.auth module augmentation"
  - "XsuaaService instantiated with credentials as any due to CJS typings mismatch in ESM project (eslint-disable comment added)"

patterns-established:
  - "Pattern: OAuthTokenVerifier adapter — implement verifyAccessToken(), call createSecurityContext with fake req, map to AuthInfo"
  - "Pattern: JWT context middleware chain — requireBearerAuth → jwtContextMiddleware → mcpHandler (strict ordering)"
  - "Pattern: Credential gate at startup — wrap credential loading in try/catch, process.exit(1) with actionable message on failure"

requirements-completed: [AUTH-01, AUTH-02, AUTH-03, AUTH-04]

# Metrics
duration: 4min
completed: 2026-04-11
---

# Phase 2 Plan 01: Authentication — XSUAA JWT Validation and AsyncLocalStorage Threading Summary

**XSUAA JWT validation via @sap/xssec v4 with RFC 9728 protected resource metadata and AsyncLocalStorage JWT threading on all /mcp endpoints**

## Performance

- **Duration:** ~4 min
- **Started:** 2026-04-11T02:45:36Z
- **Completed:** 2026-04-11T02:48:54Z
- **Tasks:** 2 of 2
- **Files modified:** 7

## Accomplishments

- Wired `requireBearerAuth` + XSUAA verifier on `POST/GET/DELETE /mcp` — unauthenticated requests return 401 with `WWW-Authenticate: Bearer resource_metadata=...` header
- Published `/.well-known/oauth-protected-resource` (RFC 9728) via `mcpAuthMetadataRouter` pointing to XSUAA as authorization server — Claude Desktop can auto-discover and initiate OAuth PKCE flow natively
- `AsyncLocalStorage` JWT threading allows tool handlers to call `getJwt()` / `getJwtContext()` without parameter passing — ping tool proves this end-to-end
- Server exits with code 1 and clear `default-env.json` instructions when XSUAA credentials are absent — no silent startup without auth

## Task Commits

Each task was committed atomically:

1. **Task 1: Install SAP deps, create XSUAA credential loader and JWT verifier** - `26071fe` (feat)
2. **Task 2: Wire auth middleware and RFC 9728 metadata into Express server** - `bfc6bad` (feat)

## Files Created/Modified

- `src/auth/xsuaa-credentials.ts` — `getXsuaaCredentials()` reads XSUAA binding from xsenv (VCAP_SERVICES or default-env.json), caches result
- `src/auth/xsuaa-verifier.ts` — `createXsuaaVerifier()` returns `OAuthTokenVerifier` backed by `@sap/xssec` v4 `createSecurityContext`; maps `ValidationError` to actionable error messages (expired / invalid token)
- `src/auth/jwt-context.ts` — `jwtStore` (AsyncLocalStorage), `getJwt()`, `getJwtContext()`, `jwtContextMiddleware`
- `src/index.ts` — adds `mcpAuthMetadataRouter`, `requireBearerAuth`, `jwtContextMiddleware` to Express; startup credential gate; `HEAD /mcp` and `/health` remain public
- `src/tools/ping.ts` — calls `getJwtContext()` in handler, returns `authenticated: true` and `clientId` when JWT context present
- `src/types.ts` — added `XsuaaCredentials` and `JwtContext` interfaces
- `src/constants.ts` — added `REFRESH_MARGIN_SECONDS = 300` (5-min proactive refresh window, used by Plan 02 TokenManager)
- `package.json` — added `@sap/xssec ^4.13.0` and `@sap/xsenv ^6.2.0` runtime dependencies

## Decisions Made

- Used `@sap/xssec v4` Promise API (`createSecurityContext`) — v3 callback API is deprecated; v4 handles JWKS cache, key rotation, XSUAA-specific scope format (`xsappname!t123.ScopeName`) automatically
- RS-only auth pattern via `mcpAuthMetadataRouter` (not `mcpAuthRouter`) — XSUAA is the authorization server; this server never issues tokens
- `oauthMetadata.issuer = credentials.url` exactly — must match `iss` claim in XSUAA JWTs or offline validation fails (Pitfall 1 from research)
- Side-effect import of `@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js` in `jwt-context.ts` to apply the `req.auth` module augmentation to Express Request type
- `XsuaaService(credentials as any)` — CJS-style constructor typings from xssec don't align with ESM project's type inference; `as any` with eslint-disable comment is the pragmatic fix given `skipLibCheck: true` is already set

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Module augmentation import for req.auth**
- **Found during:** Task 1 verification (typecheck)
- **Issue:** `src/auth/jwt-context.ts` accessed `req.auth` which TypeScript didn't know about; the MCP SDK adds this via module augmentation in `bearerAuth.d.ts` but only when that module is imported
- **Fix:** Added `import '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js'` as side-effect import in `jwt-context.ts`
- **Files modified:** `src/auth/jwt-context.ts`
- **Verification:** `npm run typecheck` passes with no errors
- **Committed in:** `26071fe` (Task 1 commit)

**2. [Rule 1 - Bug] XsuaaService constructor type mismatch**
- **Found during:** Task 1 verification (typecheck)
- **Issue:** `new XsuaaService(credentials as Parameters<typeof XsuaaService>[0])` errored with TS2344 — `typeof XsuaaService` is a `require()`-style CJS export; `Parameters<>` utility doesn't work on it in Node16 ESM context
- **Fix:** Changed to `new XsuaaService(credentials as any)` with eslint-disable comment
- **Files modified:** `src/auth/xsuaa-verifier.ts`
- **Verification:** `npm run typecheck` passes; `npm run lint` passes
- **Committed in:** `26071fe` (Task 1 commit)

---

**Total deviations:** 2 auto-fixed (both Rule 1 — TypeScript type bugs in auth module)
**Impact on plan:** Both fixes necessary for typecheck to pass. No behavior change, no scope creep.

## Issues Encountered

- `@sap/xssec` ships CJS-style `typings` (not `types`), using `export =` module syntax — this is compatible with `esModuleInterop: true` and `allowSyntheticDefaultImports: true` in tsconfig, but constructor parameter inference via `Parameters<>` doesn't work. Resolved with `as any` cast.

## User Setup Required

**External service configuration required.** Before running the server locally:

1. Copy `default-env.json.example` to `default-env.json`
2. Fill in your XSUAA service key credentials (`clientid`, `clientsecret`, `url`, `uaadomain`, `xsappname`)
3. Verify: `npm run start:http` — server should start successfully; `curl http://localhost:3000/health` should return 200

Without `default-env.json`, the server exits immediately with code 1 and prints setup instructions.

## Next Phase Readiness

- Auth layer is complete — all `/mcp` endpoints protected with XSUAA JWT validation
- `getJwt()` / `getJwtContext()` are available for Phase 3 OData client to retrieve JWT for SAP Cloud SDK `executeHttpRequest({ jwt })`
- Plan 02 (TokenManager) can use `REFRESH_MARGIN_SECONDS` from `constants.ts` and `JwtContext` from `types.ts`
- AUTH-01 through AUTH-04 requirements satisfied

---
*Phase: 02-authentication*
*Completed: 2026-04-11*
