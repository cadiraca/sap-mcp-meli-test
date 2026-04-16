---
phase: 01-foundation
plan: 02
subsystem: infra
tags: [mcp, express, streamable-http, session-management, zod, typescript]

# Dependency graph
requires:
  - phase: 01-foundation-01
    provides: TypeScript build pipeline, package.json with @modelcontextprotocol/sdk 1.29.0, constants.ts, src/ scaffold

provides:
  - Express HTTP server on port 3000 with POST/GET/DELETE/HEAD /mcp endpoints
  - Stateful MCP session management (one McpServer + StreamableHTTPServerTransport per session)
  - GET /health endpoint returning {"status":"healthy",...} (TRNS-03)
  - McpServer factory function createMcpServer() in src/mcp-server.ts
  - Stub ping tool via registerPingTool() proving Zod → JSON → MCP response pipeline
  - enableJsonResponse:true transport (Joule/Claude Desktop compatible, no SSE)
  - claude mcp add --transport http registration verified working

affects:
  - 01-foundation-03 (OAuth/XSUAA will add auth middleware to this Express server)
  - 02-sap-client (SAP tool registration extends createMcpServer())
  - 03-bankstatement-tool (bank statement tools add to this MCP pipeline)
  - 04-btp-deployment (same Express server deployed to Cloud Foundry)

# Tech tracking
tech-stack:
  added: []
  patterns:
    - onsessioninitialized callback for deferred session store insertion (SDK assigns session ID during initialize response)
    - createMcpServer() factory pattern (one McpServer instance per MCP session)
    - server.registerTool() with Zod inputSchema (NOT deprecated server.tool())
    - enableJsonResponse:true on StreamableHTTPServerTransport for non-SSE JSON responses
    - enableDnsRebindingProtection:false for local development (MCP Inspector, claude mcp add)
    - exposedHeaders: ['Mcp-Session-Id'] in CORS for client-readable session header

key-files:
  created:
    - src/index.ts
    - src/mcp-server.ts
    - src/tools/ping.ts
  modified: []

key-decisions:
  - "onsessioninitialized callback is the ONLY correct place to store transport in session map — session ID is assigned by SDK during initialize response processing, not before"
  - "enableJsonResponse:true is non-negotiable — required for Joule and claude mcp add compatibility (SSE transport rejected by both)"
  - "enableDnsRebindingProtection:false for Phase 1 local dev — will be re-evaluated for BTP deployment in Phase 4"
  - "One McpServer + one StreamableHTTPServerTransport instance per session — createMcpServer() called inside POST /mcp handler for new sessions"

patterns-established:
  - "Session management pattern: transports Record<string, StreamableHTTPServerTransport> keyed by UUID session ID"
  - "Tool registration pattern: registerXxxTool(server: McpServer) functions imported into createMcpServer()"
  - "Transport cleanup pattern: transport.onclose deletes from transports map"

requirements-completed: [TRNS-01, TRNS-02, TRNS-03, TRNS-04]

# Metrics
duration: ~3min (automated) + human checkpoint
completed: 2026-04-10
---

# Phase 1 Plan 02: MCP Transport and Session Management Summary

**Express server with StreamableHTTPServerTransport, stateful session management, ping tool, and health endpoint — full MCP pipeline verified working with `claude mcp add`**

## Performance

- **Duration:** ~3 min automated execution + human verification checkpoint
- **Started:** 2026-04-10T21:23:55Z
- **Completed:** 2026-04-10 (human checkpoint approved)
- **Tasks:** 3 (2 auto + 1 human-verify checkpoint)
- **Files modified:** 3

## Accomplishments

- Full MCP pipeline operational: Express → StreamableHTTPServerTransport → McpServer → ping tool → JSON response
- Session management correctly implemented: `onsessioninitialized` callback pattern stores transport only after SDK assigns the session ID
- `claude mcp add --transport http bank-statement-mcp http://localhost:3000/mcp` registers successfully; `ping` tool visible in tool list
- All 6 success criteria verified by human (TRNS-01 through TRNS-04)

