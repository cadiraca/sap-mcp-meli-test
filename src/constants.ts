// Shared constants for the Bank Statement Monitor MCP Server.
// Phase 3+ adds OData service path and field lists.

export const SERVER_NAME = 'bank-statement-mcp-server';
export const SERVER_VERSION = '1.0.0';
export const DEFAULT_PORT = 3000;

/**
 * Proactive JWT refresh window: refresh the token when fewer than this many seconds remain.
 * Used by TokenManager (Plan 02) but defined here as a shared constant.
 */
export const REFRESH_MARGIN_SECONDS = 300; // 5 minutes

/** OData V4 service path for UI_BANKSTATEMENT_MONITOR (ODAT-03) */
export const ODATA_SERVICE_PATH =
  '/sap/opu/odata4/sap/ui_bankstatement_monitor/srvd/sap/ui_bankstatement_monitor/0001';

/** Entity set name within the bank statement monitor service */
export const BANK_STATEMENT_ENTITY = 'C_BankStatementMonitorTP';

/** Default BTP execution destination name (DS4 dev). Overridable via SAP_EXECUTION_DESTINATION_NAME env var. */
export const DEFAULT_EXECUTION_DEST = 's4ds4rt';

/** TTL for pending authorizations and auth codes in the PKCE proxy chain (ms) */
export const AUTH_CODE_TTL_MS = 600_000; // 10 minutes
