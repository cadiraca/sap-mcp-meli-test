# Phase 1: Foundation - Research

**Researched:** 2026-04-10
**Domain:** MCP TypeScript SDK — Streamable HTTP transport, session management, Express server setup
**Confidence:** HIGH

---

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Repo and naming**
- Repo name: `meli-mcp-sap-banckstatement-v2`
- Flat layout: `src/` at repo root, `package.json` at root — no nested subdirectory
- Server name for MCP: follows `{service}-mcp-server` convention from mcp-builder skill

**Project structure (mcp-builder skill pattern)**
- One file per tool in `src/tools/` (e.g., `get-balance-comparison.ts`, `get-missing-statements.ts`)
- Shared Zod schemas in `src/schemas/` (e.g., `bank-statement.ts`)
- API clients and utilities in `src/services/` (e.g., `odata-client.ts`, `auth-service.ts`, `session-context.ts`)
- Type definitions in `src/types.ts`
- Constants (OData paths, field lists, limits) in `src/constants.ts`
- Built output in `dist/`

**Build and scripts**
- Same npm scripts as current repo: build, start, start:http, start:stdio, lint, lint:fix, typecheck, format, clean, build:btp, deploy:btp
- TypeScript strict mode, ES2022 target
- Prettier + ESLint for code quality