## Task Commits

Each task was committed atomically:

1. **Task 1: Implement stub ping tool and McpServer factory** - `e960932` (feat)
2. **Task 2: Implement Express server with StreamableHTTP transport and session management** - `95b7d8e` (feat)
3. **Task 3: Verify MCP pipeline end-to-end with claude mcp add** - (human checkpoint, no code changes)

## Files Created/Modified

- `src/tools/ping.ts` — `registerPingTool()` stub using `server.registerTool()` with Zod 3.x `inputSchema`. Returns `{"pong":true,"timestamp":"...","echo":null,"server":"bank-statement-mcp-server","version":"1.0.0"}` as JSON text content.
- `src/mcp-server.ts` — `createMcpServer()` factory: creates one `McpServer` per session, calls `registerPingTool()`. Placeholder comments for Phase 3 bank statement tools.
- `src/index.ts` — Express server with full MCP endpoint set (POST/GET/DELETE/HEAD `/mcp`), stateful session map, `GET /health`, CORS with `exposedHeaders: ['Mcp-Session-Id']`, `enableJsonResponse: true`, `enableDnsRebindingProtection: false`.

## Decisions Made

- `onsessioninitialized` callback used as the sole session store insertion point — prevents race condition where transport is stored before session ID is assigned
- `enableJsonResponse: true` locks in JSON-over-HTTP transport (no SSE fallback) — required for Joule compatibility; decided at research phase
- Early `return` after `handleRequest` in the new-session POST branch — prevents `ERR_HTTP_HEADERS_SENT` double-response error
- Session cleanup on `transport.onclose` — prevents memory leak from stale sessions

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None — the implementation matched the researched patterns from 01-01 exactly. All critical flags (`enableJsonResponse`, `onsessioninitialized`, early return, `enableDnsRebindingProtection`) were pre-identified in research and applied correctly on first attempt.

## User Setup Required

None - no external service configuration required for this plan. Server runs on localhost:3000 with no external dependencies.

## Verification Results

All 6 success criteria confirmed by human checkpoint:

| # | Criterion | Result |
|---|-----------|--------|
| 1 | `npm run start:http` starts without errors | PASS |
| 2 | `GET /health` returns `{"status":"healthy",...}` HTTP 200 | PASS (TRNS-03) |
| 3 | `POST /mcp` initialize returns `Mcp-Session-Id` header + JSON `InitializeResult` | PASS (TRNS-01, TRNS-02) |
| 4 | Subsequent POST with session ID routes to same McpServer | PASS (TRNS-02) |
| 5 | `ping` tool returns JSON (not SSE) with `{"pong":true,...}` | PASS (TRNS-01) |
| 6 | `claude mcp add --transport http` registers; `ping` appears in tool list | PASS (TRNS-04) |

## How to Start the Server (for Phase 2 Development)

```bash
cd /home/felce/BankStatementMonitorMCP
npm run start:http      # Build + start on port 3000
# OR
npm run build && npm run start   # Separate build/start steps
```

Health check: `curl http://localhost:3000/health`

MCP Inspector: `npm run inspect:mcp`

## Next Phase Readiness

- MCP pipeline complete and verified — Phase 2 can add SAP tools directly to `createMcpServer()` via new `registerXxxTool()` functions
- No blockers for next plan
- The `enableDnsRebindingProtection: false` flag in `src/index.ts` is intentional for Phase 1-3 local development; should be revisited before BTP deployment in Phase 4

---
*Phase: 01-foundation*
*Completed: 2026-04-10*

## Self-Check: PASSED

- FOUND: src/index.ts
- FOUND: src/mcp-server.ts
- FOUND: src/tools/ping.ts
- FOUND: .planning/phases/01-foundation/01-02-SUMMARY.md
- FOUND commit: e960932 (Task 1 — ping tool + McpServer factory)
- FOUND commit: 95b7d8e (Task 2 — Express server + StreamableHTTP transport)
