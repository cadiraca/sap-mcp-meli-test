# Coding Conventions

**Analysis Date:** 2026-04-10

## Naming Patterns

**Files:**
- Service files use PascalCase: `src/services/AuthService.ts`, `src/services/SAPClient.ts`, `src/services/TokenManager.ts`
- Utility modules use lowercase with hyphens: `src/utils/logger.ts`, `src/utils/error-handler.ts`, `src/utils/config.ts`
- Tool registry files use hyphens: `src/tools/hierarchical-tool-registry.ts`, `src/tools/sap-tool-registry.ts`
- Type definition files: `src/types/sap-types.ts`, `src/types/mcp-types.ts`, `src/types/sap-xssec.d.ts`

**Functions:**
- Private methods use camelCase: `private filterServices()`, `private loadODataServiceConfig()`, `private scheduleRefresh()`
- Public methods use camelCase: `getAccessToken()`, `storeTokens()`, `exchangeCodeForToken()`
- Async functions explicitly marked with `async` keyword
- Factory functions named with `create` prefix: `createMCPServer()`

**Variables:**
- Local variables use camelCase: `sessionId`, `userToken`, `discoveredServices`, `newSessionId`
- Constants use UPPER_SNAKE_CASE: `REFRESH_BUFFER_MS = 5 * 60 * 1000` (5 minutes)
- Private fields prefixed with `private`: `private config: Config`, `private logger: Logger`
- Maps and collections: `sessions: Map<string, {…}>`, `store = new Map<string, StoredTokens>()`

**Types:**
- Interfaces use PascalCase with no prefix: `AuthRequest`, `ODataService`, `EntityType`, `Property`, `NavigationProperty`, `ServiceMetadata`
- Generic type parameters use single uppercase letter: `<T>`, `<K, V>`
- Union types inline: `'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'`
- Nullable types use `| null | undefined` pattern

## Code Style

**Formatting:**
- Prettier 3.6.2 enforces code style
- Print width: 100 characters
- Tab width: 2 spaces
- Use spaces, not tabs
- Trailing commas: es5 (not in function parameters, but in object/array literals)
- Single quotes for strings: `'use strict'` not `"use strict"`
- Semicolons required: always

Configuration in `.prettierrc`:
```json
{
  "semi": true,
  "trailingComma": "es5",
  "singleQuote": true,
  "printWidth": 100,
  "tabWidth": 2,
  "useTabs": false
}
```

**Linting:**
- ESLint 9.34.0 with TypeScript support
- Config file: `eslint.config.ts` (new flat config format)
- Enforces @eslint/js recommended rules
- Enforces typescript-eslint recommended rules
- Run: `npm run lint` (check), `npm run lint:fix` (auto-fix)

**TypeScript:**
- Target: ES2022
- Module: Node16
- Strict mode enabled: `strict: true`
- Module resolution: Node16
- Declaration files generated: `declaration: true`, `declarationMap: true`
- Source maps included: `sourceMap: true`
- Experimental decorators allowed for SAP SDK support

## Import Organization

**Order:**
1. External dependencies from `node:` built-ins: `import { randomUUID } from 'node:crypto'`
2. Third-party packages: `import express from 'express'`, `import { z } from 'zod'`
3. SAP Cloud SDK packages: `import { executeHttpRequest } from '@sap-cloud-sdk/http-client'`
4. MCP SDK: `import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'`
5. Internal services: `import { AuthService } from './services/auth-service.js'`
6. Internal utilities: `import { Logger } from './utils/logger.js'`
7. Internal types: `import { ODataService } from './types/sap-types.js'`
8. Module initialization: `import 'dotenv/config'` (at end, as side effect)

**Path Aliases:**
- No path aliases configured (baseUrl is "./", but imports use relative paths)
- All imports use relative paths with explicit `.js` extension: `./services/auth-service.js`, `../utils/logger.js`

**Module Type:**
- ES modules: `"type": "module"` in package.json
- All files use `.ts` extension
- Imports must include `.js` extension for compiled output compatibility

## Error Handling

**Patterns:**
- Centralized error handler: `src/utils/error-handler.ts` with static methods
- `ErrorHandler.handle(error)` - logs and categorizes errors with metadata
- `ErrorHandler.categorizeError(error)` - returns error category (Authentication, Authorization, NotFound, ServerError, Timeout, Connection, Unknown)
- Try/catch blocks in service initialization and request handling

