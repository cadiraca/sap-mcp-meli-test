---
phase: 03-odata-and-tools
plan: 01
subsystem: api
tags: [odata, sap-cloud-sdk, executeHttpRequest, dual-mode, btp, vcap-services, url-encoding, error-extraction]

# Dependency graph
requires:
  - phase: 02-authentication
    provides: getJwt() via AsyncLocalStorage for per-request JWT propagation to SAP Cloud SDK

provides:
  - ODataClient class with dual BTP/local mode detection via VCAP_SERVICES
  - buildQueryString() with encodeURIComponent encoding (RFC 3986 %20, not + for spaces)
  - extractSapError() with nested response.data.error.message extraction
  - BankStatementRecord interface for C_BankStatementMonitorTP entity fields
  - ODataQueryParams interface for $filter, $select, $top, $orderby, $skip
  - ODATA_SERVICE_PATH, BANK_STATEMENT_ENTITY, DEFAULT_EXECUTION_DEST constants
  - @sap-cloud-sdk/http-client@^4.5.1 and @sap-cloud-sdk/connectivity@^4.5.1 installed

affects:
  - 03-02 (domain tools — imports ODataClient, BankStatementRecord, ODataQueryParams)
  - 04-deployment (SAP_EXECUTION_DESTINATION_NAME env var, DEFAULT_EXECUTION_DEST constant)

# Tech tracking
tech-stack:
  added:
    - "@sap-cloud-sdk/http-client@^4.5.1 — executeHttpRequest for BTP destination resolution + JWT injection"
    - "@sap-cloud-sdk/connectivity@^4.5.1 — companion package for getDestination"
  patterns:
    - "Dual-mode OData client: VCAP_SERVICES check at query() call time (not module load)"
    - "Explicit JWT propagation: getJwt() called fresh on every executeHttpRequest call"
    - "Manual query string encoding: encodeURIComponent for values, OData keywords verbatim"
    - "SAP error extraction: dig into err.response.data and err.cause.response.data"

key-files:
  created:
    - src/odata/odata-client.ts
  modified:
    - src/constants.ts
    - src/types.ts
    - package.json

key-decisions:
  - "VCAP_SERVICES checked at query() call time (not constructor/module load) — ensures dotenv has loaded before first use"
  - "getJwt() called fresh on every query() call — never cached in ODataClient — preserves per-request principal propagation"
  - "encodeURIComponent used for OData filter values — URLSearchParams produces + for spaces (Pitfall P6, causes SAP 400 errors)"
  - "extractSapError digs through err.response.data and err.cause.response.data — err.message alone gives useless '400' messages"
  - "explicit jwt parameter in executeHttpRequest — avoids forwardAuthToken mapping bug in SAP Cloud SDK connectivity"

patterns-established:
  - "Pattern 1: All OData calls go through ODataClient.query() — single entry point for both local and BTP modes"
  - "Pattern 2: buildQueryString(params) encodes only values with encodeURIComponent, never OData keywords"
  - "Pattern 3: Every executeHttpRequest call wrapped in try/catch with extractSapError for actionable error messages"

requirements-completed:
  - ODAT-01
  - ODAT-02
  - ODAT-03

# Metrics
duration: 3min
completed: 2026-04-11
---

# Phase 3 Plan 01: OData Client Summary

**Dual-mode OData V4 HTTP client using @sap-cloud-sdk/http-client with explicit JWT from AsyncLocalStorage, encodeURIComponent for filter encoding, and nested SAP error extraction**

## Performance

- **Duration:** ~3 min
- **Started:** 2026-04-11T03:23:46Z
- **Completed:** 2026-04-11T03:26:13Z
- **Tasks:** 2
- **Files modified:** 4

## Accomplishments

- Created `src/odata/odata-client.ts` with dual-mode ODataClient class: uses `executeHttpRequest` with user JWT on BTP, native `fetch` locally
- Added `buildQueryString()` with `encodeURIComponent` encoding — prevents Pitfall P6 (URLSearchParams `+` vs OData-required `%20`)
- Added `extractSapError()` extracting from `err.response.data` and `err.cause.response.data` for actionable error messages
- Added `BankStatementRecord` and `ODataQueryParams` interfaces to `src/types.ts`
- Added `ODATA_SERVICE_PATH`, `BANK_STATEMENT_ENTITY`, `DEFAULT_EXECUTION_DEST` to `src/constants.ts`
- Installed `@sap-cloud-sdk/http-client@^4.5.1` and `@sap-cloud-sdk/connectivity@^4.5.1`

## Task Commits

Each task was committed atomically:

1. **Task 1: Install SAP Cloud SDK packages and add OData constants and types** - `87b6820` (feat)
2. **Task 2: Create dual-mode OData V4 client with SAP error extraction** - `1127255` (feat)

**Plan metadata:** (docs commit below)

## Files Created/Modified

- `src/odata/odata-client.ts` — Dual-mode OData V4 HTTP client: ODataClient class, buildQueryString(), extractSapError()
- `src/constants.ts` — Added ODATA_SERVICE_PATH, BANK_STATEMENT_ENTITY, DEFAULT_EXECUTION_DEST
- `src/types.ts` — Added BankStatementRecord and ODataQueryParams interfaces
- `package.json` — Added @sap-cloud-sdk/http-client and @sap-cloud-sdk/connectivity dependencies

## Decisions Made

- VCAP_SERVICES is checked inside `query()` at call time (not at module load or constructor) — ensures `dotenv/config` has already been imported before the first OData call
- `getJwt()` is called fresh on every `query()` invocation — the JWT is NEVER cached in the ODataClient instance, preserving per-request principal propagation for XSUAA audit logging
- Explicit `jwt` parameter passed to `executeHttpRequest` (not relying on `forwardAuthToken: true` on the destination) — avoids known SDK mapping bug (STATE.md Phase 3 blocker resolved)
- `encodeURIComponent()` used for all query string values, OData keywords (`$filter`, `eq`, `and`, etc.) passed verbatim — required for OData V4 compliance (Pitfall P6)
- Error extraction checks both `err.response.data` and `err.cause.response.data` — covers both direct and wrapped SDK errors

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] TypeScript strict mode cast error in extractSapError**
- **Found during:** Task 2 (Create dual-mode OData V4 client)
- **Issue:** `err as Record<string, unknown>` rejected by TypeScript strict mode — "Conversion of type 'Error' to type 'Record<string, unknown>' may be a mistake because neither type sufficiently overlaps"
- **Fix:** Changed to `err as unknown as Record<string, unknown>` to cast through `unknown` first (standard TypeScript double-cast pattern)
- **Files modified:** `src/odata/odata-client.ts`
- **Verification:** `npm run typecheck` passes with zero errors after fix
- **Committed in:** `1127255` (part of Task 2 commit)

---

**Total deviations:** 1 auto-fixed (1 type error bug)
**Impact on plan:** Trivial fix, no scope change, no behavior change.

## Issues Encountered

None — plan executed cleanly after the TypeScript cast auto-fix.

## User Setup Required

None - no external service configuration required for this plan. The `SAP_EXECUTION_DESTINATION_NAME` env var is optional (defaults to `s4ds4rt` via `DEFAULT_EXECUTION_DEST`).

## Next Phase Readiness

- ODataClient is ready to be imported by Plan 02's bank statement tools
- BankStatementRecord interface covers all fields needed for all 4 tool $select lists
- Both `npm run typecheck` and `npm run lint` pass cleanly
- No blockers for Phase 03 Plan 02 (domain tools)

---
*Phase: 03-odata-and-tools*
*Completed: 2026-04-11*
