# Codebase Concerns

**Analysis Date:** 2026-04-10

## Tech Debt

### Large Monolithic Files

**Files:** `src/index.ts` (1215 lines), `src/tools/hierarchical-tool-registry.ts` (1596 lines)

- Issue: Both files exceed 1000 lines and mix multiple responsibilities. `index.ts` contains Express app setup, OAuth flows, session management, and error handling in a single file. `hierarchical-tool-registry.ts` contains all three discovery levels plus search logic and categorization.
- Impact: Difficult to test individual functions, high cognitive load when debugging, increased risk of unintended side effects when modifying one area
- Fix approach:
  - Extract Express route handlers from `index.ts` into separate router modules (`routes/mcp.ts`, `routes/oauth.ts`, `routes/config.ts`)
  - Extract session management logic into a dedicated `SessionManager` class
  - Split `hierarchical-tool-registry.ts` into `ServiceSearcher.ts`, `EntityMetadataProvider.ts`, and `OperationExecutor.ts`

### Test Coverage Gaps

**Files:** All source files in `src/**/*.ts` have zero test coverage

- Issue: No automated test suite exists. Only functional test cases documented in `tests/functional-test-cases.md`
- Impact: Regressions undetected until production, difficult to refactor with confidence, onboarding new developers is risky
- Fix approach:
  - Add Jest or Vitest for unit testing
  - Create test suites for critical paths: OAuth flow (`auth-service.ts`), discovery parsing (`sap-discovery.ts`), tool registry operations
  - Target minimum 70% coverage for critical services before v1.0

### Session Management Without Cleanup

**Files:** `src/index.ts` (lines 54-77)

- Issue: Sessions are stored in an in-memory Map with 24-hour expiry, but cleanup runs only every hour. If process runs long enough, Map could grow unbounded if cleanup interval is misconfigured
- Impact: Memory leak in long-running deployments; sessions for disconnected clients persist
- Fix approach:
  - Implement WeakMap for automatic garbage collection (if not requiring direct access by sessionId)
  - Add explicit timeout-based cleanup per session rather than batch cleanup
  - Monitor Map size and log warnings at thresholds (e.g., > 1000 sessions)

## Known Bugs

### OData URL Construction with Query Parameters

**Files:** `src/services/sap-discovery.ts` (lines 253)

- Symptoms: Complex URL building logic with ternary operators that could produce malformed URLs if catalog returns query params in unexpected formats
- Trigger: SAP catalog responds with ServiceUrl containing query parameters like `?sap-client=400` followed by service binding path
- Workaround: Currently handles by splitting on `?` but logic is fragile and hard to follow
- Root cause: Line 253 has overly complex conditional logic with backtick template that may fail if `TechnicalServiceName` contains unexpected characters

### Missing Validation in Config Pattern Parsing

**Files:** `src/utils/config.ts` (lines 149-155)

- Symptoms: Invalid regex patterns silently fail with `console.warn()` instead of throwing. User receives no indication pattern didn't load
- Trigger: User sets `ODATA_SERVICE_PATTERNS=/invalid[regex/` in environment
- Workaround: Pattern silently falls back to no matching, effectively disabling filtering
- Impact: Silent failures make troubleshooting difficult in production

### Potential Race Condition in Token Refresh

**Files:** `src/services/token-manager.ts` (lines 71-91)

- Symptoms: If two requests arrive for the same user before refresh completes, both may attempt refresh simultaneously
- Trigger: Multiple concurrent requests during token refresh window
- Current state: Uses `setTimeout` but doesn't prevent concurrent refresh attempts
- Fix approach: Add in-flight request tracking with a `Map<userId, Promise<Token>>` to deduplicate concurrent refresh requests

## Security Considerations

### JWT Token Exposure in Logs

**Files:** `src/services/destination-service.ts` (line 68), `src/services/auth-service.ts` (multiple)

- Risk: Token data passed to logger methods could leak sensitive information if logs are centralized
- Files affected: Logger calls include user context but should sanitize token values
- Current mitigation: Only JWT validation results logged, not token contents themselves
- Recommendations:
  - Add sanitization layer to logger that masks tokens (show only first/last 4 chars)
  - Document logging levels and advise production deployments to use `info` or higher (not `debug`)
  - Audit all `logger.debug()` calls for sensitive data

### CORS Disabled in Development

**Files:** `src/index.ts` (lines 169-182)

- Risk: CORS set to permissive in development (`cors: true`), which is correct for local dev but unsafe if config carries into staging
- Files affected: `NODE_ENV` check on line 170 determines CORS behavior
- Current mitigation: Production mode requires `CORS_ALLOWED_ORIGINS` env var
- Recommendations:
  - Add explicit warning if running in production with permissive CORS (check both NODE_ENV AND allowed origins)
  - Default to restrictive CORS even in development to catch integration issues early

### Destination Service JWT Handling

**Files:** `src/services/destination-service.ts` (line 94)

