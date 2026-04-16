# Testing Patterns

**Analysis Date:** 2026-04-10

## Test Framework

**Status:** No automated test suite - Manual testing only

**Assertion Framework:** Not applicable (no unit test framework)

**Run Commands:**
```bash
npm run lint              # Run ESLint validation
npm run lint:fix         # Auto-fix lint issues
npm run typecheck        # TypeScript type-check without emit
npm run format           # Format with Prettier
```

No automated test runner is configured. The project uses manual functional and security testing documented in markdown files.

## Test File Organization

**Location:**
- Functional tests: `tests/functional-test-cases.md`
- Security tests: `tests/security-test-cases.md`
- Test shell scripts: `tests/run-functional-tests.sh`, `tests/run-security-tests.sh`

**Manual Testing Structure:**
- Test cases documented in Markdown with structured sections
- Each test case includes: Objective, Prerequisites, Steps, Expected Results, Validation Criteria, Result checkbox
- Shell scripts (if implemented) would orchestrate manual test execution against deployed environments

**Test Coverage Approach:**
- Functional tests cover 5 business scenarios (bank statement queries)
- Security tests cover authorization isolation and cross-company access control
- Manual tester validates responses against expected results

## Functional Test Structure

**Test Case Format:**

Each test documented with:
```markdown
## [Test Name]

**User question:** [The business query to solve]

### MCP Tool Chain

**Level 1:** discover-sap-data({ query: "..." })
**Level 2:** get-entity-metadata({ ... })
**Level 3:** execute-sap-operation({ ... })

### Expected Results

| Field | Expected Value |
|-------|----------------|
| CompanyCode | MLA |
| ...

### Result: [ ] PASS / [ ] FAIL
```

**Validation Pattern:**
- Multiple fields validated per test
- Results collected in summary table
- Manual checkbox marking for pass/fail
- Tester name and date recorded

## Test Types

**Functional Tests:**
- **Scope:** Business queries against C_BankStatementMonitorTP entity
- **Approach:** Execute 3-level tool chain and validate OData response data
- **Coverage:**
  1. Balance comparison (saldo extracto vs contable)
  2. Multi-account statement query
  3. Accounts missing statements (48h window)
  4. Banks overdue for statements (3+ days)
  5. Missing statements with metadata (message filter)