**Tool registration pattern**
- Use `server.registerTool()` (modern API from MCP SDK, NOT deprecated `server.tool()`)
- Each tool file exports a registration function that takes the McpServer instance
- Zod schemas for input validation (Zod 3.x, NOT Zod 4 — SDK issue #1143)

### Claude's Discretion
- Exact tsconfig.json settings beyond strict/ES2022
- ESLint rule configuration
- Exact Express middleware ordering
- Session timeout values
- Stub tool name and response shape (as long as it proves the pipeline works)
- Developer workflow for local testing (as long as `npm run start:http` works without BTP)

### Deferred Ideas (OUT OF SCOPE)
None — discussion stayed within phase scope
</user_constraints>

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| TRNS-01 | Server exposes `POST /mcp`, `GET /mcp`, `DELETE /mcp`, `HEAD /mcp` endpoints using `StreamableHTTPServerTransport` with `enableJsonResponse: true` | Session management pattern, official SDK example, v1 codebase pattern confirmed |
| TRNS-02 | Server manages `Mcp-Session-Id` header — generates on first request, validates on subsequent requests, one McpServer instance per session | Stateful session Map pattern verified from official SDK example |
| TRNS-03 | Server exposes `GET /health` returning JSON status for BTP CF health checks | Trivial Express handler, v1 proven pattern |
| TRNS-04 | Server is compatible with `claude mcp add --transport http <url>/mcp --header "Authorization: Bearer <token>"` registration | Claude Code docs confirm exact syntax; server needs no special auth for Phase 1 |
</phase_requirements>

---

## Summary

Phase 1 builds a runnable Express server that speaks the MCP Streamable HTTP protocol with stateful session management, a stub tool, and a health endpoint. The scope is deliberately narrow: no SAP auth, no OData, no BTP dependencies — just a working MCP pipeline that `claude mcp add` can register.

The technical domain is well-understood. The `@modelcontextprotocol/sdk` package (current stable: v1.29.0) provides `StreamableHTTPServerTransport` with a documented session management pattern using an in-memory `Map<string, StreamableHTTPServerTransport>`. The v1 codebase in `meli-mcp-bankstatement/` already implements this pattern successfully and serves as a high-confidence reference. The new v2 (`meli-mcp-sap-banckstatement-v2`) starts from scratch at the repo root with a cleaner, flat layout and no SAP/BTP dependencies in Phase 1.

The `claude mcp add --transport http <url>/mcp --header "Authorization: Bearer <token>"` command (TRNS-04) sends an `Authorization` header on every request. For Phase 1, the server does not validate this token — it just accepts it. This is the correct approach: auth validation is Phase 2. The MCP client (Claude Code) will send an `initialize` request first, which the server uses to create a new session. The `Mcp-Session-Id` response header carries the generated session ID back to the client.

**Primary recommendation:** Copy the session management pattern from v1 `meli-mcp-bankstatement/src/index.ts` and the `StreamableHTTPServerTransport` options exactly (`enableJsonResponse: true`, `sessionIdGenerator: () => randomUUID()`, `onsessioninitialized` callback), strip all SAP/BTP/auth dependencies, and add a single stub tool via `server.registerTool()`. The result is a green MCP pipeline in under 200 lines of Express + SDK code.

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@modelcontextprotocol/sdk` | `^1.29.0` | MCP server, `McpServer`, `StreamableHTTPServerTransport`, `isInitializeRequest` | The canonical SDK; v1.x is production-stable; v2 alpha not production-ready |
| `express` | `^4.18.0` | HTTP server routing GET/POST/DELETE/HEAD /mcp and /health | Proven in v1, well-typed, minimal boilerplate |
| `zod` | `^3.22.0` | Tool input schema validation | Locked decision: Zod 3.x specifically (NOT Zod 4 — SDK issue #1143 with `.describe()`) |
| `typescript` | `^5.0.0` | Strict type checking, ES2022 target, Node16 module resolution | Required by mcp-builder skill pattern |
| `dotenv` | `^16.x` | Load `.env` locally without BTP VCAP bindings | Keeps Phase 1 runnable locally without any cloud deps |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `@types/express` | `^4.17.0` | Express TypeScript types | Always when using Express with TypeScript |
| `@types/node` | `^18.x` | Node.js built-in types (crypto, etc.) | Always in Node.js TypeScript projects |
| `eslint` + `typescript-eslint` | `^9.x` / `^8.x` | Linting (locked decision: same as v1) | Dev only |
| `prettier` | `^3.x` | Formatting (100-char width, 2-space indent) | Dev only |
| `cors` | `^2.8.5` | CORS middleware (expose `Mcp-Session-Id` header) | Required: `exposedHeaders: ['Mcp-Session-Id']` so clients can read the session ID |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `@modelcontextprotocol/sdk` v1.x | `@modelcontextprotocol/server` + `@modelcontextprotocol/node` (v2 alpha split packages) | v2 uses different import paths (`@modelcontextprotocol/server` instead of `@modelcontextprotocol/sdk/server/mcp.js`), not production-stable. The official SDK example uses v2 imports — do NOT copy those. |
| `express` | `fastify`, `hono` | No advantage for this use case; v1 uses Express successfully |
| Zod 3.x | Zod 4.x | SDK issue #1143: Zod 4's `.describe()` annotations are not propagated to the MCP tool schema. Locked decision: stay on Zod 3.x. |

**Installation:**
```bash
npm install @modelcontextprotocol/sdk express zod dotenv cors
npm install -D typescript @types/express @types/node @types/cors eslint typescript-eslint prettier
```

---

## Architecture Patterns

### Recommended Project Structure

```
src/
├── index.ts         # Express server, GET/POST/DELETE/HEAD /mcp, /health, session Map
├── mcp-server.ts    # McpServer factory — creates McpServer, registers tools
├── tools/           # One file per tool, each exports registerXxx(server: McpServer)
│   └── ping.ts      # Phase 1 stub tool: proves Zod → JSON → response pipeline
├── schemas/         # Shared Zod schemas (empty in Phase 1; used in Phase 3+)
├── services/        # API clients, utilities (empty in Phase 1; used in Phase 2+)
├── types.ts         # Shared TypeScript interfaces
└── constants.ts     # Shared constants
```

### Pattern 1: Stateful Session Management

**What:** An in-memory `Map` stores one `StreamableHTTPServerTransport` per session ID. The `onsessioninitialized` callback (fired by the SDK after it assigns the session ID during `initialize`) is the correct place to store the transport.

**When to use:** Always for TRNS-02 compliance. One `McpServer` instance per session is required because `McpServer` holds per-session state.

**Example (from official SDK example `simpleStreamableHttp.ts`, verified HIGH confidence):**
```typescript
// Source: https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/main/examples/server/src/simpleStreamableHttp.ts
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

const transports: { [sessionId: string]: StreamableHTTPServerTransport } = {};

// POST /mcp handler
app.post('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;

  let transport: StreamableHTTPServerTransport;

  if (sessionId && transports[sessionId]) {
    // Reuse existing session transport
    transport = transports[sessionId];
  } else if (!sessionId && isInitializeRequest(req.body)) {
    // New session: create transport, server, and connect
    transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,       // JSON responses (not SSE) — Joule + Claude Desktop
      onsessioninitialized: (id) => {
        // Store AFTER SDK assigns the session ID
        transports[id] = transport;
      }
    });

    transport.onclose = () => {
      const sid = transport.sessionId;
      if (sid && transports[sid]) {
        delete transports[sid];
      }
    };

    const server = createMcpServer(); // factory per session
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    return; // Early return: handleRequest already called
  } else if (sessionId) {
    res.status(404).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null });
    return;
  } else {
    res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Bad Request: Session ID required' }, id: null });
    return;
  }

  await transport.handleRequest(req, res, req.body);
});
```

**CRITICAL NOTE on import paths:** The v1 codebase and the official SDK example both use:
- `@modelcontextprotocol/sdk/server/mcp.js` — `McpServer`
- `@modelcontextprotocol/sdk/server/streamableHttp.js` — `StreamableHTTPServerTransport`
- `@modelcontextprotocol/sdk/types.js` — `isInitializeRequest`

The v2 alpha example uses `@modelcontextprotocol/server` and `@modelcontextprotocol/node` (different packages). Use the `/sdk` paths for v1.x.

### Pattern 2: GET /mcp Handler (SSE stream or server info)

**What:** GET with `mcp-session-id` header means the client wants an SSE stream for server-to-client notifications. GET without a session ID can return server info JSON. The transport's `handleRequest` manages both.

**Example (v1 proven pattern):**
```typescript
app.get('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId) {
    if (!transports[sessionId]) {
      return res.status(404).json({ error: 'Session not found' });
    }
    await transports[sessionId].handleRequest(req, res);
    return;
  }
  // No session — return server info
  res.json({ name: 'bank-statement-mcp-server', version: '1.0.0', transport: 'streamable-http' });
});
```

### Pattern 3: DELETE /mcp and HEAD /mcp Handlers

```typescript
// Session termination
app.delete('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (!sessionId || !transports[sessionId]) {
    return res.status(404).json({ error: 'Session not found' });
  }
  await transports[sessionId].handleRequest(req, res);
  delete transports[sessionId];
});

