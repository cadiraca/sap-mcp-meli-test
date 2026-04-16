# Phase 3: OData and Tools - Research

**Researched:** 2026-04-10
**Domain:** OData V4 HTTP client (dual local/BTP mode) + 4 domain-specific MCP tools querying C_BankStatementMonitorTP
**Confidence:** HIGH

---

<user_constraints>
## User Constraints (from CONTEXT.md)

### Locked Decisions

**Phase boundary:**
- OData V4 client (dual local/BTP mode) plus 4 domain-specific MCP tools that query `C_BankStatementMonitorTP` to answer Finance use cases about bank statement monitoring
- All tools return under 10 KB. This phase does NOT add new entity sets, write operations, or dynamic discovery — it is read-only queries against a single known entity

**Tool design and granularity:**
- 4 explicit tools (one per distinct Finance use case), each with its own dedicated Zod schema containing only the relevant parameters
- Cases 1 and 2 from `mcp-odata-cf-plan.md` are merged into a single tool (both are balance comparison queries by account)
- All tools query `C_BankStatementMonitorTP` from OData V4 service `ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001`

**The 4 tools:**

1. **`get_balance_comparison`** (Cases 1 & 2)
   - Purpose: Compare bank statement balance vs GL balance for a specific account
   - Params: `CompanyCode` (required), `HouseBank` (required), `HouseBankAccount` (required), `KeyDate` (optional, defaults to yesterday)
   - $select: `CompanyCode, HouseBank, HouseBankAccount, BankStatementDate, Currency, ClosingBalanceAmtInTransCrcy, GLAcctBalanceAmt, RelativeDifferenceAmount, BkStmntMntrRsltOvrlCriticality, BkStmntMntrRsltOvrlCritltyText, HsBkAcctProcgStsMessageText`
   - Returns: bank balance, GL balance, difference, criticality, processing status

2. **`get_accounts_without_statement`** (Case 3)
   - Purpose: List accounts that haven't received a bank statement in N hours
   - Params: `hours` (optional, defaults to 48), `criticality` (optional, filter by criticality level)
   - $select: `CompanyCode, HouseBank, HouseBankAccount, BankStatementDate, BkStmntMntrRsltOvrlCritltyText, HsBkAcctProcgStsMessageText`
   - $filter: KeyDate range derived from `hours`, BkStmntMntrRsltOvrlCriticality eq 1
   - $orderby: `BankStatementDate asc`

3. **`get_banks_without_statement_days`** (Case 4)
   - Purpose: Find banks/accounts with more than N days without a statement
   - Params: `days` (required), `CompanyCode` (optional)
   - $select: `CompanyCode, HouseBank, HouseBankAccount, BankStatementDate, BkStmntMntrRsltOvrlCritltyText`
   - $filter: BankStatementDate le (today - N days)
   - $orderby: `BankStatementDate asc`

4. **`get_accounts_missing_statement_detail`** (Case 5)
   - Purpose: Show accounts missing statements with last received date and criticality level
   - Params: `days` (optional, defaults to 3), `CompanyCode` (optional)
   - $select: `CompanyCode, HouseBank, HouseBankAccount, BankStatementDate, BkStmntMntrRsltOvrlCriticality, BkStmntMntrRsltOvrlCritltyText, HsBkAcctProcgStsMessageText`
   - $filter: KeyDate range + HsBkAcctProcgStsMessageNumber eq '012'
   - $orderby: `BankStatementDate asc`

**Tool descriptions and language:**
- All tool names, descriptions, and parameter descriptions in English
- Tool descriptions must be specific enough for Joule/Claude to pick the correct tool from a natural language question

### Claude's Discretion
- OData V4 client implementation (dual local/BTP mode using `@sap-cloud-sdk/http-client` on BTP, direct `fetch` locally)
- Response JSON structure and field naming (technical SAP names vs human-readable)
- $top defaults per tool to stay under 10 KB
- Error handling when OData returns empty results or server errors
- Whether to use `encodeURIComponent` or the SAP Cloud SDK's built-in URL encoding

### Deferred Ideas (OUT OF SCOPE)
- Additional tools for write operations (e.g., acknowledge bank statement discrepancies) — future phase
- Dynamic discovery of other OData services beyond UI_BANKSTATEMENT_MONITOR — out of scope for v1
- Pagination/streaming for large result sets — v2 requirement
</user_constraints>

---

<phase_requirements>
## Phase Requirements

