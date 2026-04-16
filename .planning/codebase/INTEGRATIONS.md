# External Integrations

**Analysis Date:** 2026-04-10

## APIs & External Services

**SAP OData Services:**
- OData V4 and V2 services (e.g., `UI_BANKSTATEMENT_MONITOR`)
  - Used for: Querying and modifying SAP ERP data (read, create, update, delete)
  - SDK/Client: `@sap-cloud-sdk/odata-v4`, `@sap-cloud-sdk/odata-v2`
  - Endpoints: Service-specific URLs returned by OData catalog (`/sap/opu/odata4/...`)
  - Auth: Dual destination model:
    - Discovery: Technical user (BasicAuth) via `SAP_DISCOVERY_DESTINATION_NAME`
    - Execution: User JWT via `SAP_EXECUTION_DESTINATION_NAME`
  - Implementation: `src/services/sap-client.ts`, `src/services/sap-discovery.ts`

**SAP OData Metadata Catalog:**
- Discovery endpoints for OData V4 and V2 catalogs
  - Used for: Discovering available OData services at runtime
  - Endpoints:
    - `/sap/opu/odata4/iwfnd/config/default/iwfnd/catalog/0002/ServiceGroups?$expand=DefaultSystem($expand=Services)` (V4)
    - `/sap/opu/odata/sap/$metadata` (V2)
  - Auth: Technical user via discovery destination
  - Implementation: `src/services/sap-discovery.ts` (lines 11-14, 34-37)

## Data Storage

**Databases:**
- None directly used by MCP server - read-only OData client
- All persistent data is stored in SAP ERP systems accessed via OData
- Sessions stored in-memory in `src/index.ts` (Map-based, line 54-61)
- Connection: BTP destination service routing through Connectivity Service

**File Storage:**
- Local filesystem only
  - Static assets: `src/public/` copied to `dist/public/` during build
  - No persistent file storage; all data flows through SAP OData

**Caching:**
- None detected
- Discovery services are called on-demand; metadata may be cached per session within `DiscoveredServices[]` array

## Authentication & Identity

**Auth Provider:**
- SAP XSUAA (eXtended Service User Authentication Authorization)
  - Service binding: VCAP_SERVICES.xsuaa from BTP
  - Credentials: `clientid`, `clientsecret`, `url`, `xsappname` from `default-env.json.example`

**Authentication Flow:**
1. User navigates to `GET /oauth/authorize`
2. Redirects to XSUAA: `{url}/oauth/authorize?response_type=code&client_id={id}&redirect_uri=...`
3. User logs in at XSUAA and authorizes scope `{xsappname}.BankStatementMonitor.Read`
4. XSUAA redirects to `POST /oauth/callback` with authorization code
5. Server exchanges code for access + refresh tokens via `{url}/oauth/token`
6. Access token (JWT) returned to client; refresh token stored server-side
7. Subsequent requests include `Authorization: Bearer {jwt}`
8. Server validates JWT via `xssec.createSecurityContext()` and proactively refreshes before expiry

**Implementation:** `src/services/auth-service.ts`, `src/services/token-manager.ts`

**Scopes:**
- `{xsappname}.BankStatementMonitor.Read` - Read access to Bank Statement Monitor OData services
- Defined in `xs-security.json` (line 6-9)
- Role template: `BankStatementMonitor` assigned to role collection `Z_MCP_BANKSTMT`

**Token Validity:**
- Access token: 3600 seconds (1 hour) - defined in `xs-security.json` (line 38)
- Refresh token: 86400 seconds (24 hours) - defined in `xs-security.json` (line 39)
- Token auto-refresh: `TokenManager` proactively refreshes tokens 5 minutes before expiry

**Redirect URIs Allowed** (xs-security.json lines 30-37):
- `https://mercado-libre-s-r-l--meli-dev-ca-meli-mcp-bankstatement.cfapps.us10-001.hana.ondemand.com/oauth/callback` - Example prod BTP URL
- `https://*.cfapps.*.hana.ondemand.com/**` - All BTP Cloud Foundry apps
- `https://claude.ai/api/mcp/auth_callback` - Claude.ai MCP integration
- `http://localhost:3000/oauth/callback` - Local development
- `http://localhost:6274/**` - Local testing (e.g., MCP Inspector port)
- `http://localhost:7554/**` - Local alternate port

## Monitoring & Observability

**Error Tracking:**
- None detected (no Sentry, DataDog, or similar)
- Errors logged to console via Winston

