# Phase 2: Authentication - Research

**Researched:** 2026-04-10
**Domain:** XSUAA JWT validation, MCP OAuth 2.1 (RFC 9728), AsyncLocalStorage, proactive token refresh
**Confidence:** HIGH

---

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Token acquisition flow:**
- Two primary consumers: SAP Joule (BTP destination sends JWT automatically) and Claude Desktop (needs OAuth flow to acquire token)
- Implement native MCP OAuth 2.1 per the MCP spec: server publishes `/.well-known/oauth-protected-resource` (RFC 9728) metadata pointing to XSUAA as the authorization server
- Claude Desktop auto-discovers the metadata and handles the browser redirect + PKCE flow natively — no `mcp-remote` package needed, no clipboard copy-paste
- No custom `/oauth/authorize` or `/oauth/callback` endpoints needed — the MCP SDK + XSUAA handle the flow via the standard spec
- **Dual auth path**: If request has a valid Bearer JWT, accept it (Joule path). If no token, return 401 with RFC 9728 metadata so Claude Desktop can start the OAuth flow. Same JWT validation logic for both paths.

**Local dev auth mode:**
- Always use real XSUAA for local development via `default-env.json` credentials — no auth bypass mode
- Auto-detect BTP vs local based on `VCAP_SERVICES` presence: if VCAP_SERVICES exists, use BTP destination service + cloud SDK; if not, use default-env.json XSUAA credentials
- The `/.well-known/oauth-protected-resource` metadata always points to the real XSUAA authorization server URL, even locally — Claude Desktop can do the full OAuth flow against real XSUAA during local dev
- For MCP Inspector testing: manually obtain a service key token from BTP cockpit or Postman and paste into MCP Inspector's Authorization header
- `xs-security.json` already includes `http://localhost:3000/oauth/callback` and MCP Inspector port redirect URIs

**Auth failure responses:**
- Return actionable, categorized error messages that help the LLM guide the user:
  - `token expired` — "Session expired. Please re-authenticate."
  - `invalid token` — "Authentication failed: invalid token."
  - `missing token` — "No authentication token provided."
  - `insufficient scope` — "Access denied: missing BankStatementMonitor.Read scope."
- Proactive token refresh: TokenManager checks JWT expiry before each tool call. If <5 minutes remaining, automatically refresh using the refresh token. User never sees an expiry error during normal operation.
- If proactive refresh fails (refresh token also expired): return error with re-auth guidance.

### Claude's Discretion
- AsyncLocalStorage implementation details for JWT threading
- Exact TokenManager refresh timing and retry logic
- XSUAA library choice (`@sap/xssec` vs alternatives)
- HTTP middleware ordering and error response format structure
- Whether to use Dynamic Client Registration (RFC 7591) for Claude Desktop or pre-configure client credentials

### Deferred Ideas (OUT OF SCOPE)
- DNS rebinding protection in production (currently disabled for local dev) — Phase 4 or security hardening phase
- Rate limiting per user session — v2 requirements (AUTH-08)
- CORS restriction to specific MCP client domains — v2 requirements (AUTH-07)
</user_constraints>

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| AUTH-01 | Server validates incoming Bearer JWT tokens against XSUAA instance using `@sap/xssec` | `@sap/xssec` v4 `XsuaaService` + `createSecurityContext`; offline validation via JWKS cache; `ValidationError` for invalid/expired tokens |
| AUTH-02 | Server propagates user identity to S/4HANA via SAP Cloud SDK `executeHttpRequest({ destinationName, jwt })` for Principal Propagation | JWT extracted from `secContext.token.jwt`; stored in AsyncLocalStorage; retrieved in OData client layer (Phase 3 concern, but JWT must be accessible from context) |
| AUTH-03 | Server uses `AsyncLocalStorage` to thread JWT from Express request through to OData client without parameter passing | Node.js built-in `AsyncLocalStorage`; `store.run({ jwt }, next)` in middleware; `store.getStore()` in tool handlers |
| AUTH-04 | Server exposes `/oauth/authorize` → XSUAA redirect → `/oauth/callback` flow so users can acquire Bearer tokens for `claude mcp add` registration | **Superseded by locked decision**: native MCP OAuth 2.1 via `mcpAuthMetadataRouter` + `ProxyOAuthServerProvider` pointing to XSUAA; Claude Desktop does the flow natively via RFC 9728 discovery |
| AUTH-05 | Server proactively refreshes JWT tokens 5 minutes before expiry via `TokenManager` | Per-session refresh timer via `setTimeout`; `expiresAt` from `secContext.token.payload.exp`; XSUAA refresh token grant via `POST {url}/oauth/token` with `grant_type=refresh_token` |
</phase_requirements>