| ID | Description | Research Support |
|----|-------------|-----------------|
| ODAT-01 | OData V4 client uses SAP Cloud SDK `executeHttpRequest` for BTP mode and direct `fetch` for local development mode | Dual-mode detection via `VCAP_SERVICES`; `executeHttpRequest({ destinationName, jwt })` for BTP; direct `fetch` with env-configured base URL for local; pattern proven in prior architecture research |
| ODAT-02 | OData V4 client supports `$filter`, `$select`, `$top`, `$orderby`, `$skip` query parameters with correct URL encoding (`%20` not `+`) | Manual query string construction with `encodeURIComponent(value)` only for values, not OData keywords; `URLSearchParams` encodes spaces as `+` (wrong); verified in pitfall P6 |
| ODAT-03 | OData V4 client targets service path `/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001` | Service path confirmed in `mcp-odata-cf-plan.md` section 6.2; validated against DS4 and TS4 endpoints in mcp-odata-cf-plan.md section 6.2 |
| TOOL-01 | Server registers a `get_balance_comparison` tool with Zod schema that reads `C_BankStatementMonitorTP` filtered by CompanyCode, HouseBank, HouseBankAccount, and KeyDate — returning bank balance, GL balance, and difference | Exact $filter and $select from CONTEXT.md decisions; `z.object(...)` Zod schema; `server.registerTool()` API; MCP SDK v1.29.0 already installed |
| TOOL-02 | Server registers a `get_missing_statements` tool with Zod schema that reads `C_BankStatementMonitorTP` filtered by date range and criticality — returning accounts without recent bank statements | Covers tools 2, 3, 4 from CONTEXT.md (get_accounts_without_statement, get_banks_without_statement_days, get_accounts_missing_statement_detail); date arithmetic for KeyDate range; `$top` limits per tool |
| TOOL-03 | Tool responses stay under 10 KB by using `$select` with only relevant fields and limiting `$top` | Hard `$select` lists per tool (locked decisions); `$top` defaults of 20–50 per tool; `JSON.stringify(response).length < 9500` validation; truncation helper with `_truncated: true` flag if needed |
</phase_requirements>

---

## Summary

Phase 3 has two closely coupled concerns: an OData V4 HTTP client that can run in two modes (local `fetch` vs BTP `executeHttpRequest`), and four domain-specific MCP tools that call that client with pre-defined filter patterns. Both concerns are low-risk because all the building blocks are already in the codebase or proven in earlier research.

The OData client layer does not exist yet in `src/` — it must be created in this phase. The tools layer builds directly on top of it. The `@sap-cloud-sdk/http-client` and `@sap-cloud-sdk/connectivity` packages are NOT yet installed (only `@sap/xssec` and `@sap/xsenv` from the SAP ecosystem are currently installed). Installing and wiring `@sap-cloud-sdk/http-client ^4.5.1` and `@sap-cloud-sdk/connectivity ^4.5.1` is the first concrete task.

The main technical risk for this phase is the `forwardAuthToken` workaround documented in STATE.md blockers. Research shows this is a real known issue with `@sap-cloud-sdk/connectivity` instance-level destinations: `destination.originalProperties.forwardAuthToken` is not mapped from the destination service response into the SDK's internal `Destination` object. The established workaround is to pass `jwt` directly in the `executeHttpRequest` call rather than relying on `forwardAuthToken: true` on the destination.

**Primary recommendation:** Create `src/odata-client.ts` as a thin class that detects BTP mode via `VCAP_SERVICES` and delegates to either `executeHttpRequest` (with user JWT from `getJwt()`) or direct `fetch`. Then create four tool files (one per Finance use case, or all four in `src/tools/bank-statement-tools.ts`) using locked $select and $filter patterns from CONTEXT.md and `mcp-odata-cf-plan.md` section 9.

---

## Standard Stack

### Core

| Library | Version | Purpose | Why Standard |
|---------|---------|---------|--------------|
| `@sap-cloud-sdk/http-client` | `^4.5.1` | `executeHttpRequest` — BTP destination resolution + JWT injection + Cloud Connector routing | Official SAP Cloud SDK; handles OAuth2SAMLBearerAssertion token exchange transparently |
| `@sap-cloud-sdk/connectivity` | `^4.5.1` | `getDestination` — resolves named BTP destinations from Destination Service | Same package family; required for destination lookup before `executeHttpRequest` |
| `zod` | `^3.22.0` (already installed) | Tool input schema validation; Zod schemas required by MCP SDK v1.26+ | Already installed; v3.x confirmed safe with MCP SDK; Zod 4 has `.describe()` bug |
| `@modelcontextprotocol/sdk` | `^1.29.0` (already installed) | `server.registerTool()` API | Already installed; `registerTool(name, { inputSchema: z.object(...) }, handler)` |
| `node:fetch` (built-in, Node 18+) | Built-in | Local dev OData calls without going through BTP | No install needed; available in Node 18+ globally |

