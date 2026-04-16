/**
 * Dual-mode OData V4 HTTP client for C_BankStatementMonitorTP.
 *
 * - BTP mode (VCAP_SERVICES present): uses SAP Cloud SDK executeHttpRequest with
 *   the user's JWT from getJwt() via AsyncLocalStorage — explicit JWT on every call
 *   to avoid forwardAuthToken mapping issues (Pitfall P2).
 * - Local mode (no VCAP_SERVICES): uses native fetch against SAP_LOCAL_BASE_URL.
 *
 * CRITICAL (Pitfall P6 — ODAT-02): buildQueryString() uses encodeURIComponent(), NOT
 * URLSearchParams. URLSearchParams encodes spaces as '+' which SAP OData V4 rejects
 * with HTTP 400. encodeURIComponent() produces '%20' as required by RFC 3986.
 */

import { executeHttpRequest } from '@sap-cloud-sdk/http-client';
import { getJwt } from '../auth/jwt-context.js';
import { ODATA_SERVICE_PATH, DEFAULT_EXECUTION_DEST } from '../constants.js';
import type { ODataQueryParams } from '../types.js';

export type { ODataQueryParams };

/**
 * OData V4 HTTP client with dual BTP/local mode detection.
 *
 * BTP mode is determined at query() call time (not constructor) by inspecting
 * process.env.VCAP_SERVICES, ensuring dotenv has been loaded before the first call.
 */
export class ODataClient {
  /**
   * Query an OData V4 entity set and return the array of records.
   *
   * @param entitySet - The OData entity set name, e.g. 'C_BankStatementMonitorTP'
   * @param params - OData system query options ($filter, $select, $top, $orderby, $skip)
   * @returns Array of records typed as T[]
   * @throws Error with SAP error details if the request fails
   */
  async query<T>(entitySet: string, params: ODataQueryParams): Promise<T[]> {
    const url = `${ODATA_SERVICE_PATH}/${entitySet}?${buildQueryString(params)}`;

    if (process.env.VCAP_SERVICES) {
      // BTP mode: use SAP Cloud SDK executeHttpRequest with explicit JWT.
      // IMPORTANT: getJwt() is called FRESH on every query() call — never cached.
      // Caching would break per-request principal propagation (ODAT-01).
      const jwt = getJwt();
      const destinationName =
        process.env.SAP_EXECUTION_DESTINATION_NAME ?? DEFAULT_EXECUTION_DEST;

      try {
        const response = await executeHttpRequest(
          { destinationName, jwt },
          { method: 'GET', url },
        );
        // OData V4 response shape: { "@odata.context": "...", "value": [...] }
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return ((response.data as any).value ?? []) as T[];
      } catch (err: unknown) {
        throw new Error(extractSapError(err));
      }
    } else {
      // Local dev mode: direct fetch, no BTP dependency.
      const baseUrl = process.env.SAP_LOCAL_BASE_URL ?? 'http://localhost:8080';
      const res = await fetch(`${baseUrl}${url}`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`OData GET failed (${res.status}): ${body}`);
      }
      const json = (await res.json()) as { value: T[] };
      return json.value ?? [];
    }
  }
}

/**
 * Build an OData query string from system query params.
 *
 * CRITICAL: Uses encodeURIComponent() for values — NOT URLSearchParams.
 * URLSearchParams encodes spaces as '+' (application/x-www-form-urlencoded per RFC 1866),
 * but OData V4 requires '%20' (RFC 3986 percent-encoding). SAP Gateway returns HTTP 400
 * when '+' appears in $filter expressions (Pitfall P6).
 *
 * Only values are encoded — OData keywords like '$filter', 'eq', 'and', 'ge', 'le'
 * must appear verbatim in the query string.
 *
 * @param params - OData query params object; undefined/null values are skipped
 * @returns Query string without leading '?', e.g. "$filter=KeyDate%20ge%202026-01-01&$top=20"
 */
export function buildQueryString(params: ODataQueryParams): string {
  const parts: string[] = [];
  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === null) continue;
    parts.push(`${key}=${encodeURIComponent(String(val))}`);
  }
  return parts.join('&');
}

/**
 * Extract a human-readable error message from a SAP Cloud SDK / OData error.
 *
 * SAP Gateway error details are nested inside err.response.data.error.message
 * (or err.cause.response.data.error.message for wrapped errors). Logging only
 * err.message produces useless output like "Request failed with status code 400".
 *
 * Extraction priority:
 * 1. err.response.data.error.message (direct executeHttpRequest error)
 * 2. err.cause.response.data.error.message (wrapped/chained error)
 * 3. err.message (plain Error fallback)
 * 4. String(err) (non-Error fallback)
 *
 * @param err - The caught error value (unknown type)
 * @returns Human-readable string including HTTP status and SAP error message
 */
export function extractSapError(err: unknown): string {
  if (!(err instanceof Error)) return String(err);

  const r = err as unknown as Record<string, unknown>;

  // Try direct response first, then cause.response (wrapped error)
  const resp =
    (r['response'] as Record<string, unknown> | undefined) ??
    ((r['cause'] as Record<string, unknown> | undefined)?.['response'] as
      | Record<string, unknown>
      | undefined);

  if (resp) {
    const status = resp['status'];
    const data = resp['data'] as Record<string, unknown> | undefined;
    const sapError = data?.['error'] as Record<string, unknown> | undefined;
    const sapMsg = sapError?.['message'];

    if (status !== undefined && sapMsg !== undefined) {
      return `SAP OData error ${status}: ${JSON.stringify(sapMsg)}`;
    }

    // Status without detailed SAP message
    if (status !== undefined) {
      return `SAP OData error ${status}: ${err.message}`;
    }
  }

  return err.message;
}