// Health probe / Joule compatibility
app.head('/mcp', (req, res) => res.status(200).end());
```

### Pattern 4: McpServer Factory per Session

**What:** A factory function creates a new `McpServer` instance and registers all tools on it. Called once per new session so each session has its own MCP server instance.

```typescript
// Source: mcp-builder skill node_mcp_server.md pattern
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerPingTool } from './tools/ping.js';

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: 'bank-statement-mcp-server',
    version: '1.0.0',
  });
  registerPingTool(server);
  return server;
}
```

### Pattern 5: Tool Registration (stub tool for Phase 1)

```typescript
// Source: mcp-builder skill node_mcp_server.md + v1 codebase pattern
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export function registerPingTool(server: McpServer): void {
  server.registerTool(
    'ping',
    {
      title: 'Ping',
      description: 'Health check stub tool. Returns server timestamp to verify MCP pipeline.',
      inputSchema: z.object({
        message: z.string().optional().describe('Optional echo message'),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ message }) => {
      const result = {
        pong: true,
        timestamp: new Date().toISOString(),
        echo: message ?? null,
      };
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    }
  );
}
```

### Pattern 6: Health Endpoint

```typescript
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    version: process.env.npm_package_version ?? '1.0.0',
  });
});
```

### Pattern 7: CORS Configuration for MCP

The `Mcp-Session-Id` response header must be in `exposedHeaders` or clients (Claude Desktop, curl) will not be able to read it:

```typescript
import cors from 'cors';