- Risk: `getJWT()` method on line 107-111 falls back to `process.env.USER_JWT` which could expose credentials if not properly managed
- Current mitigation: Only reads from env, doesn't store in logs
- Recommendations:
  - Explicitly document that `USER_JWT` should never be used in production
  - Remove fallback to `USER_JWT` — always require JWT to be passed via function argument
  - Add validation that JWT is not hardcoded in `.env` (check for suspicious patterns during startup)

### Missing Input Validation on OData Operations

**Files:** `src/tools/hierarchical-tool-registry.ts` (lines 1057-1185)

- Risk: Parameters passed to SAP operations (filter strings, key values) are not sanitized for OData injection attacks
- Impact: Malicious user could craft filter strings that alter query semantics or access unintended data
- Recommendations:
  - Validate filter syntax before passing to SAP (whitelist safe operators: `eq`, `ne`, `gt`, `lt`, `ge`, `le`, `and`, `or`, `not`)
  - Escape key values before building URLs
  - Document OData injection risks in API documentation

## Performance Bottlenecks

### Large JSON Responses from Discovery

**Files:** `src/tools/hierarchical-tool-registry.ts` (lines 730, 1189)

- Problem: `discover-sap-data` response includes full metadata (all properties with types) which can exceed 10 KB for services with many entities
- Impact: Joule cap is 10 KB per response; large services may be truncated or rejected
- Files affected: Line 730 builds response with `JSON.stringify(result, null, 2)` without size limits
- Improvement path:
  - Implement response pagination for discovery results
  - For `discover-sap-data`, return entity names + property counts only, defer full schema to `get-entity-metadata` call
  - Add response size tracking and warn if approaching 10 KB limit

### Service Discovery at Startup

**Files:** `src/index.ts` (lines 1174-1177)

- Problem: `discoverAllServices()` is blocking on server startup. If SAP is slow or network times out, entire server delays startup
- Impact: Cold start can take 30+ seconds if SAP catalog is slow; affects deployment health checks
- Improvement path:
  - Make discovery async and non-blocking; allow server to accept requests before discovery completes
  - Cache discovery results and refresh asynchronously
  - Return partial results if discovery times out after 10 seconds
  - Add timeout configuration for discovery operations

### Metadata Parsing with JSDOM

**Files:** `src/services/sap-discovery.ts` (lines 289-302)

- Problem: Uses JSDOM for XML parsing which is memory-intensive for large metadata documents
- Impact: Discovery of services with thousands of entities could consume significant memory
- Improvement path:
  - Switch to lightweight XML parser (e.g., `xml2js` or `sax-js`) for metadata parsing
  - Implement streaming parser for very large metadata documents
  - Add metrics for metadata parse time and size

## Fragile Areas

### Service Metadata Cache

**Files:** `src/types/sap-types.ts`, `src/services/sap-discovery.ts`

- Files affected: Service metadata is loaded once at startup but never refreshed; if SAP deploys new entities, restart required
- Why fragile: `ODataService` type allows `metadata: null` but code assumes it exists after discovery completes
- Safe modification:
  - Add validation that `service.metadata` is not null before using in tools
  - Implement cache invalidation mechanism (e.g., manual refresh endpoint)
  - Add `metadataLastUpdated` timestamp and warn if stale (>24h)
- Test coverage gaps: No tests for case where metadata load fails for specific service

### Query Option Building

**Files:** `src/services/sap-client.ts` (lines 97-113)

- Files affected: `buildEntityUrl()` concatenates service path and query options without comprehensive validation
- Why fragile: Assumes `servicePath` is well-formed and `queryOptions` are safe to stringify; doesn't validate URL structure
- Safe modification:
  - Use `URL` API instead of manual string concatenation
  - Validate each query option against allowed OData syntax before building URL
  - Add unit tests for edge cases: paths with trailing slashes, missing service URLs, invalid query params
- Test coverage gaps: No tests for URL building with special characters or edge case paths

### Pattern Matching in Config

**Files:** `src/utils/config.ts` (lines 141-171)

- Files affected: `matchesPattern()` supports glob and regex, but error handling is minimal
- Why fragile: Invalid regex patterns logged as warnings but silently treated as no-match; could hide configuration errors
- Safe modification:
  - Throw errors for invalid patterns at config load time rather than silently failing at match time
  - Add config validation endpoint (`/config/services/validate`) to verify patterns before deployment
  - Document pattern syntax thoroughly with examples
- Test coverage gaps: No tests for malformed regex or glob patterns

### Session Transport Lifecycle

**Files:** `src/index.ts` (lines 118-132)

- Files affected: Transport `onclose` handler deletes session, but doesn't close server connection cleanly
- Why fragile: If client disconnects abruptly, session cleanup may race with pending requests
- Safe modification:
  - Add explicit state to track if transport is closing
  - Use `async` cleanup to wait for in-flight requests before removing session
  - Add timeout to force cleanup if graceful close takes too long
- Test coverage gaps: No tests for session cleanup under network failures

