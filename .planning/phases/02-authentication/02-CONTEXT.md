# Phase 2: Authentication - Context

**Gathered:** 2026-04-10
**Status:** Ready for planning

<domain>
## Phase Boundary

XSUAA JWT validation middleware, identity propagation via AsyncLocalStorage, OAuth token acquisition flow, and proactive token refresh. Users with a valid XSUAA Bearer token can call MCP tools with their identity propagated through to the OData client layer. This phase does NOT implement the OData client or domain tools — it prepares the auth layer they will use.

</domain>

<decisions>
## Implementation Decisions

### Token acquisition flow
- Two primary consumers: **SAP Joule** (BTP destination sends JWT automatically) and **Claude Desktop** (needs OAuth flow to acquire token)
- Implement **native MCP OAuth 2.1** per the MCP spec: server publishes `/.well-known/oauth-protected-resource` (RFC 9728) metadata pointing to XSUAA as the authorization server
- Claude Desktop auto-discovers the metadata and handles the browser redirect + PKCE flow natively — no `mcp-remote` package needed, no clipboard copy-paste
- No custom `/oauth/authorize` or `/oauth/callback` endpoints needed — the MCP SDK + XSUAA handle the flow via the standard spec
- **Dual auth path**: If request has a valid Bearer JWT, accept it (Joule path). If no token, return 401 with RFC 9728 metadata so Claude Desktop can start the OAuth flow. Same JWT validation logic for both paths.

### Local dev auth mode
- Always use **real XSUAA** for local development via `default-env.json` credentials — no auth bypass mode
- **Auto-detect BTP vs local** based on `VCAP_SERVICES` presence: if VCAP_SERVICES exists, use BTP destination service + cloud SDK; if not, use default-env.json XSUAA credentials
- The `/.well-known/oauth-protected-resource` metadata always points to the real XSUAA authorization server URL, even locally — Claude Desktop can do the full OAuth flow against real XSUAA during local dev
- For MCP Inspector testing: manually obtain a service key token from BTP cockpit or Postman and paste into MCP Inspector's Authorization header (existing workflow with XSUAA instance)
- `xs-security.json` already includes `http://localhost:3000/oauth/callback` and MCP Inspector port redirect URIs

### Auth failure responses
- Return **actionable, categorized error messages** that help the LLM guide the user:
  - `token expired` — "Session expired. Please re-authenticate."
  - `invalid token` — "Authentication failed: invalid token."
  - `missing token` — "No authentication token provided."
  - `insufficient scope` — "Access denied: missing BankStatementMonitor.Read scope."
- **Proactive token refresh**: TokenManager checks JWT expiry before each tool call. If <5 minutes remaining, automatically refresh using the refresh token. User never sees an expiry error during normal operation.
- If proactive refresh fails (refresh token also expired): return error with re-auth guidance — "Session expired. Please re-authenticate at [auth URL] to continue."

### Claude's Discretion
- AsyncLocalStorage implementation details for JWT threading
- Exact TokenManager refresh timing and retry logic
- XSUAA library choice (`@sap/xssec` vs alternatives)
- HTTP middleware ordering and error response format structure
- Whether to use Dynamic Client Registration (RFC 7591) for Claude Desktop or pre-configure client credentials

</decisions>

<specifics>
## Specific Ideas

- The original `meli-mcp-bankstatement` used `mcp-remote` for Claude Desktop OAuth, but that package is experimental — the native MCP OAuth 2.1 spec replaces it
- XSUAA token validity is 1 hour, refresh token validity is 24 hours (from xs-security.json)
- The MCP spec requires PKCE (S256 method) and Resource Indicators (RFC 8707) — XSUAA may need configuration to support these
- Research should verify that XSUAA can serve as a standards-compliant OAuth 2.1 authorization server discoverable via RFC 9728 metadata

</specifics>

<deferred>
## Deferred Ideas

- DNS rebinding protection in production (currently disabled for local dev) — Phase 4 or security hardening phase
- Rate limiting per user session — v2 requirements (AUTH-08)
- CORS restriction to specific MCP client domains — v2 requirements (AUTH-07)

</deferred>

---

*Phase: 02-authentication*
*Context gathered: 2026-04-10*