app.use(cors({
  origin: true,
  credentials: true,
  exposedHeaders: ['Mcp-Session-Id'],
  allowedHeaders: ['Content-Type', 'Authorization', 'mcp-session-id', 'MCP-Protocol-Version'],
}));
```

### Anti-Patterns to Avoid

- **Storing `McpServer` in the transport Map instead of the transport:** The Map key is the session ID, the value is the transport. The McpServer connects to the transport once — the transport is the persistent object per session.
- **Calling `transport.handleRequest` twice in new session branch:** The `onsessioninitialized` path must `return` after the first `handleRequest` call. Calling it again leads to double-response errors. (See official SDK example — it returns immediately after the first `handleRequest`.)
- **Using `server.tool()` instead of `server.registerTool()`:** `server.tool()` is deprecated. Always use `server.registerTool()` per mcp-builder skill and v1 codebase.
- **Using `sessionIdGenerator: undefined` for a stateful server:** Stateless mode (undefined generator) does not support SSE GET streams and does not maintain session identity. Use `() => randomUUID()` for TRNS-02 compliance.
- **Setting `enableDnsRebindingProtection: true` for local dev:** This blocks MCP Inspector and `claude mcp add` on localhost. Disable for Phase 1 local development (enable in Phase 4 BTP deployment).

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| Session ID generation | Custom UUID logic | `randomUUID()` from `node:crypto` | Cryptographically secure, always available in Node 18+, zero deps |
| Request routing to correct session | Custom header parser + dispatch | `StreamableHTTPServerTransport.handleRequest(req, res, body)` | SDK handles MCP protocol framing, JSON-RPC routing, SSE setup, header injection |
| Detecting if a request is `initialize` | Manual JSON-RPC body inspection | `isInitializeRequest(req.body)` from `@modelcontextprotocol/sdk/types.js` | SDK utility function handles edge cases in the initialize request shape |
| Tool input validation | Manual `if/typeof` checks | Zod schema in `registerTool` `inputSchema` | SDK validates against the Zod schema before invoking the handler |
| MCP-Session-Id header injection | `res.setHeader('Mcp-Session-Id', ...)` | `sessionIdGenerator` + `onsessioninitialized` pattern | SDK injects the header automatically during `InitializeResult` response |

**Key insight:** `StreamableHTTPServerTransport` is a complete implementation of the MCP Streamable HTTP spec. Any hand-rolled session ID management, SSE framing, or protocol message routing will reimplement what the SDK already does correctly.

---

## Common Pitfalls

### Pitfall 1: Race Condition on Double `handleRequest` Call

**What goes wrong:** In the new-session branch, if you call `await transport.handleRequest(req, res, req.body)` both inside the `if (!sessionId && isInitializeRequest(req.body))` block AND at the bottom of the handler, the response is sent twice. Express throws a `Cannot set headers after they are sent` error.

**Why it happens:** The `initialize` request receives an immediate response. If the bottom `await transport.handleRequest(...)` also runs, it tries to write to an already-closed response.

**How to avoid:** Always `return` immediately after `handleRequest` in the new-session branch. See the official SDK example pattern above — it returns early.

**Warning signs:** `ERR_HTTP_HEADERS_SENT` in server logs, 500 responses on first MCP request.

### Pitfall 2: Wrong Import Path (v2 vs v1 SDK)

**What goes wrong:** Copying the official `simpleStreamableHttp.ts` example from the SDK repo verbatim will fail if it uses v2 imports (`@modelcontextprotocol/server`, `@modelcontextprotocol/node`) while `package.json` has `@modelcontextprotocol/sdk` v1.x.

**Why it happens:** The SDK repo's `main` branch is tracking v2 development. The example shown above already uses split packages. v1.x uses the monolithic `@modelcontextprotocol/sdk` package.

**How to avoid:** Verify every import path matches v1.x convention:
- `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`
- `StreamableHTTPServerTransport` from `@modelcontextprotocol/sdk/server/streamableHttp.js`
- `isInitializeRequest` from `@modelcontextprotocol/sdk/types.js`
- Do NOT use `@modelcontextprotocol/server` or `@modelcontextprotocol/node`

**Warning signs:** `Cannot find module '@modelcontextprotocol/server'` at startup.

### Pitfall 3: Missing `Mcp-Session-Id` in CORS `exposedHeaders`

**What goes wrong:** `claude mcp add` sends an `initialize` request, the server responds with `Mcp-Session-Id` header, but the client reports "no session ID received." Browser-based clients (MCP Inspector via browser) cannot read response headers not in `exposedHeaders`.

**Why it happens:** CORS `Access-Control-Expose-Headers` defaults do not include custom headers. The `Mcp-Session-Id` header is blocked by the browser's CORS policy.

**How to avoid:** Set `exposedHeaders: ['Mcp-Session-Id']` in CORS config. The v1 codebase does this correctly.

**Warning signs:** MCP Inspector shows `undefined` session ID; `claude mcp add` loops on `initialize`.

### Pitfall 4: Zod 4 `.describe()` Not Propagated (SDK Issue #1143)

**What goes wrong:** Tool input schema descriptions (`.describe()` on Zod fields) do not appear in the MCP tool schema when Zod 4.x is installed, breaking LLM tool selection guidance.

**Why it happens:** SDK issue #1143 — the schema conversion from Zod 4 format is not implemented.

**How to avoid:** Pin `"zod": "^3.22.0"` in `package.json`. Do NOT install Zod 4 or `zod/v4`.

**Warning signs:** `inputSchema` in `tools/list` response has no `description` fields on parameters.

### Pitfall 5: `enableDnsRebindingProtection` Blocks Local Testing

**What goes wrong:** With `enableDnsRebindingProtection: true` and `allowedHosts: ['127.0.0.1', 'localhost']`, requests from `claude mcp add` with URL `http://localhost:3000/mcp` may be blocked if the `Host` header doesn't match exactly.