## Scaling Limits

### Service Discovery Catalog Queries

**Current capacity:** Tested with <10 SAP services

- Limit: V4 catalog query returns all services in one response; no pagination support
- Scaling path:
  - Implement pagination for service discovery (`$skip`/`$top`)
  - Cache catalog results with configurable TTL
  - Implement background refresh to keep cache warm

### In-Memory Session Storage

**Current capacity:** Map supports ~1000 concurrent sessions before memory pressure

- Limit: All sessions stored in process memory; no distributed session support
- Scaling path:
  - For multi-instance deployments, move sessions to Redis or similar
  - Implement session serialization for persistence across restarts
  - Add session store abstraction layer for future pluggable backends

### Entity Metadata Enumeration

**Current capacity:** Services with ~100 entities work smoothly

- Limit: All entity metadata loaded into memory at startup; no lazy loading
- Scaling path:
  - Implement lazy metadata loading per entity
  - Cache individual entity metadata separately from service catalog
  - Add pagination to entity discovery responses

## Dependencies at Risk

### SAP Cloud SDK HTTP Client

**Package:** `@sap-cloud-sdk/http-client` and `@sap-cloud-sdk/connectivity`

- Risk: Cloud SDK is complex and may change authentication patterns between major versions
- Impact: OAuth/destination handling could break on SDK upgrade
- Migration plan:
  - Abstract SDK usage behind a `SAPConnectivityAdapter` interface
  - Create integration tests that run against both old and new SDK versions during upgrade planning
  - Document SDK version compatibility in deployment guide

### JSDOM for XML Parsing

**Package:** `jsdom` (used in `sap-discovery.ts`)

- Risk: JSDOM is heavy and primarily for DOM testing; not optimized for production XML parsing
- Impact: Slow metadata parsing for large services; unnecessary memory overhead
- Migration plan:
  - Evaluate `xml2js` or native DOM parser for dropping JSDOM
  - Run performance comparison with existing test data
  - Plan migration incrementally to avoid breaking changes

### xsenv and xssec for XSUAA

**Package:** `@sap/xsenv` and `@sap/xssec`

- Risk: SAP-specific packages; may have breaking changes in SAP BTP or Joule integrations
- Impact: Authentication flow could fail with SDK updates
- Migration plan:
  - Keep direct dependency only if no open-source alternatives exist
  - Pin to specific known-good versions in `package.json`
  - Test OAuth flow during every SDK update

## Missing Critical Features

### Metadata Refresh Mechanism

- Problem: Service metadata is loaded once at startup; new SAP OData services added later are invisible
- Blocks: Cannot support scenarios where SAP services are deployed after MCP server startup
- Solution: Add `/admin/refresh-metadata` endpoint for manual refresh or scheduled background refresh

### Async Request Timeout Handling

- Problem: SAP requests can hang indefinitely; no per-request timeout mechanism
- Blocks: Long-running requests block session threads
- Solution: Implement request-level timeout in `SAPClient.executeRequest()` with configurable timeout per operation type

### Response Size Management

- Problem: Large SAP responses (e.g., read all entities) are returned in full without pagination
- Blocks: Cannot work with large datasets; Joule 10 KB cap is hit frequently
- Solution: Implement automatic pagination with continuation tokens in MCP tool responses

### Audit Logging

- Problem: No audit trail for who performed which SAP operations and when
- Blocks: Cannot support compliance requirements (SOX, GDPR, etc.)
- Solution: Log all execute-sap-operation calls with user ID, operation type, entity, and result

## Test Coverage Gaps

### OAuth Flow End-to-End

- What's not tested: Authorization code exchange, token refresh, JWT validation with XSUAA
- Files: `src/services/auth-service.ts`, `src/index.ts` (OAuth routes)
- Risk: OAuth regressions go undetected until user tries to authenticate
- Priority: High

### Service Discovery Parsing

- What's not tested: V2 catalog parsing, V4 catalog parsing with edge cases (missing ServiceUrl, malformed metadata)
- Files: `src/services/sap-discovery.ts`
- Risk: Parsing failures silently skip services or parse incorrect metadata
- Priority: High

### Tool Registry Error Handling

- What's not tested: Invalid service/entity combinations, permission errors, network timeouts
- Files: `src/tools/hierarchical-tool-registry.ts`
- Risk: Unhelpful error messages, unhandled promise rejections
- Priority: Medium

### Session Lifecycle

- What's not tested: Session creation, reuse with same ID, cleanup after transport closes, timeout and expiry
- Files: `src/index.ts` (session management)
- Risk: Memory leaks, orphaned sessions, race conditions on concurrent requests
- Priority: High

### Configuration Validation

- What's not tested: Invalid pattern syntax, missing required env vars, edge cases in glob/regex matching
- Files: `src/utils/config.ts`, `src/services/service-discovery-config.ts`
- Risk: Silent failures or warnings, misconfigured deployments
- Priority: Medium

---

*Concerns audit: 2026-04-10*