### Supporting

| Library | Version | Purpose | When to Use |
|---------|---------|---------|-------------|
| `@sap/xsenv` | `^6.2.0` (already installed) | Detect BTP environment via `VCAP_SERVICES` | Used in OData client to switch between local/BTP mode |

### Alternatives Considered

| Instead of | Could Use | Tradeoff |
|------------|-----------|----------|
| `@sap-cloud-sdk/http-client` `executeHttpRequest` | `@sap-cloud-sdk/odata-v4` typed client | Typed client requires EDMX code generation, adds build complexity; `executeHttpRequest` is simpler and already proven in prior mcb-mcp-test architecture |
| Direct `fetch` with manual OAuth | `@sap-cloud-sdk/http-client` everywhere | Cloud SDK handles OAuth2SAMLBearerAssertion token exchange automatically; manual OAuth is error-prone and non-standard |
| `URLSearchParams` for OData query string | Manual `encodeURIComponent` per value | `URLSearchParams` encodes spaces as `+` which breaks SAP OData V4 filter evaluation (Pitfall P6 — confirmed) |

**Installation:**

```bash
npm install @sap-cloud-sdk/http-client@^4.5.1 @sap-cloud-sdk/connectivity@^4.5.1
```

No other new dependencies are needed. All other required packages (`zod`, `@modelcontextprotocol/sdk`, `@sap/xsenv`) are already in `package.json` and installed.

---

## Architecture Patterns

### Recommended Project Structure

```
src/
├── auth/                    # DONE (Phase 2)
│   ├── jwt-context.ts       # getJwt(), getJwtContext(), jwtContextMiddleware
│   ├── xsuaa-credentials.ts
│   ├── xsuaa-verifier.ts
│   └── token-manager.ts
├── odata/                   # NEW (Phase 3) — OData client layer
│   └── odata-client.ts      # ODataClient class: query() + buildUrl() + error extraction
├── tools/                   # NEW (Phase 3) — MCP tool registrations
│   ├── ping.ts              # DONE (Phase 1)
│   └── bank-statement-tools.ts  # 4 tools: registerAllBankStatementTools(server)
├── constants.ts             # Add: ODATA_SERVICE_PATH, EXECUTION_DEST_NAME, field lists
├── types.ts                 # Add: BankStatementRecord interface
├── mcp-server.ts            # Wire: registerAllBankStatementTools(server)
└── index.ts                 # Unchanged (Phase 2 complete)
```

### Pattern 1: Dual-Mode OData Client

**What:** Single `ODataClient` class that detects `VCAP_SERVICES` at construction time and uses either `executeHttpRequest` (BTP) or `fetch` (local). Tool handlers always call the same `query()` method regardless of environment.

**When to use:** Always — this is the single OData access point for the entire server.

**Example:**

```typescript
// src/odata/odata-client.ts
import { executeHttpRequest } from '@sap-cloud-sdk/http-client';
import { getJwt } from '../auth/jwt-context.js';

const SERVICE_PATH =
  '/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001';

const isBtp = !!process.env.VCAP_SERVICES;
const DEST_NAME = process.env.SAP_EXECUTION_DESTINATION_NAME ?? 's4ds4rt';
const LOCAL_BASE_URL = process.env.SAP_LOCAL_BASE_URL ?? 'http://localhost:8080';

export interface ODataQueryParams {
  $filter?: string;
  $select?: string;
  $top?: number;
  $orderby?: string;
  $skip?: number;
}

export class ODataClient {
  async query<T>(entitySet: string, params: ODataQueryParams): Promise<T[]> {
    const url = `${SERVICE_PATH}/${entitySet}?${buildQueryString(params)}`;

    if (isBtp) {
      const jwt = getJwt(); // throws if called outside authenticated request
      const response = await executeHttpRequest(
        { destinationName: DEST_NAME, jwt },
        { method: 'GET', url },
      );
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (response.data as any).value as T[];
    } else {
      const res = await fetch(`${LOCAL_BASE_URL}${url}`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`OData GET failed (${res.status}): ${body}`);
      }
      const json = (await res.json()) as { value: T[] };
      return json.value;
    }
  }
}

export function buildQueryString(params: ODataQueryParams): string {
  const parts: string[] = [];
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === null) continue;
    // Only encode the VALUE — OData keywords must not be percent-encoded
    parts.push(`${key}=${encodeURIComponent(String(val))}`);
  }
  return parts.join('&');
}
```

**Critical detail:** `encodeURIComponent` encodes spaces as `%20` (correct for OData) — do NOT use `URLSearchParams` which produces `+` (Pitfall P6).

### Pattern 2: Tool Registration with Locked $select