**HTTP Error Categorization:**
```typescript
// By status code
case 401: return 'Authentication';
case 403: return 'Authorization';
case 404: return 'NotFound';
case 500: return 'ServerError';
default: return 'HttpError';

// By error code
if (err.code.includes('TIMEOUT')) return 'Timeout';
if (err.code.includes('CONNECTION')) return 'Connection';
```

**Logger Integration:**
- All service classes accept Logger in constructor: `constructor(private logger: Logger)`
- Error logs include metadata: message, stack, code, statusCode
- Different log levels: `debug()`, `info()`, `warn()`, `error()`

**Error Recovery:**
- Token manager catches refresh failures: `.catch(err => { this.logger.error(...) })`
- Session cleanup catches errors silently
- XSUAA initialization gracefully degrades if service not found: catches and logs warning

## Logging

**Framework:** Winston 3.8.0

**Configuration in Logger:**
```typescript
level: process.env.LOG_LEVEL || 'info'
format: combine(timestamp, errors({ stack: true }), json())
defaultMeta: { component, service: 'btp-sap-odata-to-mcp-server' }
transports: [new winston.transports.Console()]
```

**Patterns:**
- Structured JSON logging with timestamps
- Component metadata automatically added to all logs: `new Logger('component-name')`
- Log levels: debug, info, warn, error
- Debug logs for detailed flow: `logger.debug('Discovering metadata for service: ...')`
- Info logs for milestones: `logger.info('OData service discovery configuration:', ...)`
- Warn logs for degradation: `logger.warn('XSUAA service not found in VCAP_SERVICES...')`
- Error logs include full metadata: `logger.error('Service discovery failed:', error)`

**Usage Pattern:**
```typescript
const logger = new Logger('component-name');
logger.debug(message, metadata?);
logger.info(message, metadata?);
logger.warn(message, metadata?);
logger.error(message, metadata?);
```

## Comments

**When to Comment:**
- Document public API surfaces: explain what method does, parameters, return value
- Explain non-obvious business logic or algorithm choices
- Highlight critical performance implications
- Mark areas awaiting refactoring (if any)

**JSDoc/TSDoc:**
- Used for public class methods and complex algorithms
- Documented in `src/index.ts` for Express server functions
- Example from `getOrCreateSession()`:
```typescript
/**
 * Get or create a session for the given session ID with optional user context
 */
async function getOrCreateSession(sessionId?: string, userToken?: string): Promise<{...}>
```

**Internal Comments:**
- Brief inline comments explain configuration: `// 5 minutes in milliseconds`, `// Use discovery destination for metadata/discovery calls, execution destination for data operations`
- Comments distinguish between methods: `// Legacy method - defaults to discovery destination`

## Function Design

**Size:** Methods range from 5-50 lines
- Very concise getter/setter methods: 2-5 lines
- Service initialization: 10-20 lines
- Discovery operations: 30-50 lines with nested loops

**Parameters:**
- Single responsibility: each method has 0-3 main parameters
- Options objects for complex parameters: `async executeRequest(options: { url, method, data?, headers?, isDiscovery? })`
- Zod schemas for validation: `z.string().describe("...")`, `z.number().min(1).max(50).optional()`

**Return Values:**
- Explicit return types always specified
- Async functions return `Promise<T>`
- Optional returns use union: `Promise<string | undefined>`
- Collections return typed arrays: `Promise<ODataService[]>`
- Objects return typed interfaces: `Promise<{ sessionId, server, transport }>`

**Class Methods:**
- Constructors accept dependencies: `constructor(private sapClient, private logger, private config)`
- Private helper methods for internal logic: `private loadStaticServices()`, `private filterServices()`
- Public methods expose domain operations: `discoverAllServices()`, `getEntityMetadata()`

## Module Design

**Exports:**
- Classes exported as named exports: `export class Logger`, `export class Config`
- Interfaces exported as named exports: `export interface ODataService`, `export interface AuthRequest`
- Single responsibility per file: Logger class in logger.ts, Config in config.ts

**Barrel Files:**
- Not used - imports use full paths to specific files
- Example: `import { Logger } from './utils/logger.js'` (not from utils/)

**Service Architecture:**
- Services are classes with dependency injection in constructor
- Logger injected into every service: `private logger: Logger`
- Config injected where needed: `private config: Config`
- Services expose methods, not properties

**Types:**
- Shared types in `src/types/sap-types.ts` and `src/types/mcp-types.ts`
- Domain models use interfaces (not classes)
- Type reuse across services (ODataService, EntityType used by discovery and tool registry)

---

*Convention analysis: 2026-04-10*
