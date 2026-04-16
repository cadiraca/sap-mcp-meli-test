# Technology Stack

**Analysis Date:** 2026-04-10

## Languages

**Primary:**
- TypeScript 5.0.0 - All source code (strict mode enabled)
- JavaScript ES2022 - Compilation target

**Secondary:**
- JSON - Configuration files (`mta.yaml`, `xs-security.json`, `tsconfig.json`)
- YAML - SAP MTA deployment configuration

## Runtime

**Environment:**
- Node.js 18.x (minimum 18.0.0) - Runtime for HTTP server and MCP operations
- npm 8.x+ - Package manager

**Package Manager:**
- npm - Primary dependency manager
- Lockfile: `package-lock.json` (implied via `npm` usage)

## Frameworks

**Core:**
- Express 4.18.0 - HTTP server framework for OAuth endpoints and MCP HTTP transport (`src/index.ts`)
- @modelcontextprotocol/sdk 1.17.1 - MCP protocol server implementation (`src/mcp-server.ts`)
- @sap-cloud-sdk/connectivity 4.x - SAP BTP connectivity service integration (`src/services/destination-service.ts`)
- @sap-cloud-sdk/http-client 4.x - HTTP client for OData requests (`src/services/sap-client.ts`)

**OData Support:**
- @sap-cloud-sdk/odata-v2 4.x - OData V2 metadata parsing and query building
- @sap-cloud-sdk/odata-v4 4.x - OData V4 metadata parsing and query building (`src/services/sap-discovery.ts`)

**Authentication & Security:**
- @sap/xssec 3.6.1 - XSUAA JWT validation and security context (`src/services/auth-service.ts`)
- @sap/xsenv 4.0.0 - Environment variable loading for SAP BTP bindings (`src/services/destination-service.ts`)
- cors 2.8.5 - CORS middleware for cross-origin requests (`src/index.ts`)
- helmet 7.0.0 - HTTP security headers middleware (`src/index.ts`)

**Resilience:**
- @sap-cloud-sdk/resilience 4.x - Circuit breaking and retry logic for SAP calls
- express-rate-limit 8.3.1 - Rate limiting middleware for DOS protection (`src/index.ts`, configured via env vars)

**Logging:**
- winston 3.8.0 - Structured logging framework (`src/utils/logger.ts`)

**Data Parsing & Validation:**
- zod 3.22.0 - Schema validation for MCP tool inputs
- @xmldom/xmldom 0.9.8 - XML parsing for OData V2 metadata
- jsdom 26.1.0 - DOM parsing for HTML/XML responses

**HTTP Client:**
- axios 1.12.0 - HTTP client (implicit via SAP SDK, also used in `src/services/auth-service.ts` for token exchange)

**Development & Build:**
- TypeScript 5.0.0 - Type checking and transpilation (`npm run build`)
- prettier 3.6.2 - Code formatting (100-char line width, 2-space indent)
- ESLint 9.34.0 - Linting (`eslint.config.ts`)
- typescript-eslint 8.41.0 - TypeScript ESLint rules
- @types/* packages - Type definitions for Node.js, Express, and SAP packages

## Key Dependencies

**Critical:**
- @modelcontextprotocol/sdk 1.17.1 - Core MCP protocol implementation; without it the server cannot function as an MCP server
- @sap-cloud-sdk/connectivity 4.x - Required for accessing SAP BTP destination service and pulling runtime destination configurations
- @sap/xssec 3.6.1 - Essential for validating JWT tokens from SAP XSUAA; authentication fails without it
- @sap/xsenv 4.0.0 - Loads VCAP_SERVICES for BTP service bindings (destination, connectivity, xsuaa, application-logs)

**Infrastructure:**
- axios 1.12.0 - Underlying HTTP transport (used internally by SAP SDK)
- express 4.18.0 - Core HTTP server for OAuth flow and MCP HTTP transport
- winston 3.8.0 - Structured logging; required for observability in production
- zod 3.22.0 - MCP tool input validation (required by MCP SDK v1.26+)

## Configuration

**Environment:**
Environment variables loaded from `.env` file (copy from `.env.example`) and `VCAP_SERVICES` (injected by SAP BTP):

- `SAP_DISCOVERY_DESTINATION_NAME` - Technical user destination for OData metadata discovery
- `SAP_EXECUTION_DESTINATION_NAME` - JWT-authenticated destination for user data operations
- `MCP_TOOL_REGISTRY_TYPE` - `hierarchical` (default, 3 tools) or `flat` (one tool per entity set)
- `LOG_LEVEL` - Logging verbosity: `error`, `warn`, `info`, `debug`
- `ODATA_SERVICE_PATTERNS` - Comma-separated glob patterns or JSON array (e.g., `UI_BANKSTATEMENT_MONITOR`)
- `ODATA_ALLOW_ALL` - Boolean; if `true`, all OData services are exposed
- `ODATA_EXCLUSION_PATTERNS` - Services to exclude (e.g., `*_TEST*,*_TEMP*`)
- `ODATA_MAX_SERVICES` - Maximum number of services to discover (default: 50)
- `ODATA_DISCOVERY_MODE` - `whitelist` (filter-based), `all` (no filtering), or `regex`
- `ODATA_STATIC_SERVICES` - Optional JSON array of hardcoded service definitions (bypass catalog)
- `NODE_ENV` - `development` or `production` (controls CORS and security strictness)
- `CORS_ALLOWED_ORIGINS` - Comma-separated list of allowed origins (empty in dev = permissive)
- `RATE_LIMIT_WINDOW_MS` - Rate limit window in milliseconds (default: 60000)
- `RATE_LIMIT_MAX_REQUESTS` - Max requests per window per IP (default: 100)
- `REQUEST_TIMEOUT` - HTTP request timeout in milliseconds (default: 30000)
- `REQUEST_RETRIES` - Number of retries for failed requests (default: 3)
- `PORT` - HTTP server port (default: 3000)

**Build:**
- `tsconfig.json` - TypeScript compiler configuration (target ES2022, module Node16, strict mode)
- `eslint.config.ts` - ESLint rules using @eslint/js and typescript-eslint
- `.prettierrc` - Prettier formatting rules (100 char width)
- `package.json` - Dependency declarations and npm scripts

## Platform Requirements

**Development:**
- Node.js 18.0.0 or higher
- npm 8.0.0 or higher
- A SAP BTP subaccount or local `.env` + `default-env.json` for testing
- Access to SAP OData services (UI_BANKSTATEMENT_MONITOR or similar)

**Production (SAP BTP Cloud Foundry):**
- Deployment via SAP MTA (Multi-Target Application) using `mta.yaml`
- Required BTP services:
  - `destination` (lite or higher) - Destination Service for retrieving SAP system details
  - `connectivity` (lite or higher) - Connectivity Service for on-premise access
  - `xsuaa` (application plan) - Authorization and Authentication service for OAuth/JWT
  - `application-logs` (lite) - Application logging service
- Buildpack: `nodejs_buildpack`
- Memory: 256M minimum
- Health check: HTTP GET `/health` (200 OK response)
- Node environment variable set to `production`

---

*Stack analysis: 2026-04-10*