**Security Tests:**
- **Scope:** Authorization isolation and principal propagation
- **Approach:** Execute queries as different users with different SAP roles
- **Coverage:**
  1. User A sees only MLA company data
  2. User B sees only MPO company data
  3. Cross-company access denied (User A cannot access User B's data)
  4. Unauthorized users receive 403 Forbidden
  5. Audit trail recorded in SAP SM21 (security log)

**Environment-Specific Tests:**
- Tests reference specific environments: TS4 (Test), DS4 (Development), PS4 (Production)
- Date calculations relative to reference date (e.g., "today - 3 days")
- Reference data from external document: "Ejemplos Bancos" (sample bank codes and accounts)

## Mocking

**Framework:** No mocking framework configured

**Approach:** Integration testing against real SAP system
- No Jest, Vitest, or Mocha mocking capabilities
- Tests execute against deployed SAP BTP environment
- Destinations configured via `SAP_DISCOVERY_DESTINATION_NAME` and `SAP_EXECUTION_DESTINATION_NAME`

**What IS Mocked:**
- Local development uses `default-env.json` to simulate VCAP_SERVICES (BTP service bindings)
- XSUAA service gracefully degrades if not found (warns in logs, continues)
- OAuth disabled in development if XSUAA not configured

## Fixtures and Factories

**Test Data:**
- Reference data documented externally: "Ejemplos Bancos.docx" (from requirements)
- Sample company codes: MLA, MPO, MEC
- Sample bank codes: CITI, JPMOR
- Sample accounts: 88022, 83756

**Test Data Pattern:**
```
Company Code: MLA
House Bank: CITI
House Bank Account: 88022
Currency: ARS
Closing Balance: 2,691,484,451.54
GL Balance: -150,437,773,819.75
Expected Difference: -153,129,258,271.29
```

**Location:**
- Fixtures not stored in codebase
- Reference data maintained in Word document (external)
- Manual tester copies data into test case execution

## Coverage

**Requirements:** Not enforced

**What's NOT Tested Automatically:**
- Unit tests for utility functions
- Integration tests for service-to-service communication
- Error path testing (timeout, invalid credentials, network failures)
- Concurrency/race condition testing
- Performance/load testing

**What IS Tested Manually:**
- 3-level tool chain execution (discover → metadata → execute)
- Authorization isolation (principal propagation)
- Data accuracy (values match expected results)
- OData query parameter handling ($filter, $select, $orderby, $top, $skip)
- Error messages and status codes

## TypeScript Type Safety

**Validation:**
```bash
npm run typecheck        # Type-check without emitting code
```

- All source files have strict mode enabled: `"strict": true`
- No `any` types allowed by convention
- Zod schemas used for runtime validation of tool input parameters

**Example Zod Validation:**
```typescript
// From hierarchical-tool-registry.ts
inputSchema: {
    query: z.string().optional().describe("Search term..."),
    category: z.string().optional().describe("Service category filter..."),
    limit: z.number().min(1).max(50).optional().describe("Maximum results...")
}
```

## Error Testing

**Patterns:**
- No dedicated error test suite
- Error cases documented in security test cases (e.g., "User C with no roles receives 403")
- Error handler validates categorization: `ErrorHandler.categorizeError(error)` returns string

**Expected Errors:**
- 401 Unauthorized - Missing/invalid JWT token
- 403 Forbidden - User lacks SAP authorization
- 404 Not Found - Entity or service not available
- 500 Server Error - SAP system error
- Timeout - Request exceeds `REQUEST_TIMEOUT` (30s default)
- Connection - Network/destination unreachable

## Async Testing

**Pattern:** Manual verification of async flows
- OAuth callback flow: `/oauth/authorize` → login → `/oauth/callback` → token storage
- Token refresh: `TokenManager.scheduleRefresh()` waits 5 minutes before expiry
- Session creation: `getOrCreateSession()` async factory with promise handling
- Service discovery: `discoverAllServices()` fetches catalog, enriches with metadata

**No Test Framework:** Async behavior tested manually by invoking HTTP endpoints and observing responses.

## Common Test Scenarios

**Test Scenario 1: Basic Discovery**
1. Call `discover-sap-data({ query: "bank statement monitor" })`
2. Verify results include service with entity `C_BankStatementMonitorTP`
3. Confirm minimal fields returned: serviceId, serviceName, entityName

**Test Scenario 2: Metadata Retrieval**
1. Call `get-entity-metadata({ serviceId: "...", entityName: "C_BankStatementMonitorTP" })`
2. Verify response includes all properties with types
3. Confirm keys and capabilities (creatable, updatable, deletable) present

**Test Scenario 3: Data Operation with Filtering**
1. Call `execute-sap-operation({`
   - `entityName: "C_BankStatementMonitorTP"`
   - `operation: "read"`
   - `filterString: "KeyDate ge 2026-02-25 and CompanyCode eq 'MLA'"`
   - `selectString: "CompanyCode,Currency,ClosingBalanceAmtInTransCrcy"`
   - `})`
2. Verify HTTP 200 response
3. Confirm returned records match filter conditions
4. Validate only selected properties in response

**Test Scenario 4: Authorization Isolation**
1. Authenticate as User A with token for CompanyCode MLA
2. Execute same query as Test Scenario 3
3. Verify no records from other company codes returned
4. Confirm audit log (SM21) shows query execution

## Test Execution Environment

**Prerequisites:**
- SAP BTP Cloud Foundry environment deployed
- `SAP_DISCOVERY_DESTINATION_NAME` configured (technical user credentials)
- `SAP_EXECUTION_DESTINATION_NAME` configured (OAuth/JWT destination)
- MCP Server running and accessible
- Test user accounts with appropriate SAP roles

**Execution Steps:**
1. Build: `npm run build` (or `npm run build:btp` for Cloud Foundry)
2. Start: `npm run start` or deployed to Cloud Foundry
3. Authenticate (if required): Call OAuth flow or use pre-configured JWT
4. Execute test cases: Call MCP tools via HTTP or Inspector
5. Record results: Mark checkboxes in test case document
6. Archive: Save completed test case document with date/tester name

## Test Result Recording

**Format:**
```markdown
| Test | Status | Notes |
|------|--------|-------|
| Case 1 | [ ] PASS / [ ] FAIL | ... |
| Case 2 | [ ] PASS / [ ] FAIL | ... |

**Overall Result:** [ ] PASS / [ ] FAIL
**Tested by:** [Tester name]
**Date:** [Test date]
**Environment:** TS4 / DS4 / PS4
**Notes:** [Additional notes]
```

**Artifacts:**
- Completed functional-test-cases.md with checksums
- Completed security-test-cases.md with checksums
- Screenshot or log exports (if automated tests run)
- SAP audit logs extracted from SM21 (for security tests)

## Missing Test Framework Gaps

**Not Covered:**
- No unit test framework (Jest, Vitest, Mocha)
- No test data factories or builders
- No fixtures for repeated test scenarios
- No regression test suite
- No performance benchmarks
- No CI/CD integration tests
- No contract/schema testing against SAP APIs
- No isolated component testing

**Recommendation:**
Consider implementing Jest for:
1. Logger utility tests
2. Config parsing tests
3. Error handler categorization tests
4. Import/export validation
5. Service initialization tests (with mocked dependencies)

---

*Testing analysis: 2026-04-10*