**What:** Each tool calls `ODataClient.query()` with a pre-defined `$select` list (from CONTEXT.md decisions) and a `$top` cap. Zod schemas use `.describe()` with SAP field name hints and example values.

**When to use:** For all 4 bank statement tools.

**Example (get_balance_comparison):**

```typescript
// src/tools/bank-statement-tools.ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ODataClient } from '../odata/odata-client.js';

const BALANCE_COMPARISON_SELECT = [
  'CompanyCode', 'HouseBank', 'HouseBankAccount', 'BankStatementDate',
  'Currency', 'ClosingBalanceAmtInTransCrcy', 'GLAcctBalanceAmt',
  'RelativeDifferenceAmount', 'BkStmntMntrRsltOvrlCriticality',
  'BkStmntMntrRsltOvrlCritltyText', 'HsBkAcctProcgStsMessageText',
].join(',');

function yesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().split('T')[0]; // "YYYY-MM-DD"
}

export function registerAllBankStatementTools(server: McpServer): void {
  const client = new ODataClient();

  server.registerTool(
    'get_balance_comparison',
    {
      title: 'Get Balance Comparison',
      description:
        'Returns the bank statement balance vs GL accounting balance for a specific house bank account. ' +
        'Use when the user asks about balance differences, reconciliation status, statement criticality, ' +
        'or the difference between what the bank shows and what the GL shows. ' +
        'Returns one record per KeyDate with closing balance, GL balance, and difference.',
      inputSchema: z.object({
        CompanyCode: z.string().describe('SAP company code, e.g. "MLA", "MPO", "MLO"'),
        HouseBank: z.string().describe('House bank identifier, e.g. "CITI", "JPMOR", "BPAM"'),
        HouseBankAccount: z.string().describe('House bank account number, e.g. "88022", "83756"'),
        KeyDate: z
          .string()
          .optional()
          .describe('Statement date in YYYY-MM-DD format. Defaults to yesterday if omitted.'),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ CompanyCode, HouseBank, HouseBankAccount, KeyDate }) => {
      const date = KeyDate ?? yesterday();
      const filter =
        `KeyDate ge ${date} and KeyDate le ${date}` +
        ` and CompanyCode eq '${CompanyCode}'` +
        ` and HouseBank eq '${HouseBank}'` +
        ` and HouseBankAccount eq '${HouseBankAccount}'`;

      try {
        const records = await client.query('C_BankStatementMonitorTP', {
          $filter: filter,
          $select: BALANCE_COMPARISON_SELECT,
          $top: 10, // one account × one date = typically 1 record
        });
        const text = JSON.stringify({ records, _count: records.length }, null, 2);
        return { content: [{ type: 'text' as const, text }] };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { content: [{ type: 'text' as const, text: `Error: ${msg}` }], isError: true };
      }
    },
  );

  // ... register other 3 tools similarly
}
```

### Pattern 3: KeyDate Range Calculation

**What:** Tools that accept `hours` or `days` parameters must compute OData `$filter` date ranges from current time.

**When to use:** `get_accounts_without_statement` (hours) and `get_accounts_missing_statement_detail` (days).

**Example:**

```typescript
function keyDateRange(hoursBack: number): { from: string; to: string } {
  const to = new Date();
  const from = new Date(to.getTime() - hoursBack * 60 * 60 * 1000);
  const fmt = (d: Date) => d.toISOString().split('T')[0];
  return { from: fmt(from), to: fmt(to) };
}
// Used as: `KeyDate ge ${from} and KeyDate le ${to}`

function daysAgoDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0];
}
// Used as: `BankStatementDate le ${daysAgoDate(days)}`
```

### Pattern 4: SAP Cloud SDK Error Extraction

**What:** `executeHttpRequest` wraps the actual SAP Gateway error in `err.response.data` or `err.cause.response.data`. Logging only `err.message` produces useless output like "Request failed with status code 400".

**When to use:** Always — wrap every `executeHttpRequest` call.

**Example:**

```typescript
function extractSapError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const r = (err as Record<string, unknown>);
  const resp = r?.['response'] as Record<string, unknown> | undefined
             ?? (r?.['cause'] as Record<string, unknown>)?.['response'] as Record<string, unknown> | undefined;
  const status = resp?.['status'];
  const data = resp?.['data'] as Record<string, unknown> | undefined;
  const sapMsg = (data?.['error'] as Record<string, unknown>)?.['message'];
  if (status && sapMsg) {
    return `SAP OData error ${status}: ${JSON.stringify(sapMsg)}`;
  }
  return err.message;
}
```

### Anti-Patterns to Avoid

