# Architecture

**Analysis Date:** 2026-04-10

## Pattern Overview

**Overall:** Layered MCP-to-SAP Bridge with Token-Optimized 3-Level Discovery

The BankStatementMonitorMCP server bridges SAP Business Technology Platform (BTP) OData services to the Model Context Protocol (MCP), enabling AI assistants to query and manipulate SAP data through natural language. It uses a **3-level progressive discovery architecture** to optimize token usage by reducing hundreds of individual CRUD tools to just 3 intelligent tools.

**Key Characteristics:**
- **3-Level Progressive Discovery:** Rather than exposing hundreds of CRUD tools upfront, the system uses lightweight discovery tools that progressively reveal more detail (service listing → full metadata → execution)
- **Dual Destination Pattern:** Separates read-only metadata discovery (technical user) from authenticated user operations (JWT-based), enabling proper audit trails and authorization
- **Token-Forwarding Authentication:** User JWT tokens are transparently forwarded from client requests through to SAP, preserving user identity and audit context
- **HTTP-Only Transport:** Uses JSON-based HTTP transport (not SSE) for MCP compatibility with SAP Joule and other HTTP-only clients
- **Session-Based State:** Each MCP client gets a unique session with its own server instance, user token, and transport channel

## Layers

**HTTP/Express Layer (Request → Response):**
- Purpose: Accept HTTP requests, manage sessions, handle OAuth, enforce rate limiting and CORS
- Location: `src/index.ts`
- Contains: Express middleware chain, OAuth endpoints, MCP HTTP routing, session lifecycle
- Depends on: AuthService, DestinationService, MCPServer
- Used by: MCP clients (Claude, SAP Joule, MCP Inspector), browsers (OAuth flow)

**Authentication & Authorization Layer:**
- Purpose: Handle OAuth 2.0 Authorization Code Flow, JWT token lifecycle, user identity verification
- Location: `src/services/auth-service.ts`, `src/services/token-manager.ts`
- Contains: XSUAA integration, token exchange, proactive refresh scheduling, JWT validation middleware
- Depends on: @sap/xssec, @sap/xsenv, external XSUAA server
- Used by: HTTP layer (authenticateJWT middleware), MCPServer

**MCP Protocol Layer:**
- Purpose: Implement MCP protocol, manage tool registration, handle tool invocations
- Location: `src/mcp-server.ts`, `src/tools/hierarchical-tool-registry.ts`
- Contains: McpServer instantiation, tool registry implementations (hierarchical or flat), Zod schema definitions
- Depends on: @modelcontextprotocol/sdk, SAPClient, SAPDiscoveryService
- Used by: HTTP layer (session → MCP transport)

**SAP Integration Layer:**
- Purpose: Discover SAP services, retrieve metadata, execute authenticated OData operations
- Location: `src/services/sap-client.ts`, `src/services/sap-discovery.ts`, `src/services/destination-service.ts`
- Contains: OData V2/V4 catalog parsing, HTTP client wrapping SAP Cloud SDK, destination resolution, metadata enrichment
- Depends on: @sap-cloud-sdk/connectivity, @sap-cloud-sdk/http-client, @sap-cloud-sdk/odata-v2/v4
- Used by: Tool registry (to discover services, get metadata, execute operations)

**Configuration & Utility Layer:**
- Purpose: Centralize configuration, logging, error handling
- Location: `src/utils/config.ts`, `src/utils/logger.ts`, `src/utils/error-handler.ts`
- Contains: Environment parsing, service pattern matching (glob/regex), Winston logger setup, error categorization
- Depends on: dotenv, winston, xsenv
- Used by: All other layers

**Type Definition Layer:**
- Purpose: Provide shared TypeScript types for SAP domain entities and MCP protocol
- Location: `src/types/sap-types.ts`, `src/types/mcp-types.ts`
- Contains: ODataService, EntityType, Property, ServiceMetadata, AuthRequest interfaces
- Used by: All other layers