**Why it happens:** DNS rebinding protection validates the `Host` header against the allowlist.

**How to avoid:** For Phase 1 local development, set `enableDnsRebindingProtection: false` (or omit it, but be explicit). The v1 codebase disables it for MCP Inspector compatibility. Re-enable in Phase 4 production config.

---

## Code Examples

Verified patterns from official sources and v1 codebase:

### Complete `index.ts` Skeleton

```typescript
// Source: v1 meli-mcp-bankstatement/src/index.ts (verified) + official SDK pattern
import express from 'express';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import 'dotenv/config';
import { createMcpServer } from './mcp-server.js';

const app = express();
app.use(express.json({ limit: '4mb' }));
app.use(cors({
  origin: true,
  credentials: true,
  exposedHeaders: ['Mcp-Session-Id'],
  allowedHeaders: ['Content-Type', 'Authorization', 'mcp-session-id', 'MCP-Protocol-Version'],
}));

const transports: { [sessionId: string]: StreamableHTTPServerTransport } = {};

// TRNS-03: Health endpoint
app.get('/health', (_req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// TRNS-01 + TRNS-02: MCP POST endpoint with session management
app.post('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;

  if (sessionId && transports[sessionId]) {
    await transports[sessionId].handleRequest(req, res, req.body);
    return;
  }

  if (!sessionId && isInitializeRequest(req.body)) {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      enableDnsRebindingProtection: false, // Phase 1: local dev
      onsessioninitialized: (id) => {
        transports[id] = transport;
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) delete transports[transport.sessionId];
    };
    const server = createMcpServer();
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    return; // CRITICAL: return here
  }

  if (sessionId) {
    res.status(404).json({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null });
  } else {
    res.status(400).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Bad Request' }, id: null });
  }
});

// TRNS-01: GET /mcp
app.get('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId && transports[sessionId]) {
    await transports[sessionId].handleRequest(req, res);
    return;
  }
  res.json({ name: 'bank-statement-mcp-server', version: '1.0.0' });
});

// TRNS-01: DELETE /mcp
app.delete('/mcp', async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId && transports[sessionId]) {
    await transports[sessionId].handleRequest(req, res);
    delete transports[sessionId];
    return;
  }
  res.status(404).json({ error: 'Session not found' });
});

// TRNS-01: HEAD /mcp
app.head('/mcp', (_req, res) => res.status(200).end());

const port = parseInt(process.env.PORT ?? '3000', 10);
app.listen(port, () => console.error(`MCP server running on http://localhost:${port}`));
```

### `package.json` Scripts (locked decisions)

```json
{
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js",
    "start:http": "npm run build && node dist/index.js",
    "start:stdio": "npm run build && node dist/index.js",
    "inspect:mcp": "npm run build && npx @modelcontextprotocol/inspector node dist/index.js",
    "lint": "eslint src --ext .ts",
    "lint:fix": "eslint src --ext .ts --fix",
    "typecheck": "tsc --noEmit",
    "format": "prettier --write \"src/**/*.ts\"",
    "clean": "rm -rf dist",
    "build:btp": "mbt build",
    "deploy:btp": "cf deploy ./mta_archives/*.mtar"
  }
}
```

### `tsconfig.json` (discretion: use v1 pattern as baseline)

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "Node16",
    "moduleResolution": "Node16",
    "lib": ["ES2022"],
    "outDir": "./dist",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "allowSyntheticDefaultImports": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist"]
}
```

Note: `experimentalDecorators` and `emitDecoratorMetadata` are NOT needed in Phase 1 (those were for SAP Cloud SDK reflection in v1).

