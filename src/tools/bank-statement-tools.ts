/**
 * Bank Statement Monitor MCP tools.
 *
 * Registers 4 domain-specific tools against C_BankStatementMonitorTP:
 *   1. get_balance_comparison        — bank vs GL balance reconciliation for a specific account
 *   2. get_accounts_without_statement — accounts without a statement in N hours
 *   3. get_banks_without_statement_days — accounts whose last statement is older than N days
 *   4. get_accounts_missing_statement_detail — missing statements with last date and status
 *
 * All tools:
 *   - Use locked $select lists from 03-CONTEXT.md decisions to minimise response size
 *   - Cap results with $top to stay under the 10 KB Joule response limit (TOOL-03)
 *   - Use unquoted OData V4 date values in $filter (Pitfall 4 from RESEARCH.md)
 *   - Use single-quoted string values in $filter
 *   - Call ODataClient.query() which fetches the JWT fresh via getJwt() on every call
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ODataClient, extractSapError } from '../odata/odata-client.js';
import { BANK_STATEMENT_ENTITY } from '../constants.js';
import type { BankStatementRecord } from '../types.js';

// ---------------------------------------------------------------------------
// Locked $select field lists (from 03-CONTEXT.md — do not modify without updating CONTEXT.md)
// ---------------------------------------------------------------------------

const BALANCE_COMPARISON_SELECT =
  'CompanyCode,HouseBank,HouseBankAccount,BankStatementDate,Currency,' +
  'ClosingBalanceAmtInTransCrcy,GLAcctBalanceAmt,RelativeDifferenceAmount,' +
  'BkStmntMntrRsltOvrlCriticality,BkStmntMntrRsltOvrlCritltyText,HsBkAcctProcgStsMessageText';

const ACCOUNTS_WITHOUT_STMT_SELECT =
  'CompanyCode,HouseBank,HouseBankAccount,BankStatementDate,' +
  'BkStmntMntrRsltOvrlCritltyText,HsBkAcctProcgStsMessageText';

const BANKS_WITHOUT_STMT_DAYS_SELECT =
  'CompanyCode,HouseBank,HouseBankAccount,BankStatementDate,BkStmntMntrRsltOvrlCritltyText';

const MISSING_STMT_DETAIL_SELECT =
  'CompanyCode,HouseBank,HouseBankAccount,BankStatementDate,' +
  'BkStmntMntrRsltOvrlCriticality,BkStmntMntrRsltOvrlCritltyText,HsBkAcctProcgStsMessageText';

// ---------------------------------------------------------------------------
// Date helpers
// ---------------------------------------------------------------------------

/** Returns YYYY-MM-DD for yesterday (today − 1 day). */
function yesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().split('T')[0]!;
}

/**
 * Returns { from, to } ISO date strings spanning the window [now − hoursBack, now].
 * Used for $filter KeyDate ge/le queries.
 */
function keyDateRange(hoursBack: number): { from: string; to: string } {
  const now = new Date();
  const from = new Date(now.getTime() - hoursBack * 60 * 60 * 1000);
  return {
    from: from.toISOString().split('T')[0]!,
    to: now.toISOString().split('T')[0]!,
  };
}

/** Returns YYYY-MM-DD for (today − days). */
function daysAgoDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0]!;
}

// ---------------------------------------------------------------------------
// Response size enforcement (TOOL-03 — 10 KB Joule cap)
// ---------------------------------------------------------------------------

/**
 * Serialise data and enforce a byte limit.
 *
 * If the serialised length exceeds `limit`, the records array is trimmed one entry
 * at a time until it fits, and `_truncated: true` is added to the output.
 * This keeps every response safely below Joule's 10 KB hard cap.
 *
 * @param data - The response payload; must have a `records` array if truncation is needed.
 * @param limit - Maximum allowed JSON byte length (default: 9 500 — leaves ~500 B margin).
 * @returns JSON string of the (possibly truncated) payload.
 */
