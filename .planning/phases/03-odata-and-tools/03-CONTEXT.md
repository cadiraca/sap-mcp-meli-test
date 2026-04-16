# Phase 3: OData and Tools - Context

**Gathered:** 2026-04-11
**Status:** Ready for planning

<domain>
## Phase Boundary

OData V4 client (dual local/BTP mode) plus 4 domain-specific MCP tools that query `C_BankStatementMonitorTP` to answer Finance use cases about bank statement monitoring. All tools return under 10 KB. This phase does NOT add new entity sets, write operations, or dynamic discovery — it's read-only queries against a single known entity.

</domain>

<decisions>
## Implementation Decisions

### Tool design & granularity
- **4 explicit tools** (one per distinct Finance use case), each with its own dedicated Zod schema containing only the relevant parameters
- Cases 1 and 2 from `mcp-odata-cf-plan.md` are merged into a single tool (both are balance comparison queries by account)
- All tools query `C_BankStatementMonitorTP` from OData V4 service `ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001`

### The 4 tools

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

### Tool descriptions & language
- All tool names, descriptions, and parameter descriptions in English
- Tool descriptions must be specific enough for Joule/Claude to pick the correct tool from a natural language question

### Claude's Discretion
- OData V4 client implementation (dual local/BTP mode using `@sap-cloud-sdk/http-client` on BTP, direct `fetch` locally)
- Response JSON structure and field naming (technical SAP names vs human-readable)
- $top defaults per tool to stay under 10 KB
- Error handling when OData returns empty results or server errors
- Whether to use `encodeURIComponent` or the SAP Cloud SDK's built-in URL encoding

</decisions>

<specifics>
## Specific Ideas

- Reference `mcp-odata-cf-plan.md` section 9 for the exact OData filter patterns and expected response shapes for each use case
- OData V4 service path: `/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001`
- Destinations: `s4ds4rt` (DS4 production) / `s4ts4rt` (TS4 UAT) configured in `mta.yaml` as `SAP_EXECUTION_DESTINATION_NAME`
- Principal Propagation via JWT from Phase 2's `getJwt()` — the OData client must use the user's JWT, not a technical user
- The OData requests go through Cloud Connector to on-premise S/4HANA gateway

</specifics>

<deferred>
## Deferred Ideas

- Additional tools for write operations (e.g., acknowledge bank statement discrepancies) — future phase
- Dynamic discovery of other OData services beyond UI_BANKSTATEMENT_MONITOR — out of scope for v1
- Pagination/streaming for large result sets — v2 requirement

</deferred>

---

*Phase: 03-odata-and-tools*
*Context gathered: 2026-04-11*