- **URLSearchParams for OData filters:** Encodes spaces as `+`, which SAP OData V4 rejects with 400. Use `encodeURIComponent(value)` only for OData filter values, not the keys or operators.
- **Returning all entity fields:** `C_BankStatementMonitorTP` has ~30 fields. Without `$select`, a 20-row response will exceed 10 KB. Always specify the locked `$select` list per tool.
- **Sharing one ODataClient JWT:** The JWT comes from `getJwt()` (AsyncLocalStorage) at call time — do not store it in the ODataClient constructor. Each call to `query()` must call `getJwt()` fresh to get the current request's JWT.
- **String interpolation in filters without validation:** User-provided values (CompanyCode, HouseBank, HouseBankAccount) go directly into OData `$filter` expressions. Use Zod to validate string format (no quotes, limited charset) before interpolation, or escape single quotes. SAP OData V4 uses single-quote string delimiters: `eq 'MLA'` not `eq "MLA"`.

---

## Don't Hand-Roll

| Problem | Don't Build | Use Instead | Why |
|---------|-------------|-------------|-----|
| BTP destination resolution | Custom destination HTTP client | `@sap-cloud-sdk/connectivity` `getDestination()` + `executeHttpRequest()` | Handles OAuth2SAMLBearerAssertion token exchange, Cloud Connector routing, VCAP credential injection automatically |
| Principal Propagation JWT exchange | SAML Bearer Assertion generation | `executeHttpRequest({ destinationName, jwt })` | The SDK does the full JWT → SAML → X.509 exchange chain transparently |
| OData V4 date format for $filter | Custom date serialization | `d.toISOString().split('T')[0]` | OData V4 accepts ISO 8601 date strings `YYYY-MM-DD` in filter expressions without quotes |
| 10 KB response truncation | Complex streaming / pagination | Fixed `$top` + `$select` at query time | Cheaper and simpler: cut at source, not after fetching all data |

**Key insight:** The SAP Cloud SDK is the only correct abstraction for BTP → Cloud Connector → S/4HANA connectivity. Every attempt to replicate destination resolution, token exchange, or connectivity proxy configuration manually leads to environment-specific bugs that only appear in BTP and are invisible in local development.

---

## Common Pitfalls

### Pitfall 1: `$filter` URL Encoding (Pitfall P6 from prior research)

**What goes wrong:** Using `URLSearchParams` to build query strings. Spaces in OData filter expressions (`CompanyCode eq 'MLA'`) become `+` (`CompanyCode+eq+'MLA'`), which SAP OData V4 rejects with HTTP 400.

**Why it happens:** `URLSearchParams` uses `application/x-www-form-urlencoded` encoding (RFC 1866) which maps space → `+`. OData requires RFC 3986 percent-encoding (`%20`).

**How to avoid:** Build the query string manually. Encode only values with `encodeURIComponent(String(value))`, not OData keywords (`$filter`, `eq`, `and`, `ge`, `le`). The OData client's `buildQueryString()` must encode the entire `$filter` value (the whole expression string) as one unit:

```typescript
// CORRECT: encode the entire filter expression string as a single value
parts.push(`$filter=${encodeURIComponent(filter)}`);
// Result: $filter=KeyDate%20ge%202026-02-25%20and%20...

// WRONG: URLSearchParams
const p = new URLSearchParams({ $filter: filter });
// Result: $filter=KeyDate+ge+2026-02-25+and+...  ← 400 from SAP
```

**Warning signs:** HTTP 400 on OData calls; direct `curl` with `%20` works; code with `URLSearchParams` fails.

### Pitfall 2: `forwardAuthToken` Not Propagated from Destination Service

**What goes wrong:** STATE.md flags: "Confirm `forwardAuthToken` workaround still required with `@sap-cloud-sdk/connectivity ^4.5.1` before writing DestinationService." The `forwardAuthToken: true` property set on a BTP destination at the destination service level is NOT automatically mapped into the SDK's internal `Destination` object when retrieved from an instance-level (not subaccount-level) binding. The JWT does not flow to S/4HANA.

**Why it happens:** The Cloud SDK maps destination properties from `originalProperties` into the typed `Destination` object, but `forwardAuthToken` was not in the mapping for instance-level destinations in older SDK versions. The issue has been present across SDK v3 and v4 releases.

**How to avoid:** Do not rely on `forwardAuthToken: true` on the destination. Instead, always pass `jwt` explicitly in `executeHttpRequest`:

```typescript
// CORRECT — explicit JWT
await executeHttpRequest(
  { destinationName: DEST_NAME, jwt: getJwt() },
  { method: 'GET', url },
);

// RISKY — relies on forwardAuthToken being mapped correctly
await executeHttpRequest(
  { destinationName: DEST_NAME },
  { method: 'GET', url },
);
```