function enforceSize(data: unknown, limit = 9500): string {
  let json = JSON.stringify(data, null, 2);
  if (json.length <= limit) return json;

  // Attempt to trim the records array to fit within the limit.
  const mutable = data as Record<string, unknown>;
  if (!Array.isArray(mutable['records'])) {
    // Cannot trim — log warning and return as-is (best effort).
    console.warn(`[enforceSize] Response exceeds ${limit} B but has no records array to trim`);
    return json;
  }

  const records = [...(mutable['records'] as unknown[])];
  while (records.length > 0 && json.length > limit) {
    records.pop();
    json = JSON.stringify({ ...mutable, records, _truncated: true }, null, 2);
  }

  if (json.length > limit) {
    console.warn(`[enforceSize] Could not trim response to under ${limit} B`);
  }

  return json;
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

/**
 * Register all 4 bank statement domain tools with the MCP server.
 *
 * A single ODataClient instance is created here (shared across all tools in the
 * function scope). The JWT is fetched fresh inside ODataClient.query() on every
 * call — it is never cached at this level.
 *
 * @param server - The McpServer instance returned by createMcpServer().
 */
export function registerAllBankStatementTools(server: McpServer): void {
  const client = new ODataClient();

  // -------------------------------------------------------------------------
  // Tool 1: get_balance_comparison (Cases 1 & 2 — TOOL-01)
  // -------------------------------------------------------------------------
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
        HouseBankAccount: z
          .string()
          .describe('House bank account number, e.g. "88022", "83756"'),
        KeyDate: z
          .string()
          .optional()
          .describe('Statement date in YYYY-MM-DD format. Defaults to yesterday if omitted.'),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ CompanyCode, HouseBank, HouseBankAccount, KeyDate }) => {
      const date = KeyDate ?? yesterday();
      // OData V4: date values are UNQUOTED (Pitfall 4 — RESEARCH.md)
      // String values like CompanyCode use single quotes
      const $filter =
        `KeyDate ge ${date} and KeyDate le ${date}` +
        ` and CompanyCode eq '${CompanyCode}'` +
        ` and HouseBank eq '${HouseBank}'` +
        ` and HouseBankAccount eq '${HouseBankAccount}'`;

      try {
        const records = await client.query<BankStatementRecord>(BANK_STATEMENT_ENTITY, {
          $filter,
          $select: BALANCE_COMPARISON_SELECT,
          $top: 10,
        });
        return {
          content: [
            {
              type: 'text' as const,
              text: enforceSize({ records, _count: records.length }),
            },
          ],
        };
      } catch (err: unknown) {
        return {
          content: [{ type: 'text' as const, text: 'Error: ' + extractSapError(err) }],
          isError: true,
        };
      }
    },
  );

  // -------------------------------------------------------------------------
  // Tool 2: get_accounts_without_statement (Case 3 — TOOL-02)
  // -------------------------------------------------------------------------
  server.registerTool(
    'get_accounts_without_statement',
    {
      title: 'Get Accounts Without Statement',
      description:
        'Lists bank accounts that have not received a bank statement within the specified number of hours. ' +
        'Use when the user asks about missing bank statements, accounts without recent statements, ' +
        'or which accounts have not reported in. ' +
        'Defaults to 48 hours lookback with Error criticality.',
      inputSchema: z.object({
        hours: z
          .number()
          .optional()
          .describe('Number of hours to look back for missing statements. Defaults to 48.'),
        criticality: z
          .number()
          .optional()
          .describe(
            'Filter by criticality level: 1=Error, 2=Warning, 3=Success. Defaults to 1 (Error).',
          ),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ hours, criticality }) => {
      const { from, to } = keyDateRange(hours ?? 48);
      // OData V4: date values unquoted, numeric criticality unquoted
      const $filter =
        `KeyDate ge ${from} and KeyDate le ${to}` +
        ` and BkStmntMntrRsltOvrlCriticality eq ${criticality ?? 1}`;

      try {
        const records = await client.query<BankStatementRecord>(BANK_STATEMENT_ENTITY, {
          $filter,
          $select: ACCOUNTS_WITHOUT_STMT_SELECT,
          $top: 20,
          $orderby: 'BankStatementDate asc',
        });
        return {
          content: [
            {
              type: 'text' as const,
              text: enforceSize({ records, _count: records.length }),
            },
          ],
        };
      } catch (err: unknown) {
        return {
          content: [{ type: 'text' as const, text: 'Error: ' + extractSapError(err) }],
          isError: true,
        };
      }
    },
  );

  // -------------------------------------------------------------------------
  // Tool 3: get_banks_without_statement_days (Case 4 — TOOL-02)
  // -------------------------------------------------------------------------
  server.registerTool(
    'get_banks_without_statement_days',
    {
      title: 'Get Banks Without Statement (Days)',
      description:
        'Finds banks and accounts whose last bank statement is older than N days. ' +
        'Use when the user asks which banks have gone more than N days without uploading a statement, ' +
        'or which accounts have the oldest statements. ' +
        'Returns accounts ordered by statement date (oldest first).',
      inputSchema: z.object({
        days: z
          .number()
          .describe('Show accounts whose last bank statement is older than this many days'),
        CompanyCode: z
          .string()
          .optional()
          .describe('Optional SAP company code filter, e.g. "MLA"'),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ days, CompanyCode }) => {
      const cutoff = daysAgoDate(days);
      // OData V4: date values unquoted, string CompanyCode uses single quotes
      let $filter = `BankStatementDate le ${cutoff}`;
      if (CompanyCode) {
        $filter += ` and CompanyCode eq '${CompanyCode}'`;
      }

      try {
        const records = await client.query<BankStatementRecord>(BANK_STATEMENT_ENTITY, {
          $filter,
          $select: BANKS_WITHOUT_STMT_DAYS_SELECT,
          $top: 20,
          $orderby: 'BankStatementDate asc',
        });
        return {
          content: [
            {
              type: 'text' as const,
              text: enforceSize({ records, _count: records.length }),
            },
          ],
        };
      } catch (err: unknown) {
        return {
          content: [{ type: 'text' as const, text: 'Error: ' + extractSapError(err) }],
          isError: true,
        };
      }
    },
  );

  // -------------------------------------------------------------------------
  // Tool 4: get_accounts_missing_statement_detail (Case 5 — TOOL-02)
  // -------------------------------------------------------------------------
  server.registerTool(
    'get_accounts_missing_statement_detail',
    {
      title: 'Get Accounts Missing Statement Detail',
      description:
        'Shows accounts missing bank statements with their last received date, criticality level, ' +
        'and processing status message. ' +
        "Filters on message number 012 (\"No bank statement was available\"). " +
        'Use when the user asks for detailed information about which accounts are missing statements and why.',
      inputSchema: z.object({
        days: z
          .number()
          .optional()
          .describe('Number of days to look back. Defaults to 3.'),
        CompanyCode: z
          .string()
          .optional()
          .describe('Optional SAP company code filter, e.g. "MLA"'),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
    },
    async ({ days, CompanyCode }) => {
      const { from, to } = keyDateRange((days ?? 3) * 24);
      // OData V4: date values unquoted, '012' is a string value (single-quoted)
      let $filter =
        `KeyDate ge ${from} and KeyDate le ${to}` + ` and HsBkAcctProcgStsMessageNumber eq '012'`;
      if (CompanyCode) {
        $filter += ` and CompanyCode eq '${CompanyCode}'`;
      }

      try {
        const records = await client.query<BankStatementRecord>(BANK_STATEMENT_ENTITY, {
          $filter,
          $select: MISSING_STMT_DETAIL_SELECT,
          $top: 20,
          $orderby: 'BankStatementDate asc',
        });
        return {
          content: [
            {
              type: 'text' as const,
              text: enforceSize({ records, _count: records.length }),
            },
          ],
        };
      } catch (err: unknown) {
        return {
          content: [{ type: 'text' as const, text: 'Error: ' + extractSapError(err) }],
          isError: true,
        };
      }
    },
  );
}