---

## Summary

Phase 2 authentication has three distinct technical concerns: (1) JWT validation middleware using `@sap/xssec` v4, (2) JWT propagation via `AsyncLocalStorage` to avoid threading JWTs through every function call, and (3) the MCP OAuth 2.1 discovery layer using `mcpAuthMetadataRouter` from the SDK so Claude Desktop can auto-discover XSUAA and do the OAuth flow natively.

The MCP SDK 1.29.0 (already installed) ships everything needed: `mcpAuthMetadataRouter` for publishing RFC 9728 protected resource metadata, `requireBearerAuth` middleware for token validation, and `ProxyOAuthServerProvider` for proxying OAuth flows to XSUAA. The pattern is: this server is a pure **resource server** (RS-only, not an authorization server). It publishes `/.well-known/oauth-protected-resource` pointing to XSUAA as the authorization server, and validates tokens that XSUAA issued. Claude Desktop sees the 401, fetches the PRM document, discovers XSUAA, does the OAuth PKCE flow directly with XSUAA, and sends the resulting JWT in `Authorization: Bearer`.

For JWT validation, `@sap/xssec` v4 (current version 4.13.0) is the canonical SAP library. It uses offline validation via JWKS caching — no introspection round-trip per request. The key API is: instantiate `XsuaaService(credentials)`, then call `createSecurityContext(authService, { req })`. The `ValidationError` error class distinguishes auth failures from server errors. The raw JWT string is at `secContext.token.jwt` for forwarding to SAP Cloud SDK.

