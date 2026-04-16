/**
 * XSUAA JWT verifier implementing the MCP SDK's OAuthTokenVerifier interface.
 *
 * Uses @sap/xssec v4 for offline JWKS-cached JWT validation — no introspection
 * round-trip per request. The XsuaaService instance is created once at startup
 * and reused for all requests (it manages the JWKS cache internally).
 */

import { createSecurityContext, XsuaaService, errors } from '@sap/xssec';
import type { OAuthTokenVerifier } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import type { XsuaaCredentials } from '../types.js';

const { ValidationError } = errors;

/**
 * Factory that creates an OAuthTokenVerifier backed by @sap/xssec v4.
 *
 * @param credentials - XSUAA service credentials (from getXsuaaCredentials())
 * @returns An OAuthTokenVerifier compatible with requireBearerAuth()
 */
export function createXsuaaVerifier(credentials: XsuaaCredentials): OAuthTokenVerifier {
  // Instantiate once — XsuaaService holds the JWKS cache and handles key rotation
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const xsuaaService = new XsuaaService(credentials as any);

  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      // @sap/xssec expects a request-like object with Authorization header
      const fakeReq = {
        headers: { authorization: `Bearer ${token}` },
      };

      let secContext: Awaited<ReturnType<typeof createSecurityContext>>;
      try {
        secContext = await createSecurityContext(xsuaaService, { req: fakeReq });
      } catch (e) {
        if (e instanceof ValidationError) {
          const msg = (e as Error).message ?? '';
          if (msg.toLowerCase().includes('expired')) {
            throw new Error('Session expired. Please re-authenticate.');
          }
          // Invalid token (signature, issuer, audience, etc.)
          throw new Error('Authentication failed: invalid token.');
        }
        // Server-side error (network, config) — rethrow as-is
        throw e;
      }

      // Extract claims from the validated security context
      const payload = secContext.token.payload as {
        exp?: number;
        azp?: string;
        client_id?: string;
        scope?: string | string[];
      };

      const scopes: string[] = Array.isArray(payload.scope)
        ? payload.scope
        : typeof payload.scope === 'string'
          ? payload.scope.split(' ')
          : [];

      return {
        token,
        clientId: payload.azp ?? payload.client_id ?? '',
        scopes,
        expiresAt: payload.exp,
        extra: {
          // Raw JWT string — forwarded to SAP Cloud SDK in Phase 3 for principal propagation
          jwt: secContext.token.jwt,
        },
      };
    },
  };
}