**Logs:**
- Framework: Winston 3.8.0
- Output: JSON-formatted to console
- Metadata: Includes timestamp, component name, service name, stack traces
- Levels: `error`, `warn`, `info`, `debug` (configurable via `LOG_LEVEL` env var)
- SAP Integration: Application logging service (BTP managed service) attached in `mta.yaml`
- Implementation: `src/utils/logger.ts`

**Structured Logging:**
Winston format combines:
- `timestamp()` - ISO timestamp for every log entry
- `errors({ stack: true })` - Captures error stack traces
- `json()` - Outputs as JSON for parsing by log aggregators
- `defaultMeta` - Adds `component` and `service` fields to all logs

## CI/CD & Deployment

**Hosting:**
- Primary: SAP Business Technology Platform (BTP) Cloud Foundry
  - Memory: 256M
  - Disk quota: 1G
  - Buildpack: `nodejs_buildpack`
  - Health check: HTTP GET `/health` with 200 OK response
  - Command: `npm run start`

**Deployment:**
- Method: MTA (Multi-Target Application)
- Configuration: `mta.yaml` (version 3.3.0)
- Build: Custom npm builder (`npm i && npm run build`)
- Package: `npm run build:btp` generates `.mtar` archive
- Deploy: `npm run deploy:btp` pushes to Cloud Foundry via `cf` CLI

**Services Bound at Deploy:**
- Destination Service (lite) - For retrieving SAP system credentials
- Connectivity Service (lite) - For routing to on-premise SAP systems
- XSUAA Service (application) - For OAuth and JWT validation
- Application Logging Service (lite) - For centralized log aggregation

**CI Pipeline:**
- None detected (no GitHub Actions, Jenkins, etc.)
- Manual deployment via `cf` CLI or IDE tooling

## Environment Configuration

**Required env vars for startup:**

Discovery:
- `SAP_DISCOVERY_DESTINATION_NAME` - Technical user destination for metadata
- `SAP_EXECUTION_DESTINATION_NAME` - User JWT destination for data ops

OData Filtering:
- `ODATA_SERVICE_PATTERNS` - Whitelist (e.g., `UI_BANKSTATEMENT_MONITOR`)
- `ODATA_ALLOW_ALL` - Boolean to include all services
- `ODATA_EXCLUSION_PATTERNS` - Exclude patterns
- `ODATA_MAX_SERVICES` - Upper limit on services
- `ODATA_DISCOVERY_MODE` - `whitelist`, `all`, or `regex`

Server:
- `NODE_ENV` - `development` or `production` (controls CORS strictness)
- `PORT` - HTTP port (default 3000)
- `LOG_LEVEL` - Logging verbosity
- `CORS_ALLOWED_ORIGINS` - Comma-separated allowed origins

Rate Limiting & Timeouts:
- `RATE_LIMIT_WINDOW_MS` - Window for rate limit (ms)
- `RATE_LIMIT_MAX_REQUESTS` - Max requests per window
- `REQUEST_TIMEOUT` - HTTP request timeout (ms)
- `REQUEST_RETRIES` - Retry count for failed SAP calls

**Secrets location:**
- BTP VCAP_SERVICES: Injected by Cloud Foundry at runtime
- Local development: `default-env.json` (simulates VCAP_SERVICES)
- OAuth credentials: XSUAA service binding
- Destination credentials: Destination service binding
- Never committed: `.env` file (exists but .gitignore'd)

## Webhooks & Callbacks

**Incoming Webhooks:**
- None detected - MCP server is passive (only responds to tool calls)

**Outgoing Webhooks:**
- OAuth callback: `POST /oauth/callback` - Receives authorization code from XSUAA
- No outbound webhooks to external systems

**OAuth Endpoints Exposed:**
- `GET /oauth/authorize` - Initiates OAuth flow
- `POST /oauth/callback` - Handles OAuth redirect
- `POST /oauth/refresh` - Token refresh endpoint
- `GET /oauth/userinfo` - Returns authenticated user info
- `GET /.well-known/oauth-authorization-server` - OAuth discovery metadata
- Implementation: `src/index.ts` (routes registered in main Express app)

**MCP Protocol Endpoints:**
- `GET /mcp` - Session initialization (streamable HTTP transport)
- `POST /mcp` - Tool calls and responses
- `DELETE /mcp` - Session cleanup
- `HEAD /mcp` - Health check
- Transport: `StreamableHTTPServerTransport` with `enableJsonResponse: true` (Joule compatibility)

---

*Integration audit: 2026-04-10*