## Data Flow

**OAuth Login Flow:**
1. Client navigates to `/oauth/authorize` (ExpressJS)
2. AuthService generates XSUAA authorization URL and redirects browser
3. User logs in at XSUAA, gets redirected back to `/oauth/callback` with code
4. AuthService exchanges code for access token + optional refresh token
5. TokenManager stores token and schedules proactive refresh (5 min before expiry)
6. Server returns token to client via response body or session header

**MCP Initialization & Discovery Flow:**
1. Client sends POST `/mcp` with initialize request (optional JWT in header or body)
2. Express layer extracts JWT, calls `authenticateJWT()` middleware
3. If JWT present, AuthService validates and extracts user claims; MCPServer receives token via `setUserToken()`
4. New HTTP session created with unique sessionId, MCPServer instance, StreamableHTTPServerTransport
5. Client immediately calls `discover-sap-data` (Level 1) with optional search term
6. HierarchicalSAPToolRegistry queries SAP V4 and V2 catalogs via SAPClient
7. SAPDiscoveryService filters results against `ODATA_SERVICE_PATTERNS` config, returns minimal entity list
8. Client selects entity and calls `get-entity-metadata` (Level 2) with serviceId + entityName
9. HierarchicalSAPToolRegistry fetches full schema from SAP $metadata, returns all properties, types, keys
10. Client calls `execute-sap-operation` (Level 3) with operation type, filters, and data
11. SAPClient executes OData request under user's JWT context, returns results or error

**Data Execution Flow (Read/Create/Update/Delete):**
1. Tool handler validates input against Zod schema
2. SAPClient.executeRequest() is called with method, URL, data, headers
3. SAPClient selects appropriate destination:
   - `isDiscovery=true` → technical user (for metadata calls)
   - `isDiscovery=false` → execution destination with current user's JWT token
4. SAP Cloud SDK's `executeHttpRequest()` is invoked with destination context
5. Request hits SAP OData service with user's JWT in Authorization header
6. SAP evaluates user permissions, executes operation, returns data
7. Tool handler parses response, validates against metadata, returns to client

**State Management:**
- **Session State:** Express layer maintains `sessions: Map<sessionId, Session>` with server, transport, userToken
- **Token State:** TokenManager maintains `store: Map<userId, StoredTokens>` with accessToken, refreshToken, expiresAt, refreshTimer
- **Service Cache:** SAPDiscoveryService caches discovered services + metadata in MCPServer.discoveredServices array (populated once at startup)
- **Tool Registry State:** HierarchicalSAPToolRegistry holds reference to discovered services and current user token (set per session)

## Key Abstractions

**ODataService (src/types/sap-types.ts):**
- Purpose: Represents a single SAP OData service (e.g., UI_BANKSTATEMENT_MONITOR, C_CUSTOMER)
- Attributes: id, version, title, description, odataVersion, url, metadataUrl, entitySets, metadata
- Pattern: Value object; created during discovery and enriched with metadata; immutable after creation

**EntityType (src/types/sap-types.ts):**
- Purpose: Represents a single entity definition within an OData service (e.g., BankStatement, Customer)
- Attributes: name, entitySet, namespace, properties, navigationProperties, keys, creatable, updatable, deletable, addressable
- Pattern: Value object; extracted from SAP $metadata and cached; used to validate operations and generate schemas

**HierarchicalSAPToolRegistry (src/tools/hierarchical-tool-registry.ts):**
- Purpose: Implement the 3-level discovery pattern; register and route 3 MCP tools
- Pattern: Registry pattern; stateless except for discovered services reference and current user token
- Responsibilities:
  - `registerDiscoveryTools()` → Register the 3 tools with McpServer
  - `discoverServicesAndEntitiesMinimal()` → Level 1: lightweight search (returns serviceId, serviceName, entityName only)
  - `getEntityMetadataFull()` → Level 2: full schema for entity (all properties, types, keys, capabilities)
  - `executeSAPOperation()` → Level 3: execute CRUD with authenticated context (uses user JWT)

