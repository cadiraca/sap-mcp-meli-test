---
phase: 03-odata-and-tools
plan: 02
subsystem: api
tags: [mcp, tools, zod, odata-v4, bank-statement, joule, sap-cloud-sdk, size-enforcement]

# Dependency graph
requires:
  - phase: 03-01
    provides: ODataClient.query() with dual BTP/local mode, extractSapError(), BankStatementRecord interface

provides:
  - registerAllBankStatementTools(server) exporting 4 bank statement MCP tools
  - get_balance_comparison tool with 11-field $select for bank vs GL reconciliation
  - get_accounts_without_statement tool with hours/criticality filters
  - get_banks_without_statement_days tool with days/CompanyCode filters
  - get_accounts_missing_statement_detail tool with message-012 filter
  - enforceSize() response size guard (9500 B cap, trims records array)
  - Updated createMcpServer() registering all 5 tools (ping + 4 bank statement tools)

affects:
  - 04-deployment (all 5 tools ship together, no additional tool registration needed)
  - integration testing (5 tool names now fixed: ping, get_balance_comparison, get_accounts_without_statement, get_banks_without_statement_days, get_accounts_missing_statement_detail)

# Tech tracking
tech-stack:
  added: []
  patterns:
    - "Locked $select field lists as module-level string constants — one change point per tool"
    - "enforceSize() trims records array one entry at a time until JSON fits under 9500 B"
    - "OData V4 date values unquoted in $filter, string values single-quoted (Pitfall 4)"
    - "ODataClient instance created once inside registerAllBankStatementTools(), shared across all 4 tool closures"

key-files:
  created:
    - src/tools/bank-statement-tools.ts
  modified:
    - src/mcp-server.ts

key-decisions:
  - "ODataClient instance scoped to registerAllBankStatementTools() function (not module-level) — JWT is fetched fresh by ODataClient.query() on every call, never cached at tool level"
  - "enforceSize() trims records array by popping tail entries — preserves earliest/most relevant records when response would exceed 9500 B"
  - "OData V4 date values unquoted in $filter (KeyDate ge 2026-01-01), string IDs single-quoted (CompanyCode eq 'MLA') — consistent with RESEARCH.md Pitfall 4"

patterns-established:
  - "Pattern 1: All 4 tool handlers follow identical try/catch pattern — extractSapError on catch, enforceSize on success"
  - "Pattern 2: Date helpers (yesterday, keyDateRange, daysAgoDate) are module-level pure functions reused across tools"
  - "Pattern 3: enforceSize() is the single chokepoint for Joule 10 KB compliance — applied to every success response"

requirements-completed:
  - TOOL-01
  - TOOL-02
  - TOOL-03

# Metrics
duration: 2min
completed: 2026-04-11
---

# Phase 3 Plan 02: Bank Statement Tools Summary

**4 domain-specific MCP tools with Zod schemas and locked $select/$filter presets registered in MCP server, exposing C_BankStatementMonitorTP data to Joule with enforced 9500 B response size cap**

## Performance

- **Duration:** ~2 min
- **Started:** 2026-04-11T03:29:00Z
- **Completed:** 2026-04-11T03:31:00Z
- **Tasks:** 2
- **Files modified:** 2

## Accomplishments

- Created `src/tools/bank-statement-tools.ts` with `registerAllBankStatementTools()` exporting all 4 tools
- Implemented 4 bank statement tools: get_balance_comparison, get_accounts_without_statement, get_banks_without_statement_days, get_accounts_missing_statement_detail
- Each tool uses locked `$select` field lists from CONTEXT.md decisions and correct OData V4 filter syntax
- `enforceSize()` helper trims records array to keep every response under Joule's 10 KB hard cap (TOOL-03)
- Updated `src/mcp-server.ts` to import and call `registerAllBankStatementTools(server)` — MCP sessions now expose 5 tools
- All checks pass: `npm run typecheck`, `npm run lint`, `npm run build` all succeed with zero errors

## Task Commits

Each task was committed atomically:

1. **Task 1: Implement 4 bank statement MCP tools with Zod schemas and $select/$filter presets** - `3ace9e3` (feat)
2. **Task 2: Wire bank statement tools into MCP server factory** - `fcdee32` (feat)

**Plan metadata:** (docs commit below)

## Files Created/Modified

- `src/tools/bank-statement-tools.ts` — 4 bank statement tools with Zod schemas, date helpers, enforceSize(); exports registerAllBankStatementTools()
- `src/mcp-server.ts` — Added import + call to registerAllBankStatementTools(server); removed Phase 3+ placeholder comments

## Decisions Made

- ODataClient instance is created inside `registerAllBankStatementTools()` and shared across all 4 tool closures — JWT is still fetched fresh by `ODataClient.query()` on every network call, preserving per-request principal propagation without parameter threading
- `enforceSize()` trims from the tail of the records array (preserves earliest entries, which are typically most relevant for date-ordered bank statement queries)
- OData V4 date values are unquoted (`KeyDate ge 2026-01-01`), string entity key values are single-quoted (`CompanyCode eq 'MLA'`) — consistent with RESEARCH.md Pitfall 4 and 03-01's ODataClient decisions

## Deviations from Plan

None - plan executed exactly as written.

## Issues Encountered

None — all type checks, lint, and build passed on first attempt with no corrections needed.

## User Setup Required

None - no external service configuration required for this plan. Tools use the same ODataClient and SAP BTP destination configured in Plan 03-01.

## Next Phase Readiness

- All 5 MCP tools (ping + 4 bank statement tools) are registered and will appear in every new MCP session
- Tool names are fixed: get_balance_comparison, get_accounts_without_statement, get_banks_without_statement_days, get_accounts_missing_statement_detail
- Build and type-check pass cleanly — ready for Phase 04 (deployment / MTA build)
- TOOL-01, TOOL-02, TOOL-03 requirements satisfied
- Joule response size compliance enforced at enforceSize() level — verify empirically with production data remains open concern from STATE.md

---
*Phase: 03-odata-and-tools*
*Completed: 2026-04-11*
