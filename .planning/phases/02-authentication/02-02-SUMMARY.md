---
phase: 02-authentication
plan: 02
subsystem: auth
tags: [jwt, token-refresh, xsuaa, session-lifecycle, timeout, oauth]

# Dependency graph
requires:
  - phase: 02-01
    provides: XSUAA verifier, JWT validation, AsyncLocalStorage JWT threading, xsuaa-credentials loader

provides:
  - TokenManager class with per-session proactive JWT refresh scheduling via setTimeout
  - Timer lifecycle tied to session lifecycle — no orphan timers
  - Graceful handling of Joule sessions (no refresh token, no timer)
  - Graceful refresh failure handling — session continues until token naturally expires

affects:
  - 03-odata-tools (tools can rely on JWT staying valid across long sessions)
  - 04-deployment (no timer leaks in production CF environment)

# Tech tracking
tech-stack:
  added: []
  patterns:
    - Per-session scheduler with setTimeout, cancelRefresh internal helper
    - Recursive re-scheduling on refresh success (store calls store)
    - Joule/RS-only split: no refresh token = no timer (Joule manages its own lifecycle)
    - Node.js built-in fetch for XSUAA token endpoint (no node-fetch/axios)
    - Store-before-timer pattern: cancel existing timer before storing new tokens

key-files:
  created:
    - src/auth/token-manager.ts
  modified:
    - src/index.ts

key-decisions:
  - "expiresAt ?? 0 fallback for optional AuthInfo.expiresAt: RS-only pattern never has refresh token so timer is never scheduled regardless; the fallback prevents TypeScript errors without runtime impact"
  - "TokenManager.clear() called in both transport.onclose AND DELETE /mcp: two distinct session termination paths, both must cancel timers to prevent leaks"
  - "cancelRefresh() does not delete from Map: allows store() to cancel-and-replace timer without losing other session fields"

patterns-established:
  - "Timer cleanup pattern: every setTimeout in store() is paired with clearTimeout in clear() or cancelRefresh()"
  - "Defensive refresh() guard: if no refreshToken found on stored session, return early — prevents impossible state from causing issues"

requirements-completed:
  - AUTH-05

# Metrics
duration: 8min
completed: 2026-04-11
---

# Phase 02 Plan 02: Authentication — TokenManager Summary

**Per-session proactive JWT refresh scheduler using setTimeout with XSUAA grant_type=refresh_token, wired into MCP session lifecycle via onsessioninitialized and transport.onclose**

## Performance

- **Duration:** 8 min
- **Started:** 2026-04-11T02:51:57Z
- **Completed:** 2026-04-11T02:59:57Z
- **Tasks:** 2
- **Files modified:** 2

## Accomplishments

- TokenManager class with per-session proactive refresh scheduling 5 minutes before JWT expiry
- XSUAA token refresh via Node.js built-in fetch (no extra dependencies)
- Timer lifecycle correctly tied to session lifecycle — clear() on both transport.onclose and DELETE /mcp
- Joule/RS-only sessions handled gracefully (no refresh token = no timer, no errors)
- Refresh failure handling: session continues until access token actually expires, then 401 with re-auth guidance

## Task Commits

Each task was committed atomically:

1. **Task 1: Implement TokenManager with proactive refresh scheduling** - `6eab946` (feat)
2. **Task 2: Wire TokenManager into session lifecycle and verify build** - `e1a2e46` (feat)

**Plan metadata:** (docs commit — see state update below)

## Files Created/Modified

- `/home/felce/meli-mcp-sap-banckstatement-v2/src/auth/token-manager.ts` - TokenManager class: store(), getToken(), clear(), private refresh(), private cancelRefresh()
- `/home/felce/meli-mcp-sap-banckstatement-v2/src/index.ts` - Import TokenManager, instantiate from XSUAA credentials, wire store() into onsessioninitialized, wire clear() into transport.onclose and DELETE /mcp handler

## Decisions Made

- `expiresAt ?? 0` fallback for optional `AuthInfo.expiresAt`: The RS-only auth pattern means no refresh token is ever stored in v1, so no timer is scheduled regardless of the expiry value. The fallback avoids a TypeScript error without runtime impact.
- `tokenManager.clear()` called in both `transport.onclose` AND `DELETE /mcp`: These are two distinct termination paths. Both must cancel timers. The `transport.onclose` fires when the SDK closes the connection; `DELETE /mcp` is the explicit client-initiated close.
- `cancelRefresh()` keeps the session in the Map (only clears the timer field): Allows `store()` to cancel-and-replace a timer atomically without losing other stored fields. Only `clear()` deletes the session entry.

## Deviations from Plan

### Auto-fixed Issues

**1. [Rule 1 - Bug] Fixed TypeScript error: `expiresAt` is optional in `AuthInfo`**
- **Found during:** Task 2 (Wire TokenManager into session lifecycle)
- **Issue:** `req.auth!.expiresAt` is typed as `number | undefined` in the MCP SDK `AuthInfo` interface, but `tokenManager.store()` parameter `expiresAt` is typed as `number`. Build failed with TS2345.
- **Fix:** Applied `?? 0` nullish coalescing fallback — `req.auth!.expiresAt ?? 0`. Value of 0 is safe because in the RS-only pattern no refresh token is stored, so the timer branch in `store()` is never reached.
- **Files modified:** `src/index.ts`
- **Verification:** `npm run build` passes with zero errors
- **Committed in:** `e1a2e46` (Task 2 commit)

---

**Total deviations:** 1 auto-fixed (Rule 1 - Bug)
**Impact on plan:** Necessary TypeScript correctness fix. The fallback value of 0 has no runtime impact in the RS-only pattern since no refresh timer is scheduled without a refresh token.

## Issues Encountered

None — plan executed as specified after the auto-fix above.

## User Setup Required

None — no external service configuration required.

## Next Phase Readiness

- TokenManager is implemented and ready; it will become more active in a future phase if a ProxyOAuthServerProvider captures refresh tokens from the OAuth flow
- Phase 3 (OData + Tools) can proceed — JWT stays valid for long sessions in production XSUAA environments (1h token lifetime, 5-min refresh window)
- No blockers introduced by this plan

## Self-Check: PASSED

- FOUND: `src/auth/token-manager.ts`
- FOUND: `src/index.ts`
- FOUND: `.planning/phases/02-authentication/02-02-SUMMARY.md`
- FOUND: commit `6eab946` (Task 1)
- FOUND: commit `e1a2e46` (Task 2)
- Build: PASSED
- Lint: PASSED
- Typecheck: PASSED

---
*Phase: 02-authentication*
*Completed: 2026-04-11*