**SAPClient (src/services/sap-client.ts):**
- Purpose: Wrap SAP Cloud SDK HTTP client and destination service; route requests to correct destination
- Pattern: Facade; abstracts destination complexity and JWT forwarding
- Key methods:
  - `getDiscoveryDestination()` → Caches technical user destination
  - `getExecutionDestination()` → Fetches execution destination with optional JWT
  - `setUserToken()` → Set JWT for subsequent execution calls
  - `executeRequest()` → Route to discovery or execution destination based on flag

**SAPDiscoveryService (src/services/sap-discovery.ts):**
- Purpose: Discover all available OData services from SAP catalogs; parse and filter; enrich with metadata
- Pattern: Service; handles OData V2 and V4 catalogs, deduplication, filtering, metadata parsing
- Key methods:
  - `discoverAllServices()` → Discover, filter, limit, and enrich services
  - `discoverV4Services()` → Query `/sap/opu/odata4/iwfnd/config/default/...` catalog
  - `discoverV2Services()` → Query `/sap/opu/odata/sap/$metadata` catalog
  - `getServiceMetadata()` → Fetch $metadata for a service, parse XML, extract entity types

**AuthService (src/services/auth-service.ts):**
- Purpose: Manage XSUAA OAuth integration; generate auth URLs; exchange codes for tokens
- Pattern: Service; stateful (holds XSUAA credentials); uses TokenManager for token lifecycle
- Key methods:
  - `getAuthorizationUrl()` → Generate OAuth authorize URL with state + redirect_uri
  - `exchangeCodeForToken()` → POST to XSUAA token endpoint with authorization code
  - `authenticateJWT()` → Express middleware; validate JWT from Authorization header
  - `validateToken()` → Decode JWT, extract user claims, verify expiry

**TokenManager (src/services/token-manager.ts):**
- Purpose: Store tokens per user, schedule proactive refresh 5min before expiry
- Pattern: Service; manages in-memory token store; handles refresh lifecycle
- Key methods:
  - `storeTokens()` → Save token + refresh token, schedule refresh timer
  - `getAccessToken()` → Retrieve current token for user
  - `forceRefresh()` → Manually trigger refresh (for error recovery)
  - `scheduleRefresh()` → Calculate delay, set timeout to call XSUAA refresh endpoint

## Entry Points

**`src/index.ts` - Express Application:**
- Location: `src/index.ts`, main export and server startup
- Triggers: `npm start`, `npm run start:http` (via package.json scripts)
- Responsibilities:
  - Initialize ExpressJS app with middleware (helmet, cors, rate-limit, request logging)
  - Setup OAuth endpoints: `/oauth/authorize`, `/oauth/callback`, `/oauth/userinfo`, `/oauth/refresh`
  - Setup MCP endpoints: `GET /mcp`, `POST /mcp`, `DELETE /mcp`, `HEAD /mcp`
  - Setup health check: `GET /health`
  - Setup OAuth discovery: `GET /.well-known/oauth-authorization-server`
  - Manage session lifecycle: create, reuse, terminate sessions
  - Listen on `process.env.PORT || 3000`

**`src/mcp-server.ts` - MCP Server Factory:**
- Location: `src/mcp-server.ts`
- Triggers: Called by `index.ts` during session creation; also callable standalone via `npm run start:stdio`
- Responsibilities:
  - Instantiate MCPServer (@modelcontextprotocol/sdk)
  - Select tool registry type (hierarchical or flat, via `MCP_TOOL_REGISTRY_TYPE` env var)
  - Initialize tool registry (register tools, resources, etc.)
  - Set user token for authenticated operations
  - Create HTTP or STDIO transport based on startup mode

