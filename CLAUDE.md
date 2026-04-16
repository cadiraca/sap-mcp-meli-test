# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

BankStatementMonitorMCP v2 is an **MCP server** that exposes SAP OData services as conversational AI tools. It runs on SAP BTP Cloud Foundry and enables LLMs (Claude, SAP Joule) to query SAP ERP bank statement data through natural language.

**Design philosophy**: Explicit tool registration (2-3 domain-specific tools with Zod schemas) instead of dynamic 3-level discovery. This is a rebuild of the original `meli-mcp-bankstatement`.

**Current state**: Phase 1 complete (HTTP transport + session management + `ping` stub tool). Phases 2-6 (auth, OData client, domain tools, deployment, integration) are planned but not yet implemented. See `.planning/REQUIREMENTS.md` for the full requirements matrix and `.planning/research/SUMMARY.md` for architecture research.

## Commands

All commands run from the **repository root** (not a subdirectory):

```bash
npm run build          # Compile TypeScript → dist/
npm run start          # Start server (requires prior build)
npm run start:http     # Build + start HTTP server (port 3000)
npm run inspect:mcp    # Build + launch MCP Inspector for interactive tool testing
npm run lint           # ESLint check
npm run lint:fix       # Auto-fix lint issues
npm run typecheck      # Type-check without emitting
npm run format         # Prettier format
npm run clean          # Remove dist/
npm run build:btp      # Build MTA archive for SAP BTP deployment
npm run deploy:btp     # Deploy to Cloud Foundry via cf deploy
```

No automated test suite — validate with `npm run typecheck && npm run lint` and manual testing via MCP Inspector.

## Architecture

### Source Files (Phase 1)

| File | Role |
|------|------|
| `src/index.ts` | Express server: `POST/GET/DELETE/HEAD /mcp` + `GET /health`, in-memory session store |
| `src/mcp-server.ts` | Factory: `createMcpServer()` — returns new `McpServer` per session, registers tools |
| `src/tools/ping.ts` | Stub tool validating the MCP + Zod pipeline end-to-end |
| `src/constants.ts` | `SERVER_NAME`, `SERVER_VERSION`, `DEFAULT_PORT` |
| `src/types.ts` | Shared TypeScript interfaces (minimal — grows in later phases) |

### Session Management

Each HTTP session gets its own `StreamableHTTPServerTransport` + `McpServer` (MCP SDK requires 1:1 mapping). Sessions are stored in-memory as `Record<sessionId, transport>`. The `onsessioninitialized` callback stores the transport after the SDK assigns the session ID.

### Adding New MCP Tools

Follow the pattern in `src/tools/ping.ts`:

1. Create `src/tools/<tool-name>.ts` with a `registerXxxTool(server: McpServer)` export
2. Use Zod schemas for input validation — **never plain JSON Schema** (SDK v1.26+ requires Zod; compiles fine but throws at runtime otherwise)
3. Register in `src/mcp-server.ts` by calling the register function inside `createMcpServer()`
4. Include `annotations` (`readOnlyHint`, `destructiveHint`, etc.) for LLM behavior hints

### Planned Architecture (Phases 2-6)

These components do not exist yet but are planned:

- **Phase 2 (Auth)**: XSUAA JWT validation (`@sap/xssec`), `TokenManager` with proactive refresh, `AsyncLocalStorage` JWT threading, OAuth `/oauth/authorize` + `/oauth/callback` endpoints
- **Phase 3 (OData + Tools)**: `get_balance_comparison` and `get_missing_statements` tools, OData V4 client via SAP Cloud SDK, dual destination pattern (discovery vs execution)
- **Phase 4 (Deployment)**: MTA build + Cloud Foundry deploy
- **Phase 5-6 (Integration + Hardening)**: Joule end-to-end testing, DNS rebinding protection, rate limiting

## Critical Pitfalls

These are validated from production failures in the original server. **Do not violate these rules.**

1. **Always use `StreamableHTTPServerTransport` with `enableJsonResponse: true`** — Joule does not support SSE. Without `enableJsonResponse`, responses arrive as `text/event-stream` which Joule silently ignores.

2. **Always use Zod schemas for tool input** — MCP SDK v1.26+ requires Zod (`z.object({...})`). Plain JSON Schema objects compile but throw `TypeError` at runtime. Stay on Zod 3.x (Zod 4 has a `.describe()` propagation bug — SDK issue #1143).

3. **One McpServer per session** — never share a single McpServer across sessions/users. The factory pattern in `createMcpServer()` enforces this.

4. **10 KB Joule response limit** — Joule silently truncates responses >10 KB. Use `$select` presets and cap `$top` at 20-50 rows.

5. **BTP Destination URL must NOT end in `/mcp`** — Joule appends `/mcp` automatically. Set the destination to the app root URL only, or requests hit `/mcp/mcp` → 404.

6. **Use `encodeURIComponent()` for OData filter values** — `URLSearchParams` encodes spaces as `+`, but OData V4 requires `%20`. This breaks `$filter` silently.

## SAP Joule Integration

### Transport

Joule requires Streamable HTTP (not SSE). The server uses `enableJsonResponse: true` so `POST /mcp` returns `application/json`.

### BTP Destination Configuration

```
Name:           <your-destination-name>
Type:           HTTP
URL:            https://<your-app-root>          ← NO /mcp suffix
Authentication: <your auth method>

Additional Properties:
  sap-joule-studio-mcp-server = true             ← required for Joule discovery
```

## SAP BTP Deployment

- `mta.yaml`: Node.js module (256M RAM) with `destination`, `connectivity`, `xsuaa`, and `application-logs` service bindings
- `xs-security.json`: XSUAA scopes (`BankStatementMonitor.Read`), role collection `Z_MCP_BANKSTMT_V2`, OAuth2 redirect URIs (including `claude.ai`, `localhost:3000`, MCP Inspector ports)
- Health check: `GET /health`
- Production env vars are hardcoded in `mta.yaml` (`NODE_ENV=production`, `SAP_DISCOVERY_DESTINATION_NAME=MELI_mcp_AI`, etc.)

## Environment Configuration

For local development, copy `.env.example` to `.env`. Phase 1 only requires `PORT` (defaults to 3000). Future phases will need XSUAA and SAP destination credentials.

## TypeScript & Code Style

- **Target**: ES2022, Node16 module resolution, strict mode, ESM (`"type": "module"`)
- **Prettier**: 100-char line width, 2-space indent, single quotes, trailing commas
- **ESLint**: Flat config (v9), TypeScript recommended, `_` prefix ignored for unused vars
- **Imports**: Use `.js` extensions for internal relative imports (required by Node16 ESM resolution)
- **Import order**: Node built-ins → third-party → MCP SDK → internal → side effects (`dotenv/config`)