**Primary recommendation:** Use `mcpAuthMetadataRouter` (RS-only mode) + `requireBearerAuth` from MCP SDK, with `@sap/xssec` v4 as the `verifyAccessToken` implementation. Wire JWT into `AsyncLocalStorage` in the `requireBearerAuth` chain. Schedule proactive refresh with `setTimeout` per session, refreshing via XSUAA's token endpoint when `exp - Date.now()/1000 < 300`.

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@sap/xssec` | ^4.13.0 | XSUAA JWT validation (offline, JWKS-cached) | SAP-provided library; handles XSUAA-specific JWT structure, key rotation, offline validation; v4 is Promise-based |
| `@modelcontextprotocol/sdk` | ^1.29.0 (already installed) | `mcpAuthMetadataRouter`, `requireBearerAuth`, `ProxyOAuthServerProvider` | Already installed; ships all OAuth 2.1/RFC 9728 MCP auth primitives |
| `node:async_hooks` (`AsyncLocalStorage`) | Node.js built-in (>=16) | JWT threading from request to tool handler | Zero-dependency; Node.js 18+ which is already required |
| `@sap/xsenv` | ^5.x | Read XSUAA credentials from `VCAP_SERVICES` / `default-env.json` | SAP standard; auto-detects BTP vs local; parses `default-env.json` transparently |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `node:crypto` | Built-in | Generate state parameter for OAuth flows | Already used in Phase 1 for `randomUUID()` |
| `dotenv` | Already installed | Load `.env` for `XSUAA_*` vars in local dev | Already installed |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `@sap/xssec` v4 | `jsonwebtoken` + JWKS manual fetch | xssec handles XSUAA-specific claims, key rotation, scope format (`xsappname!t123.scope`); manual approach misses these |
| `mcpAuthMetadataRouter` | Custom `/.well-known/*` endpoint | mcpAuthMetadataRouter is the SDK-blessed implementation; custom risks spec non-compliance |
| `AsyncLocalStorage` | Passing JWT as parameter | Parameter threading pollutes every function signature; AsyncLocalStorage is the established Node.js pattern |
| `@sap/xsenv` | Manual `VCAP_SERVICES` JSON parsing | xsenv handles service name lookup, multi-instance, and `default-env.json` — saves significant boilerplate |

**Installation:**
```bash
npm install @sap/xssec @sap/xsenv
```

---

## Architecture Patterns

### Recommended Project Structure

```
src/
├── index.ts              # Add mcpAuthMetadataRouter + requireBearerAuth wiring
├── auth/
│   ├── xsuaa-verifier.ts # OAuthTokenVerifier impl wrapping @sap/xssec
│   ├── jwt-context.ts    # AsyncLocalStorage store + helper functions
│   └── token-manager.ts  # Per-session proactive refresh scheduler
├── mcp-server.ts         # Unchanged (ping tool)
├── tools/
│   └── ping.ts           # Phase 3 tools added here
├── types.ts              # Add JwtContext interface
└── constants.ts          # Add XSUAA credential constants
```

### Pattern 1: RS-Only MCP Auth (mcpAuthMetadataRouter)

**What:** The MCP server acts as a pure OAuth 2.0 resource server. It publishes RFC 9728 protected resource metadata at `/.well-known/oauth-protected-resource` pointing to XSUAA as the authorization server. MCP clients (Claude Desktop, VS Code) auto-discover XSUAA and do the OAuth PKCE flow directly with it.

**When to use:** Always — this is the locked decision. No custom `/oauth/authorize` or `/oauth/callback` routes.

**Example:**
```typescript
// Source: MCP SDK router.d.ts + MCP auth tutorial (modelcontextprotocol.io)
import { mcpAuthMetadataRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import type { OAuthMetadata } from '@modelcontextprotocol/sdk/shared/auth.js';

// XSUAA URLs from credentials (read via @sap/xsenv)
// XSUAA exposes: {url}/.well-known/openid-configuration (OIDC discovery)
// which contains authorization_endpoint, token_endpoint, etc.
const xsuaaUrl = credentials.url; // e.g. https://<subdomain>.authentication.<region>.hana.ondemand.com
const mcpServerUrl = new URL(`https://${process.env.CF_APP_URL ?? 'localhost:3000'}`);

const oauthMetadata: OAuthMetadata = {
  issuer: xsuaaUrl,
  authorization_endpoint: `${xsuaaUrl}/oauth/authorize`,
  token_endpoint: `${xsuaaUrl}/oauth/token`,
  response_types_supported: ['code'],
};

// Register RFC 9728 /.well-known/oauth-protected-resource endpoint
// and /.well-known/oauth-authorization-server endpoint (AS metadata forwarded)
app.use(mcpAuthMetadataRouter({
  oauthMetadata,
  resourceServerUrl: mcpServerUrl,
  scopesSupported: ['BankStatementMonitor.Read'],
  resourceName: 'Bank Statement Monitor MCP Server',
}));

// requireBearerAuth validates token and sets req.auth
const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(mcpServerUrl);
const authMiddleware = requireBearerAuth({
  verifier: xsuaaVerifier,           // OAuthTokenVerifier impl (see Pattern 2)
  requiredScopes: [],                 // scope check done inside xsuaaVerifier
  resourceMetadataUrl,               // included in WWW-Authenticate on 401
});

// Apply auth to MCP endpoints only
app.post('/mcp', authMiddleware, mcpPostHandler);
app.get('/mcp', authMiddleware, mcpGetHandler);
app.delete('/mcp', authMiddleware, mcpDeleteHandler);
```

### Pattern 2: XSUAA Token Verifier (OAuthTokenVerifier)

**What:** Implement the `OAuthTokenVerifier` interface expected by `requireBearerAuth`. Uses `@sap/xssec` v4 for offline JWKS-cached validation.

**When to use:** Always — this is the bridge between the MCP SDK auth infrastructure and SAP's XSUAA library.

**Example:**
```typescript
// Source: @sap/xssec README (gregorwolf/SAP-NPM-API-collection) + MCP SDK types
import { createSecurityContext, XsuaaService, errors } from '@sap/xssec';
import type { OAuthTokenVerifier } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';

const { ValidationError } = errors;

// Instantiate once at startup (credentials from @sap/xsenv)
const xsuaaService = new XsuaaService(xsuaaCredentials);

export const xsuaaVerifier: OAuthTokenVerifier = {
  verifyAccessToken: async (token: string): Promise<AuthInfo> => {
    // Fake a minimal Express request object with the Authorization header
    const fakeReq = {
      headers: { authorization: `Bearer ${token}` }
    };
    try {
      const secContext = await createSecurityContext(xsuaaService, { req: fakeReq });
      const payload = secContext.token.payload;
      const scopes: string[] = Array.isArray(payload.scope)
        ? payload.scope
        : (typeof payload.scope === 'string' ? payload.scope.split(' ') : []);
      return {
        token,
        clientId: payload.azp ?? payload.client_id ?? '',
        scopes,
        expiresAt: payload.exp,
        extra: { jwt: secContext.token.jwt, userInfo: payload },
      };
    } catch (e) {
      if (e instanceof ValidationError) {
        // requireBearerAuth maps InvalidTokenError → 401
        throw new Error('Token validation failed: ' + e.message);
      }
      throw e;
    }
  },
};
```

### Pattern 3: AsyncLocalStorage JWT Threading

**What:** Store the validated JWT in AsyncLocalStorage during the middleware chain so tool handlers can retrieve it without parameter threading.

**When to use:** In the Express middleware chain, after `requireBearerAuth` has set `req.auth`. Tool handlers call `getJwt()` to retrieve the raw JWT for forwarding to SAP Cloud SDK in Phase 3.

**Example:**
```typescript
// Source: Node.js docs (nodejs.org/api/async_context.html)
import { AsyncLocalStorage } from 'node:async_hooks';

interface JwtContext {
  jwt: string;        // Raw JWT string for SAP Cloud SDK forwarding
  clientId: string;
  scopes: string[];
  expiresAt?: number;
}

export const jwtStore = new AsyncLocalStorage<JwtContext>();

export function getJwt(): string {
  const ctx = jwtStore.getStore();
  if (!ctx?.jwt) throw new Error('No JWT in context — call from within authenticated request');
  return ctx.jwt;
}

// Middleware to populate AsyncLocalStorage from req.auth (set by requireBearerAuth)
export function jwtContextMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const auth = req.auth; // populated by requireBearerAuth
  if (!auth) { next(); return; }

  const ctx: JwtContext = {
    jwt: auth.token,
    clientId: auth.clientId,
    scopes: auth.scopes,
    expiresAt: auth.expiresAt,
  };
  jwtStore.run(ctx, next);
}

// Middleware order: requireBearerAuth → jwtContextMiddleware → mcpHandler
app.post('/mcp', authMiddleware, jwtContextMiddleware, mcpPostHandler);
```

### Pattern 4: Proactive Token Refresh via TokenManager

**What:** Per-session in-memory refresh scheduler. After a JWT is received, schedule a `setTimeout` to fire 5 minutes before `exp`. The timer calls XSUAA's token endpoint with `grant_type=refresh_token` and updates the stored token.

**When to use:** After each successful JWT validation that includes a refresh token. The refresh token is available if the client did the OAuth flow; for Joule (pre-provided JWT), there is no refresh token — refresh is not needed as Joule manages its own token.

**Example:**
```typescript
// Source: Training knowledge + XSUAA refresh token grant pattern
interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;        // seconds since epoch (from JWT exp claim)
  refreshTimer?: NodeJS.Timeout;
}

const REFRESH_MARGIN_SECONDS = 300; // 5 minutes

export class TokenManager {
  private store = new Map<string, StoredTokens>();

  store(sessionId: string, accessToken: string, refreshToken: string | undefined, expiresAt: number): void {
    this.cancelRefresh(sessionId);
    const delayMs = Math.max(0, (expiresAt - Date.now() / 1000 - REFRESH_MARGIN_SECONDS) * 1000);
    const timer = refreshToken
      ? setTimeout(() => this.refresh(sessionId), delayMs)
      : undefined;
    this.store.set(sessionId, { accessToken, refreshToken, expiresAt, refreshTimer: timer });
  }

  getToken(sessionId: string): string | undefined {
    return this.store.get(sessionId)?.accessToken;
  }

  private async refresh(sessionId: string): Promise<void> {
    const tokens = this.store.get(sessionId);
    if (!tokens?.refreshToken) return;
    // POST to XSUAA: grant_type=refresh_token&refresh_token=...&client_id=...&client_secret=...
    const response = await fetch(`${xsuaaUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: tokens.refreshToken,
        client_id: credentials.clientid,
        client_secret: credentials.clientsecret,
      }),
    });
    if (!response.ok) {
      // Refresh failed — clear session; user must re-authenticate
      this.cancelRefresh(sessionId);
      return;
    }
    const data = await response.json() as { access_token: string; expires_in: number; refresh_token?: string };
    const newExpiresAt = Math.floor(Date.now() / 1000) + data.expires_in;
    this.store(sessionId, data.access_token, data.refresh_token ?? tokens.refreshToken, newExpiresAt);
  }

  private cancelRefresh(sessionId: string): void {
    const existing = this.store.get(sessionId);
    if (existing?.refreshTimer) clearTimeout(existing.refreshTimer);
  }

  clear(sessionId: string): void {
    this.cancelRefresh(sessionId);
    this.store.delete(sessionId);
  }
}
```

### Pattern 5: Reading XSUAA Credentials via @sap/xsenv

**What:** `@sap/xsenv` reads the xsuaa service binding from `VCAP_SERVICES` (BTP) or `default-env.json` (local dev). Auto-detection is built in.

**Example:**
```typescript
// Source: @sap/xsenv docs + SAP BTP conventions
import xsenv from '@sap/xsenv';

// Auto-detects: if VCAP_SERVICES present → use cloud binding; else → use default-env.json
const xsuaaCredentials = xsenv.serviceCredentials({ label: 'xsuaa' });
// Returns: { clientid, clientsecret, url, uaadomain, xsappname, ... }
```

The `default-env.json` local dev file simulates `VCAP_SERVICES` and must be created from the example (already described in CLAUDE.md).

### Anti-Patterns to Avoid

- **Putting auth endpoints on `/mcp` route before SDK session is established:** The `requireBearerAuth` middleware must run before the MCP transport handler but after the CORS/body-parsing middleware.
- **Calling `createSecurityContext` with a real Express `Request` from the MCP layer:** The MCP SDK routes the request internally; the `req` object inside MCP tool handlers is not the original Express `req`. Use AsyncLocalStorage instead.
- **Storing the JWT in the session transport map:** The `transports` map in `index.ts` is keyed by MCP session ID, not user. One session = one user, but don't conflate session state with auth state.
- **Using `mcpAuthRouter` instead of `mcpAuthMetadataRouter`:** `mcpAuthRouter` makes this server the authorization server (issues tokens). `mcpAuthMetadataRouter` makes it a resource server pointing to XSUAA. The locked decision requires the RS-only pattern.
- **Hardcoding issuer URL:** The issuer in `oauthMetadata` must match the `iss` claim in the XSUAA JWT exactly, or `@sap/xssec` offline validation will fail.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| JWT signature verification | Manual RS256/JWKS fetch | `@sap/xssec` `createSecurityContext` | XSUAA uses key rotation; `xssec` handles JWKS cache, key refresh, audience check, xsappname scope format |
| RFC 9728 protected resource metadata endpoint | Custom `/.well-known/oauth-protected-resource` handler | `mcpAuthMetadataRouter` from MCP SDK | SDK-blessed implementation; handles both PRM and AS metadata forwarding correctly |
| `WWW-Authenticate` header on 401 | Custom error middleware | `requireBearerAuth` from MCP SDK | The SDK middleware builds the correct `Bearer realm=... resource_metadata=...` header |
| VCAP_SERVICES parsing | Manual `JSON.parse(process.env.VCAP_SERVICES)` | `@sap/xsenv` | Handles service lookup by label/tag, multi-instance, and `default-env.json` transparently |
| OAuth flow proxying | Custom `/authorize` + `/callback` routes | Native MCP OAuth 2.1 via `mcpAuthMetadataRouter` | Claude Desktop does the PKCE flow natively with XSUAA; no proxy needed |

**Key insight:** The MCP SDK 1.29.0 already ships `requireBearerAuth`, `mcpAuthMetadataRouter`, and `ProxyOAuthServerProvider`. The job is wiring these to XSUAA credentials — not building auth infrastructure.

---

## Common Pitfalls

### Pitfall 1: XSUAA Issuer URL Format

**What goes wrong:** The `oauthMetadata.issuer` must exactly match the `iss` claim in the JWT that XSUAA issues. If the URL has a trailing slash or differs by subdomain, `@sap/xssec` offline validation rejects all tokens.

**Why it happens:** XSUAA issuer URLs are subdomain-scoped (e.g., `https://mysubdomain.authentication.us10.hana.ondemand.com`). The credentials `url` field is the correct value.

**How to avoid:** Use `credentials.url` directly as `issuer`. Do not append `/oauth/token` or paths to the issuer URL.

**Warning signs:** `ValidationError: JWT issuer does not match` in logs.

---

### Pitfall 2: requireBearerAuth Rejects Tokens with No expiresAt

**What goes wrong:** The MCP SDK's `requireBearerAuth` middleware throws `InvalidTokenError('Token has no expiration time')` if `authInfo.expiresAt` is undefined or NaN.

**Why it happens:** The `verifyAccessToken` implementation must return a numeric `expiresAt` (seconds since epoch) matching `payload.exp`.

**How to avoid:** Always include `expiresAt: payload.exp` in the `AuthInfo` returned from `verifyAccessToken`. XSUAA JWTs always include `exp`.

**Warning signs:** All authenticated requests rejected with 401 even when token is valid.

---

### Pitfall 3: AsyncLocalStorage Context Lost After `await`

**What goes wrong:** The JWT context is available inside a synchronous middleware but disappears after an `await` call in the tool handler.

**Why it happens:** Old Node.js (pre-18) async_hooks had edge cases. Node.js 18+ `AsyncLocalStorage` correctly propagates through `await`, `setTimeout`, and Promise chains.

**How to avoid:** The project already requires Node.js >=18 (package.json `engines`). Verify `jwtStore.run(ctx, next)` wraps the entire async call chain, not just the synchronous portion.

**Warning signs:** `getJwt()` returns `undefined` inside tool handler despite correct middleware setup.

---

### Pitfall 4: @sap/xssec Needs a Request-Like Object

**What goes wrong:** `createSecurityContext(service, { req })` expects `req.headers.authorization` to contain `Bearer <token>`. Passing a bare token string directly throws.

**Why it happens:** The library was designed for Express middleware integration.

**How to avoid:** Construct a minimal fake request: `{ headers: { authorization: \`Bearer \${token}\` } }` when calling `createSecurityContext` from inside a custom verifier.

**Warning signs:** `TypeError: Cannot read property 'authorization' of undefined`

---

### Pitfall 5: Token Refresh Timer Memory Leak

**What goes wrong:** MCP sessions are created and destroyed frequently. If `clearTimeout` is not called when a session closes, refresh timers accumulate.

**Why it happens:** `setTimeout` callbacks keep references alive.

**How to avoid:** `TokenManager.clear(sessionId)` must be called in `transport.onclose` callback (already wired in `index.ts` Phase 1 scaffold).

**Warning signs:** Memory grows over time; `timers` count increases in Node.js memory snapshots.

---

### Pitfall 6: XSUAA Does Not Support Dynamic Client Registration (RFC 7591)

**What goes wrong:** Claude Desktop may attempt to register itself with XSUAA via DCR at `/register`. XSUAA does not support DCR for arbitrary clients.

**Why it happens:** The MCP OAuth 2.1 spec recommends DCR support. XSUAA is a closed authorization server.

**How to avoid:** Do not expose a `/register` endpoint. Claude Desktop falls back to using pre-configured client credentials when DCR is unavailable. The `xs-security.json` redirect URIs (`https://claude.ai/api/mcp/auth_callback`) cover Claude Desktop's callback. Claude must be configured with the correct `client_id` from the XSUAA service instance.

**Warning signs:** Claude Desktop fails to connect; "client not registered" error from XSUAA.

**Investigation needed:** Verify empirically whether Claude Desktop supports pre-configured client credentials when DCR is absent, or whether it requires a registration endpoint. See Open Questions.

---

### Pitfall 7: MCP SDK Requires HTTPS Issuer URL (Except localhost)

**What goes wrong:** `mcpAuthRouter` (and by extension `mcpAuthMetadataRouter` when validating the issuer) throws `Error: Issuer URL must be HTTPS` for non-localhost HTTP URLs.

**Why it happens:** The SDK checks the protocol: `if (issuer.protocol !== 'https:' && issuer.hostname !== 'localhost' && issuer.hostname !== '127.0.0.1' && !allowInsecureIssuerUrl)`.

**How to avoid:** XSUAA URLs are always HTTPS — this should not be an issue in practice. For local testing with a mock XSUAA, set `MCP_DANGEROUSLY_ALLOW_INSECURE_ISSUER_URL=true` env var.

---

## Code Examples

### Complete Express Auth Wiring (index.ts additions)

```typescript
// Source: MCP SDK router.d.ts, bearerAuth.d.ts + tutorial pattern
import { mcpAuthMetadataRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import type { OAuthMetadata } from '@modelcontextprotocol/sdk/shared/auth.js';
import xsenv from '@sap/xsenv';
import { jwtStore } from './auth/jwt-context.js';
import { xsuaaVerifier } from './auth/xsuaa-verifier.js';

const credentials = xsenv.serviceCredentials({ label: 'xsuaa' });
const mcpServerUrl = new URL(process.env.APP_URL ?? `http://localhost:${DEFAULT_PORT}`);

const oauthMetadata: OAuthMetadata = {
  issuer: credentials.url,
  authorization_endpoint: `${credentials.url}/oauth/authorize`,
  token_endpoint: `${credentials.url}/oauth/token`,
  response_types_supported: ['code'],
};

// Register /.well-known/oauth-protected-resource (RFC 9728)
app.use(mcpAuthMetadataRouter({
  oauthMetadata,
  resourceServerUrl: mcpServerUrl,
  scopesSupported: [`${credentials.xsappname}.BankStatementMonitor.Read`],
  resourceName: 'Bank Statement Monitor MCP Server',
}));

const resourceMetadataUrl = getOAuthProtectedResourceMetadataUrl(mcpServerUrl);
const authMiddleware = requireBearerAuth({
  verifier: xsuaaVerifier,
  requiredScopes: [],
  resourceMetadataUrl,
});

// JWT → AsyncLocalStorage middleware
function jwtContextMiddleware(req: express.Request, res: express.Response, next: express.NextFunction) {
  const auth = req.auth;
  if (!auth) { next(); return; }
  jwtStore.run({ jwt: auth.token, clientId: auth.clientId, scopes: auth.scopes, expiresAt: auth.expiresAt }, next);
}

// Protected MCP endpoints
app.post('/mcp', authMiddleware, jwtContextMiddleware, mcpPostHandler);
app.get('/mcp', authMiddleware, jwtContextMiddleware, mcpGetHandler);
app.delete('/mcp', authMiddleware, jwtContextMiddleware, mcpDeleteHandler);
app.head('/mcp', (_req, res) => res.status(200).end()); // HEAD stays public (Joule probe)
```

### AuthInfo with XSUAA Scope Format

```typescript
// XSUAA scopes are namespaced: "xsappname!t123.ScopeName"
// The full scope name in the JWT looks like: "meli-mcp-bsm-v2!t12345.BankStatementMonitor.Read"
// checkLocalScope('BankStatementMonitor.Read') checks for the short name without the namespace prefix
const hasScope = secContext.checkLocalScope('BankStatementMonitor.Read'); // boolean
```

### Local Dev: default-env.json Structure (XSUAA section)

```json
{
  "VCAP_SERVICES": {
    "xsuaa": [{
      "name": "meli-mcp-bsm-v2-xsuaa",
      "label": "xsuaa",
      "credentials": {
        "clientid": "sb-meli-mcp-bsm-v2!t12345",
        "clientsecret": "...",
        "url": "https://<subdomain>.authentication.<region>.hana.ondemand.com",
        "uaadomain": "authentication.<region>.hana.ondemand.com",
        "xsappname": "meli-mcp-bsm-v2!t12345",
        "tenantid": "...",
        "tenantmode": "dedicated"
      }
    }]
  }
}
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `mcp-remote` npm package for Claude Desktop OAuth | Native MCP OAuth 2.1 (RFC 9728 PRM + RFC 8414 AS metadata) | MCP SDK ~1.6+ (early 2025) | No external package needed; Claude Desktop handles PKCE natively |
| Custom `/oauth/authorize` + `/oauth/callback` proxy routes | `mcpAuthMetadataRouter` (RS-only) pointing to upstream AS | MCP SDK 1.x | Simpler server; auth server is XSUAA directly |
| `@sap/xssec` v3 callback API | `@sap/xssec` v4 Promise-based API | xssec 4.0 (2023) | Async/await throughout; cleaner error handling |
| Passing JWT as function parameter | `AsyncLocalStorage` context threading | Node.js 16+ (stable) | Zero-friction JWT access anywhere in the call stack |
| MCP spec (2025-03-26): AS=RS conflated | MCP spec (2025-11-25): RS-only mandatory | Nov 2025 | Servers MUST delegate to external AS; `mcpAuthMetadataRouter` is the RS-only helper |

**Note on spec versions:** The MCP SDK 1.29.0 already implements the RS-only pattern via `mcpAuthMetadataRouter`. The locked decision aligns with both the current and future spec direction.

**Deprecated/outdated:**
- `mcp-remote` package: Replaced by native MCP OAuth 2.1 support in Claude Desktop; the CONTEXT.md explicitly deprecates it.
- `@sap/xssec` v3 `createSecurityContext(token, credentials, callback)` callback API: Use v4 `createSecurityContext(service, { req })` Promise API.
- Custom OAuth proxy endpoints: The RS-only pattern via `mcpAuthMetadataRouter` supersedes custom proxy routes.

---

## Open Questions

1. **Does Claude Desktop support pre-configured client credentials when XSUAA lacks DCR?**
   - What we know: XSUAA does not support Dynamic Client Registration (RFC 7591). Claude Desktop attempts DCR when a `registration_endpoint` is in the AS metadata. The xs-security.json includes `https://claude.ai/api/mcp/auth_callback` as a redirect URI — this suggests Claude has a fixed client identity.
   - What's unclear: Whether Claude Desktop falls back gracefully to a pre-registered client (using a hard-coded `client_id` known to Anthropic for XSUAA integrations), or whether it requires DCR and fails without it.
   - Recommendation: Omit `registration_endpoint` from the `oauthMetadata` object. Test empirically by connecting Claude Desktop to the server after Phase 2 is implemented. If DCR is required, use `ProxyOAuthServerProvider` to forward registration to a compatible endpoint, or expose a custom `/register` that creates XSUAA service keys programmatically via the UAA REST API.

2. **Does XSUAA expose RFC 8414 AS metadata at `/.well-known/oauth-authorization-server`?**
   - What we know: XSUAA is OpenID Connect compliant and exposes `{url}/.well-known/openid-configuration`. RFC 8414 defines `/.well-known/oauth-authorization-server`. These are often the same metadata but at different paths.
   - What's unclear: Which path Claude Desktop uses for AS metadata discovery. The MCP spec requires clients to follow RFC 8414 (not OIDC discovery).
   - Recommendation: In `oauthMetadata` passed to `mcpAuthMetadataRouter`, include `authorization_endpoint` and `token_endpoint` explicitly from XSUAA credentials (not relying on AS metadata auto-discovery by the SDK). This makes the PRM document self-contained. The client only needs to call XSUAA's token/authorize endpoints, which are known from the credentials.

3. **How does the TokenManager interact with per-session vs per-user tokens?**
   - What we know: MCP sessions are one-to-one with users in this architecture (one McpServer per session). The refresh token is only available when the OAuth flow was done by Claude Desktop. Joule sends a fresh JWT on each request.
   - What's unclear: Whether refresh tokens should be stored per MCP session ID or per user identity (sub claim).
   - Recommendation: Store per session ID (simpler; avoids user identity tracking). When session closes, `TokenManager.clear(sessionId)` cancels the timer. A new session requires re-authentication.

---

## Sources

### Primary (HIGH confidence)

- MCP SDK `node_modules/@modelcontextprotocol/sdk` v1.29.0 — directly inspected: `server/auth/router.d.ts`, `server/auth/middleware/bearerAuth.d.ts`, `server/auth/middleware/bearerAuth.js`, `server/auth/providers/proxyProvider.d.ts`, `server/auth/providers/proxyProvider.js`, `server/auth/types.d.ts`, `server/auth/clients.d.ts`
- MCP Authorization Tutorial — `https://modelcontextprotocol.io/docs/tutorials/security/authorization` — TypeScript implementation example with Keycloak (analogous to XSUAA); complete working code
- MCP Authorization Specification — `https://modelcontextprotocol.io/specification/2025-03-26/basic/authorization` — RFC 9728, RFC 8414, RFC 7591, PKCE requirements
- `@sap/xssec` README via `https://github.com/gregorwolf/SAP-NPM-API-collection/blob/main/apis/xssec/README.md` — v4 API: `XsuaaService`, `createSecurityContext`, `SECURITY_CONTEXT`, `ValidationError`, scope checking, credentials format
- Node.js `async_context` docs — `https://nodejs.org/api/async_context.html` — `AsyncLocalStorage` API

### Secondary (MEDIUM confidence)

- npm registry: `npm show @sap/xssec version` returned `4.13.0` as current version
- `@sap/xssec` CHANGELOG summary from `gregorwolf/SAP-NPM-API-collection` — v3→v4 breaking changes confirmed (Promise-based, removed callback API)
- XSUAA URL format (`{subdomain}.authentication.{region}.hana.ondemand.com`) from SAP Cloud SDK docs (`sap.github.io/cloud-sdk`)

### Tertiary (LOW confidence, needs empirical validation)

- XSUAA DCR support (or lack thereof) — inferred from SAP's closed authorization server model; not confirmed from official XSUAA docs
- Claude Desktop behavior when DCR is unavailable — inferred from MCP spec fallback language; not confirmed from Anthropic docs
- XSUAA RFC 8414 endpoint path (`/.well-known/oauth-authorization-server` vs `/.well-known/openid-configuration`) — not confirmed empirically

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — SDK files inspected directly; `@sap/xssec` README read from authoritative collection; npm version confirmed
- Architecture: HIGH — `mcpAuthMetadataRouter` / `requireBearerAuth` / `OAuthTokenVerifier` interfaces inspected from installed SDK; working TypeScript example from official MCP tutorial
- Pitfalls: HIGH for items derived from SDK source; MEDIUM for XSUAA-specific behavior (DCR, RFC 8414 path)

**Research date:** 2026-04-10
**Valid until:** 2026-05-10 (30 days) — MCP SDK auth API is stable; `@sap/xssec` v4 is stable; spec direction confirmed
