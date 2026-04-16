/**
 * XSUAA credential loader using @sap/xsenv.
 *
 * Auto-detects the runtime environment:
 *  - BTP Cloud Foundry: reads from VCAP_SERVICES env var
 *  - Local development: reads from default-env.json (simulates VCAP_SERVICES)
 *
 * Credentials are cached after the first call — they do not change at runtime.
 */

// @ts-expect-error — @sap/xsenv does not ship TypeScript types
import xsenv from '@sap/xsenv';
import type { XsuaaCredentials } from '../types.js';

let cachedCredentials: XsuaaCredentials | null = null;

/**
 * Returns XSUAA service credentials from the environment binding.
 * Caches the result on first call.
 *
 * @throws {Error} If no XSUAA service binding is found (neither VCAP_SERVICES nor default-env.json).
 */
export function getXsuaaCredentials(): XsuaaCredentials {
  if (cachedCredentials !== null) {
    return cachedCredentials;
  }

  // xsenv.serviceCredentials({ label: 'xsuaa' }) reads from VCAP_SERVICES (BTP)
  // or falls back to default-env.json (local dev). Auto-detection is built in.
  const credentials = xsenv.serviceCredentials({ label: 'xsuaa' }) as XsuaaCredentials;
  cachedCredentials = credentials;
  return credentials;
}