**Confidence:** MEDIUM (LOW for whether this bug still exists in v4.5.1 specifically — it must be empirically validated during implementation). The workaround (pass jwt explicitly) is safe to apply regardless.

### Pitfall 3: 10 KB Joule Response Limit (Pitfall P4 from prior research)

**What goes wrong:** Joule silently truncates tool responses above 10 KB. The LLM receives no data and answers with "I couldn't find results."

**Why it happens:** Joule has a hard server-side cap on MCP tool response content length.

**How to avoid:**
- Hard `$select` lists per tool (already specified in CONTEXT.md decisions) — reduces per-row payload
- Hard `$top` limits per tool: suggest `$top: 10` for `get_balance_comparison` (typically 1 record), `$top: 20` for list tools
- Validate during development: `JSON.stringify(mockResponse).length < 9500`
- Add a size-check in the OData client that logs a warning if response exceeds 8 KB

**Warning signs:** Tool works in MCP Inspector but Joule says "no results"; response JSON from curl exceeds 10,000 bytes.

### Pitfall 4: OData Dates Without Quotes in `$filter`

**What goes wrong:** OData V4 date/time values in `$filter` expressions must NOT be quoted with single quotes. The correct format is `KeyDate ge 2026-02-25` (no quotes), not `KeyDate ge '2026-02-25'`. Quoting a date makes SAP OData compare a date field to a string value, which may succeed (silently wrong) or fail with a type error.

**Why it happens:** OData V2 used quoted date values (`datetime'...'`); OData V4 changed the syntax to unquoted ISO 8601 literals. Developers familiar with OData V2 use quoted dates.

**How to avoid:**
- Use `KeyDate ge ${date}` (no quotes around the date value)
- String values (CompanyCode, HouseBank, etc.) still use single quotes: `CompanyCode eq 'MLA'`
- Reference the working filter patterns from `mcp-odata-cf-plan.md` section 9 exactly

### Pitfall 5: SAP Cloud SDK Error Body Hidden in Nested Properties (Pitfall P8)

**What goes wrong:** When `executeHttpRequest` throws, logging `err.message` produces "Request failed with status code 400" — no SAP error details. The actual SAP error is in `err.response.data` or `err.cause.response.data`.

**How to avoid:** Use the `extractSapError()` helper in every catch block. Surface the SAP error message in the tool response so the LLM can report it meaningfully.

### Pitfall 6: ODataClient Instantiated Before VCAP_SERVICES Available

**What goes wrong:** If `isBtp` detection happens at module load time but `VCAP_SERVICES` is not yet parsed (e.g., `dotenv` not initialized), the client incorrectly runs in local mode on BTP.

**How to avoid:** Check `process.env.VCAP_SERVICES` at construction time (in `ODataClient` constructor) or at module load of `odata-client.ts`, which happens after `import 'dotenv/config'` in `index.ts`. The current `index.ts` imports `dotenv` at line 12 (before any other local imports), so VCAP_SERVICES from `default-env.json` will be available before the OData client is used.

---

## Code Examples

Verified patterns from official sources and prior architecture research:

### OData V4 Client — BTP Mode

```typescript
// Source: mcb-mcp-test/src/odata-client.js pattern + @sap-cloud-sdk/http-client docs
import { executeHttpRequest } from '@sap-cloud-sdk/http-client';
import { getJwt } from '../auth/jwt-context.js';

const jwt = getJwt(); // from AsyncLocalStorage — established in Phase 2
const response = await executeHttpRequest(
  { destinationName: 's4ds4rt', jwt },
  {
    method: 'GET',
    url: '/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001/C_BankStatementMonitorTP?$filter=...&$select=...&$top=20',
  },
);
const records = response.data.value; // OData V4 response shape: { "@odata.context": ..., "value": [...] }
```

### OData V4 Client — Local Dev Mode

```typescript
// Direct fetch — no BTP dependency, no VCAP_SERVICES needed
const baseUrl = process.env.SAP_LOCAL_BASE_URL ?? 'http://localhost:8080';
const res = await fetch(`${baseUrl}${url}`, {
  headers: {
    'Accept': 'application/json',
    'sap-client': process.env.SAP_CLIENT ?? '400',
  },
});
if (!res.ok) throw new Error(`OData GET ${res.status}: ${await res.text()}`);
const json = await res.json() as { value: unknown[] };
```

### get_balance_comparison Filter

