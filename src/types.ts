// Shared TypeScript interfaces for the Bank Statement Monitor MCP Server.
// Phase 2 adds SAP XSUAA types and JWT context; Phase 3+ adds OData entity types.

export interface ServerInfo {
  name: string;
  version: string;
}

/**
 * XSUAA service binding credentials (from VCAP_SERVICES or default-env.json via @sap/xsenv).
 */
export interface XsuaaCredentials {
  clientid: string;
  clientsecret: string;
  url: string;
  xsappname: string;
  uaadomain: string;
  /** Additional fields from the binding (tenantid, tenantmode, etc.) */
  [key: string]: unknown;
}

/**
 * JWT context stored in AsyncLocalStorage for the duration of an authenticated request.
 * Accessible in tool handlers via getJwt() / getJwtContext() without parameter passing.
 */
export interface JwtContext {
  /** Raw JWT string — forwarded to SAP Cloud SDK executeHttpRequest in Phase 3 */
  jwt: string;
  /** OAuth client ID (azp / client_id claim) */
  clientId: string;
  /** Scopes granted to this token */
  scopes: string[];
  /** Token expiry in seconds since epoch (from JWT exp claim) */
  expiresAt?: number;
}

/** A single row from C_BankStatementMonitorTP OData V4 entity set. */
export interface BankStatementRecord {
  /** SAP company code (e.g. "MLA", "MPO") */
  CompanyCode: string;
  /** House bank identifier (e.g. "CITI", "JPMOR") */
  HouseBank: string;
  /** House bank account number */
  HouseBankAccount: string;
  /** Bank statement date — ISO 8601 date string */
  BankStatementDate: string;
  /** Statement key date — ISO 8601 date; filter-only, may not appear in response */
  KeyDate?: string;
  /** Currency code (e.g. "USD", "ARS") */
  Currency?: string;
  /** Bank statement closing balance in transaction currency */
  ClosingBalanceAmtInTransCrcy?: string;
  /** GL accounting balance */
  GLAcctBalanceAmt?: string;
  /** Difference between bank balance and GL balance */
  RelativeDifferenceAmount?: string;
  /** Overall criticality indicator: 1=Error, 2=Warning, 3=Success */
  BkStmntMntrRsltOvrlCriticality?: number;
  /** Human-readable overall criticality text */
  BkStmntMntrRsltOvrlCritltyText?: string;
  /** Processing status message text */
  HsBkAcctProcgStsMessageText?: string;
  /** Processing status message number ('012' = no statement received) */
  HsBkAcctProcgStsMessageNumber?: string;
}

/** OData V4 system query parameters passed to ODataClient.query() */
export interface ODataQueryParams {
  $filter?: string;
  $select?: string;
  $top?: number;
  $orderby?: string;
  $skip?: number;
}
