# Phase 1: Foundation - Context

**Gathered:** 2026-04-10
**Status:** Ready for planning

<domain>
## Phase Boundary

Runnable Express server with Streamable HTTP transport, MCP session management, a stub tool, and a health endpoint. Proves the MCP + JSON response pipeline works locally and is compatible with `claude mcp add`. No auth, no OData, no real SAP data — those are Phase 2+.

</domain>

<decisions>
## Implementation Decisions

### Repo and naming
- Repo name: `meli-mcp-sap-banckstatement-v2`
- Flat layout: `src/` at repo root, `package.json` at root — no nested subdirectory
- Server name for MCP: follows `{service}-mcp-server` convention from mcp-builder skill

### Project structure (mcp-builder skill pattern)
- One file per tool in `src/tools/` (e.g., `get-balance-comparison.ts`, `get-missing-statements.ts`)
- Shared Zod schemas in `src/schemas/` (e.g., `bank-statement.ts`)
- API clients and utilities in `src/services/` (e.g., `odata-client.ts`, `auth-service.ts`, `session-context.ts`)
- Type definitions in `src/types.ts`
- Constants (OData paths, field lists, limits) in `src/constants.ts`
- Built output in `dist/`

### Build and scripts
- Same npm scripts as current repo: build, start, start:http, start:stdio, lint, lint:fix, typecheck, format, clean, build:btp, deploy:btp
- TypeScript strict mode, ES2022 target
- Prettier + ESLint for code quality

### Tool registration pattern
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

</decisions>

<specifics>
## Specific Ideas

- Follow the mcp-builder skill's TypeScript guide (`node_mcp_server.md`) for project setup patterns
- Use `StreamableHTTPServerTransport` with `enableJsonResponse: true` (Joule compatibility, proven in v1)
- The stub tool should be simple enough to verify the pipeline but structured enough to validate Zod → JSON → response flow
- `inspect:mcp` script for MCP Inspector testing (from current repo)

</specifics>

<deferred>
## Deferred Ideas

None — discussion stayed within phase scope

</deferred>

---

*Phase: 01-foundation*
*Context gathered: 2026-04-10*