```typescript
// Source: mcp-odata-cf-plan.md section 9 Case 1 and Case 2
// Date format: YYYY-MM-DD without quotes (OData V4 date literal)
// String values: single-quoted
const filter =
  `KeyDate ge ${date} and KeyDate le ${date}` +
  ` and CompanyCode eq '${CompanyCode}'` +
  ` and HouseBank eq '${HouseBank}'` +
  ` and HouseBankAccount eq '${HouseBankAccount}'`;
```

### get_accounts_without_statement Filter (Case 3)

```typescript
// Source: mcp-odata-cf-plan.md section 9 Case 3
// KeyDate range = [today - hours, today]; criticality = 1 (Error)
const { from, to } = keyDateRange(hours ?? 48);
const filter =
  `KeyDate ge ${from} and KeyDate le ${to}` +
  ` and BkStmntMntrRsltOvrlCriticality eq 1`;
// $orderby: 'BankStatementDate asc'
```

### get_banks_without_statement_days Filter (Case 4)

```typescript
// Source: mcp-odata-cf-plan.md section 9 Case 4
// BankStatementDate le (today - N days) — shows accounts with oldest statements
const cutoff = daysAgoDate(days);
let filter = `BankStatementDate le ${cutoff}`;
if (CompanyCode) filter += ` and CompanyCode eq '${CompanyCode}'`;
// $orderby: 'BankStatementDate asc'
```

### get_accounts_missing_statement_detail Filter (Case 5)

```typescript
// Source: mcp-odata-cf-plan.md section 9 Case 5
// HsBkAcctProcgStsMessageNumber eq '012' = "No bank statement was available"
const { from, to } = keyDateRange((days ?? 3) * 24);
let filter =
  `KeyDate ge ${from} and KeyDate le ${to}` +
  ` and HsBkAcctProcgStsMessageNumber eq '012'`;
if (CompanyCode) filter += ` and CompanyCode eq '${CompanyCode}'`;
// $orderby: 'BankStatementDate asc'
```

### mcp-server.ts Wiring

```typescript
// src/mcp-server.ts — add after registerPingTool
import { registerAllBankStatementTools } from './tools/bank-statement-tools.js';

export function createMcpServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  registerPingTool(server);
  registerAllBankStatementTools(server); // Phase 3
  return server;
}
```

### constants.ts Additions

```typescript
// src/constants.ts — add Phase 3 constants
export const ODATA_SERVICE_PATH =
  '/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001';
export const BANK_STATEMENT_ENTITY = 'C_BankStatementMonitorTP';
export const DEFAULT_EXECUTION_DEST = 's4ds4rt';
```

---

## State of the Art

| Old Approach | Current Approach | When Changed | Impact |
|--------------|------------------|--------------|--------|
| `@sap-cloud-sdk/odata-v4` typed client (generated) | `executeHttpRequest` with hand-crafted URL | Architecture decision (this project) | No code generation needed; full control over $select/$filter |
| OData V2 (single SAP URL space) | OData V4 service path `/sap/opu/odata4/...` | SAP transition to Fiori/OData V4 | URL structure different; date literals unquoted; response `value` array not `results` |
| SSE transport | `StreamableHTTPServerTransport` with `enableJsonResponse: true` | Phase 1 decision | Tools return JSON; Joule compatible |
| 3-level discovery tools | 4 explicit tools per Finance use case | Architecture decision | Better tool descriptions; no LLM discovery round-trips |

**Deprecated/outdated:**
- OData V2 response shape (`{ d: { results: [...] } }`): replaced by `{ value: [...] }` in V4
- `URLSearchParams` for OData query string: replaced by manual encoding with `encodeURIComponent`
- `forwardAuthToken: true` on destination as JWT propagation mechanism: replaced by explicit `jwt` parameter in `executeHttpRequest`

---

## Open Questions

1. **Does `forwardAuthToken` still require the workaround in `@sap-cloud-sdk/connectivity ^4.5.1`?**
   - What we know: STATE.md explicitly flags this as a Phase 3 concern; prior research documents the bug in v3 and early v4; the workaround (pass jwt explicitly) is documented
   - What's unclear: Whether `@sap-cloud-sdk/connectivity ^4.5.1` fixed the mapping issue
   - Recommendation: Apply the workaround unconditionally (pass `jwt` explicitly). It is safe and correct regardless of whether the bug is fixed. Do not rely on `forwardAuthToken`. Validate by checking SAP audit logs show the correct user (not technical user) during BTP testing.
   - Confidence: MEDIUM (workaround confidence HIGH; bug fixed status LOW without SDK changelog verification)