**`src/tools/hierarchical-tool-registry.ts` - Tool Registration:**
- Location: `src/tools/hierarchical-tool-registry.ts`
- Triggers: Called by MCPServer.initialize() during session creation
- Responsibilities:
  - Register 3 MCP tools: discover-sap-data, get-entity-metadata, execute-sap-operation
  - Implement discovery and filtering logic
  - Implement metadata retrieval logic
  - Implement CRUD execution with user token context

**`src/services/sap-discovery.ts` - Service Discovery:**
- Location: `src/services/sap-discovery.ts`
- Triggers: Called once at startup in `index.ts` before accepting requests; caches result
- Responsibilities:
  - Query SAP OData catalogs (V2 + V4)
  - Parse XML metadata, extract entity definitions
  - Filter services based on configuration patterns
  - Limit total services to prevent resource exhaustion
  - Enrich each service with full metadata

## Error Handling

**Strategy:** Centralized error categorization with layered error propagation

**Patterns:**

**Tool Level (HierarchicalSAPToolRegistry):**
```typescript
// Wrap tool handlers in try-catch, return error objects
try {
  // Tool logic
} catch (error) {
  const category = ErrorHandler.categorizeError(error);
  return {
    error: true,
    message: error.message,
    category: category,
    code: error.statusCode || 'UNKNOWN'
  };
}
```

**Service Level (SAPClient, SAPDiscoveryService, AuthService):**
```typescript
// Throw descriptive errors with context
if (!destination) {
  throw new Error(`Destination '${destinationName}' not found in environment variables or BTP destination service`);
}
// Logger captures error context
this.logger.error('Failed to discover services:', error);
```

**HTTP Level (Express):**
```typescript
// Catch all errors in route handlers, normalize response format
try {
  // Handle request
} catch (error) {
  res.status(500).json({
    jsonrpc: '2.0',
    error: {
      code: -32603,
      message: error.message
    },
    id: req.body?.id || null
  });
}
```

**Error Categorization (ErrorHandler.categorizeError):**
- 401 → Authentication
- 403 → Authorization
- 404 → NotFound
- 500 → ServerError
- TIMEOUT code → Timeout
- CONNECTION code → Connection
- Default → Unknown

## Cross-Cutting Concerns

**Logging:**
- Tool: Winston (json format, configurable level via LOG_LEVEL env var)
- Every major operation logs to console with component metadata
- Log levels: debug (request details), info (major operations), warn (recoverable issues), error (failures)
- Example: `logger.info('🔧 Registered MCP tools for SAP operations')`

**Validation:**
- Zod schemas for all MCP tool inputs (discover-sap-data, get-entity-metadata, execute-sap-operation)
- Schemas define required fields, descriptions, constraints (min, max, enum values)
- Validation happens in tool handler before execution; returns error if invalid
- Example: `z.string().describe("Service ID from discover-sap-data results")`

**Authentication:**
- OAuth 2.0 Authorization Code Flow via SAP XSUAA
- Optional JWT in Authorization header for MCP requests
- AuthService validates JWT, extracts user claims (name, email)
- TokenManager proactively refreshes tokens 5 min before expiry
- Tokens stored per-user in memory; cleared on logout or expiry with no refresh token

**Authorization:**
- User's JWT token forwarded to SAP OData service via SAPClient
- SAP evaluates user permissions and returns appropriate data (or 403/404)
- No additional authorization logic in MCP server; trust SAP permission model
- Dual destination model: discovery (technical user) vs execution (user JWT)

**Rate Limiting:**
- express-rate-limit middleware: default 100 requests per 60 seconds
- Configurable via RATE_LIMIT_WINDOW_MS and RATE_LIMIT_MAX_REQUESTS env vars
- Applied globally to all routes

**CORS:**
- Permissive in development (all origins allowed)
- Restrictive in production: only origins in CORS_ALLOWED_ORIGINS env var
- Exposes custom headers: Mcp-Session-Id, MCP-Protocol-Version

---

*Architecture analysis: 2026-04-10*