### Registering with `claude mcp add` (TRNS-04)

```bash
# Start server locally
npm run start:http

# Register with Claude Code
claude mcp add --transport http bank-statement-mcp http://localhost:3000/mcp \
  --header "Authorization: Bearer stub-token-for-phase1"

# Verify tool appears
claude mcp list
```

The server in Phase 1 does not validate the `Authorization` header — it accepts any Bearer token. This validates TRNS-04 without requiring auth infrastructure.

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| SSE transport (2024-11-05 spec) | Streamable HTTP transport (2025-03-26 spec) | March 2025 | SSE is deprecated; `StreamableHTTPServerTransport` is the only correct choice |
| `server.tool()` method | `server.registerTool()` method | MCP SDK v1.x | `server.tool()` is deprecated and may be removed |
| Monolithic `@modelcontextprotocol/sdk` | Split packages (`@modelcontextprotocol/server`, `@modelcontextprotocol/node`, `@modelcontextprotocol/express`) | SDK v2.0 alpha | Use v1.x (`@modelcontextprotocol/sdk`) until v2 is stable |
| `sessionIdGenerator: undefined` (stateless) | `sessionIdGenerator: () => randomUUID()` (stateful) | Always available | Stateless does not support SSE GET streams or session tracking |

**Deprecated/outdated:**
- `@modelcontextprotocol/sdk/server/sse.js` (`SSEServerTransport`): Deprecated in MCP spec 2025-03-26. Do not use.
- `server.tool()`: Deprecated API. Use `server.registerTool()`.
- Zod v4: Not compatible with SDK due to issue #1143. Use Zod 3.x.

---

## Open Questions

1. **Does `@modelcontextprotocol/sdk` v1.29 still export `StreamableHTTPServerTransport` at the same path?**
   - What we know: v1.17 (used in v1 codebase) and v1.29 (current latest) are both v1.x. The v1.x import paths have been stable.
   - What's unclear: Whether any minor breaking change was introduced between v1.17 and v1.29.
   - Recommendation: Pin `^1.29.0` in package.json and run `npm run typecheck` immediately after install. If import paths changed, npm error output will make it obvious.

2. **Does `claude mcp add --transport http` require a specific `Content-Type` or protocol version header?**
   - What we know: Claude Code sends `Authorization: Bearer <token>` and standard MCP headers including `MCP-Protocol-Version`.
   - What's unclear: Whether Claude Code v1.x requires any server-side handshake beyond a valid `InitializeResult`.
   - Recommendation: The v1 server handles this correctly — replicate that pattern exactly. Test with `claude mcp list` after registration.

---

## Sources

### Primary (HIGH confidence)
- Official SDK example `simpleStreamableHttp.ts` — session management Map pattern, `onsessioninitialized`, `isInitializeRequest`, POST/GET/DELETE handlers
- v1 codebase `meli-mcp-bankstatement/src/index.ts` — proven in production, exact same SDK version range, `enableJsonResponse: true`, CORS `exposedHeaders`, session cleanup
- v1 codebase `meli-mcp-bankstatement/package.json` — exact dependency versions confirmed
- `node_mcp_server.md` (mcp-builder skill) — `registerTool` pattern, tool registration function structure, server naming convention
- Claude Code official docs (`code.claude.com/docs/en/mcp`) — `claude mcp add --transport http --header` exact syntax

### Secondary (MEDIUM confidence)
- WebSearch result: `@modelcontextprotocol/sdk` latest version is 1.29.0 (npm registry, 9 days ago from search date)
- WebSearch result: v2 alpha in progress, v1.x recommended for production — cross-verified with SDK README note
- MCP spec 2025-03-26 (modelcontextprotocol.io) — `Mcp-Session-Id` header protocol, session lifecycle

### Tertiary (LOW confidence)
- None — all critical findings verified at HIGH or MEDIUM level

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — v1 codebase in this repo uses same packages; verified working
- Architecture: HIGH — Pattern verified from official SDK example + v1 production codebase
- Pitfalls: HIGH (items 1-4) / MEDIUM (item 5) — items 1-4 from direct code inspection and SDK docs; item 5 from v1 codebase comment

**Research date:** 2026-04-10
**Valid until:** 2026-07-10 (v1.x SDK is stable; v2 may land in Q1 2026 but v1.x will get security patches 6 months after)