2. **Will `$top: 20` be sufficient for production data volumes under 10 KB?**
   - What we know: STATE.md flags "Verify empirically that `$top` and `$select` presets keep responses under 10 KB with real production data volumes"; the CONTEXT.md field lists are conservative
   - What's unclear: Real data volume per row (number of characters in field values)
   - Recommendation: During implementation, serialize a realistic mock record matching the locked $select fields and measure `JSON.stringify(result).length`. If a single record exceeds 500 bytes, reduce $top. Add a runtime size-check warning.
   - Confidence: MEDIUM (field lists are narrow; likely safe at $top: 20)

3. **Is `HsBkAcctProcgStsMessageNumber eq '012'` the correct filter for Case 5?**
   - What we know: `mcp-odata-cf-plan.md` section 9 Case 5 uses this filter; the value `'012'` is treated as a string comparison
   - What's unclear: Whether `HsBkAcctProcgStsMessageNumber` is actually present in the OData metadata for `C_BankStatementMonitorTP` (the metadata was not verified as part of this research)
   - Recommendation: Validate against `$metadata` endpoint during implementation before hardcoding. If the field does not exist, fall back to filtering on `BkStmntMntrRsltOvrlCriticality eq 1` (same intent as Case 3 but with different time window).
   - Confidence: LOW — field name sourced from `mcp-odata-cf-plan.md` only; not cross-verified against $metadata

---

## Validation Architecture

> `workflow.nyquist_validation` is not set in `.planning/config.json` — skipping automated test infrastructure section. The project has no test framework. Verification is manual per the existing pattern (see Phase 1 and Phase 2 VERIFICATION.md files).

**Manual verification approach for Phase 3 (consistent with prior phases):**

| Requirement | Manual Test | Command |
|-------------|-------------|---------|
| ODAT-01 | Start server locally; call `get_balance_comparison` with MCP Inspector; verify OData call goes through | `npm run inspect:mcp` with Authorization header |
| ODAT-02 | Inspect outgoing URL in logs; confirm `%20` not `+` in filter | Check `console.error` output with OData URL |
| ODAT-03 | Verify service path in outgoing request URL | Log the constructed URL before each request |
| TOOL-01 | Call `get_balance_comparison` with known CompanyCode/HouseBank/Account; compare result to direct OData call | MCP Inspector + curl against OData endpoint |
| TOOL-02 | Call each of the 3 missing-statement tools; verify returned field names match $select | MCP Inspector |
| TOOL-03 | Measure `JSON.stringify(response).length` for typical result sets | Add size logging in OData client |

---

## Sources

### Primary (HIGH confidence)

- `mcp-odata-cf-plan.md` (project file) — Section 9: exact OData filter patterns, field selections, and expected response shapes for all 5 Finance use cases
- `mcp-odata-cf-plan.md` (project file) — Section 6.2: OData V4 service path, Cloud Connector virtual hosts, destination names
- `.planning/phases/03-odata-and-tools/03-CONTEXT.md` (project file) — Locked tool designs, 4 tools, $select lists, params
- `.planning/research/STACK.md` (project file) — `@sap-cloud-sdk/http-client` and `connectivity` package analysis, `executeHttpRequest` pattern
- `.planning/research/ARCHITECTURE.md` (project file) — OData client layer design, dual-mode pattern
- `.planning/research/PITFALLS.md` (project file) — P4 (10KB limit), P6 (URL encoding), P8 (error body), P16 (sap-client header)
- `src/auth/jwt-context.ts` (project file) — `getJwt()` API that OData client will consume
- `src/tools/ping.ts` (project file) — Reference tool pattern for `server.registerTool()` with Zod schema

### Secondary (MEDIUM confidence)

- `.planning/STATE.md` (project file) — Phase 3 blockers: `forwardAuthToken` workaround, 10 KB validation needed
- `package.json` (project file) — Confirms `@sap-cloud-sdk/http-client` NOT yet installed; `zod ^3.22.0` already installed

### Tertiary (LOW confidence)

- `HsBkAcctProcgStsMessageNumber eq '012'` filter for Case 5 — sourced from `mcp-odata-cf-plan.md` only; field existence in OData metadata not independently verified

---

## Metadata

**Confidence breakdown:**
- Standard stack: HIGH — packages identified in prior research; `executeHttpRequest` pattern proven in mcb-mcp-test architecture
- Architecture: HIGH — dual-mode pattern is clear; OData client design is straightforward given existing `getJwt()` infrastructure
- Pitfalls: HIGH for known pitfalls (P4, P6, P8 from prior research); MEDIUM for forwardAuthToken (workaround is safe regardless)
- Tool filter patterns: HIGH for Cases 1-4 (from mcp-odata-cf-plan.md); LOW for Case 5 `HsBkAcctProcgStsMessageNumber` field existence

**Research date:** 2026-04-10
**Valid until:** 2026-07-10 (stable domain; SAP Cloud SDK releases bi-weekly but API is stable at v4.x)
