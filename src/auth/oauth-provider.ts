/**
 * Custom OAuth server provider implementing the PKCE proxy state machine for SAP XSUAA.
 *
 * ## Why ProxyOAuthServerProvider Cannot Be Used As-Is
 *
 * The MCP SDK's built-in ProxyOAuthServerProvider forwards the MCP client's
 * `client_id`, `redirect_uri`, and PKCE `code_challenge` directly to the upstream
 * authorization server. This fails with SAP XSUAA because:
 *
 * 1. XSUAA only knows the pre-configured XSUAA application's `client_id` — not dynamically
 *    registered MCP clients. Sending the DCR-issued `client_id` results in a rejection.
 *
 * 2. XSUAA only accepts redirect URIs that are explicitly whitelisted in xs-security.json.
 *    The MCP client's `localhost` redirect URI is not registered in XSUAA.
 *
 * 3. `exchangeAuthorizationCode()` in the proxy provider sends the MCP client's credentials
 *    to XSUAA — which will reject them.
 *
 * 4. The proxy provider sets `skipLocalPkceValidation = true`, trusting the upstream to
 *    validate PKCE. But in the two-leg chain, XSUAA validates the server-generated PKCE pair
 *    and the MCP server must validate the MCP client's PKCE locally.
 *
 * ## Two-Leg PKCE Proxy Pattern
 *
 * ```
 * MCP client ──[leg 1: MCP PKCE]──> MCP server ──[leg 2: XSUAA PKCE]──> XSUAA ──> IAS (IdP)
 *
 * /authorize:
 *   - Generate XSUAA PKCE pair (server-owned)
 *   - Store MCP client's code_challenge + XSUAA code_verifier keyed by state nonce
 *   - Redirect to XSUAA with XSUAA app credentials + server's code_challenge
 *   - XSUAA redirects to IAS for actual user login (IAS is the IdP for XSUAA)
 *
 * /oauth/callback (XSUAA redirects here after IAS login):
 *   - Exchange XSUAA code with XSUAA using server's code_verifier
 *   - Store XSUAA tokens keyed by a new random MCP auth code
 *   - Redirect to MCP client's redirect_uri with the MCP auth code
 *
 * /token (SDK handler calls challengeForAuthorizationCode + exchangeAuthorizationCode):
 *   - challengeForAuthorizationCode: return the stored MCP client code_challenge
 *   - SDK verifies MCP client's code_verifier locally (skipLocalPkceValidation = false)
 *   - exchangeAuthorizationCode: return the XSUAA tokens stored at callback time
 * ```
 */

import { randomBytes } from 'node:crypto';
import type { Response } from 'express';
import pkceChallenge from 'pkce-challenge';
import type {
  OAuthServerProvider,
  AuthorizationParams,
} from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';
import type {
  OAuthClientInformationFull,
  OAuthTokens,
  OAuthTokenRevocationRequest,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { createXsuaaVerifier } from './xsuaa-verifier.js';
import { clientStore } from './client-store.js';
import { pendingAuthorizations, authCodes } from './code-store.js';
import type { XsuaaCredentials } from '../types.js';

/**
 * Custom OAuthServerProvider implementing the two-leg PKCE proxy chain for SAP XSUAA.
 *
 * This class handles the full OAuth 2.1 authorization server role for MCP clients,
 * while acting as an OAuth client to SAP XSUAA for actual user authentication.
 * XSUAA delegates to IAS (SAP Identity Authentication Service) as the configured IdP,
 * so users see the IAS login page but tokens are XSUAA-issued.
 *
 * Construction: pass XSUAA service binding credentials and the MCP server's base URL.
 * The base URL is used to construct the /oauth/callback redirect URI that is
 * registered in xs-security.json.
 */
export class XsuaaOAuthServerProvider implements OAuthServerProvider {
  /**
   * Set to false — the SDK must perform local PKCE verification in the /token handler.
   *
   * The SDK calls challengeForAuthorizationCode() to get the stored MCP client
   * code_challenge, then verifies it against the code_verifier provided by the MCP
   * client in the /token request. XSUAA validated its own PKCE pair at the callback step.
   */
  readonly skipLocalPkceValidation = false;

  private readonly credentials: XsuaaCredentials;
  private readonly callbackUrl: string;
  private readonly xsuaaVerifier: ReturnType<typeof createXsuaaVerifier>;

  /**
   * @param credentials - XSUAA service binding credentials (from VCAP_SERVICES via getXsuaaCredentials())
   * @param appBaseUrl - MCP server's public base URL (e.g. 'https://myapp.cfapps.eu10.hana.ondemand.com')
   *                    Used to construct the /oauth/callback redirect URI for XSUAA.
   */
  constructor(credentials: XsuaaCredentials, appBaseUrl: string) {
    this.credentials = credentials;
    this.callbackUrl = `${appBaseUrl}/oauth/callback`;
    this.xsuaaVerifier = createXsuaaVerifier(credentials);
  }

  /**
   * Returns the in-memory DCR client store (populated by the SDK's /register handler).
   */
  get clientsStore(): OAuthRegisteredClientsStore {
    return clientStore;
  }

  /**
   * PKCE proxy leg 1: redirect the user to XSUAA for authentication.
   *
   * The MCP client's code_challenge and redirect_uri are NOT forwarded to XSUAA.
   * Instead, a fresh XSUAA-bound PKCE pair is generated for each authorization request.
   * The MCP client's parameters are stored in pendingAuthorizations keyed by the
   * state nonce, ready to be retrieved when XSUAA redirects back to /oauth/callback.
   *
   * XSUAA will redirect to IAS (the configured IdP) for the actual user login page.
   *
   * @param client - The DCR-registered MCP client making the authorization request
   * @param params - Authorization parameters (codeChallenge, redirectUri, state, scopes)
   * @param res - Express response used to redirect to XSUAA
   */
  async authorize(
    client: OAuthClientInformationFull,
    params: AuthorizationParams,
    res: Response,
  ): Promise<void> {
    // Generate a new XSUAA-bound PKCE pair — this is for the MCP server <-> XSUAA leg
    const xsuaaPkce = await pkceChallenge();

    // Use the provided state, or generate a random one if absent.
    // The state nonce correlates /authorize with /oauth/callback.
    const state = params.state ?? randomBytes(32).toString('hex');

    // Store the MCP client's parameters so /oauth/callback can issue the MCP auth code
    pendingAuthorizations.set(state, {
      iasCodeVerifier: xsuaaPkce.code_verifier,
      mcpClientCodeChallenge: params.codeChallenge,
      mcpClientCodeChallengeMethod: 'S256',
      redirectUri: params.redirectUri,
      clientId: client.client_id,
      scopes: params.scopes ?? [],
      createdAt: Date.now(),
    });

    // Build the XSUAA authorization URL using XSUAA app credentials (not the MCP client's)
    // XSUAA path: /oauth/authorize (differs from IAS /oauth2/authorize)
    const targetUrl = new URL(`${this.credentials.url}/oauth/authorize`);
    targetUrl.searchParams.set('client_id', this.credentials.clientid);
    targetUrl.searchParams.set('response_type', 'code');
    targetUrl.searchParams.set('redirect_uri', this.callbackUrl);
    targetUrl.searchParams.set('code_challenge', xsuaaPkce.code_challenge);
    targetUrl.searchParams.set('code_challenge_method', 'S256');
    targetUrl.searchParams.set('state', state);
    // XSUAA scopes: openid for OIDC; no offline_access (XSUAA uses its own refresh mechanism)
    targetUrl.searchParams.set('scope', 'openid');

    res.redirect(targetUrl.toString());
  }

  /**
   * Returns the stored MCP client code_challenge for SDK-local PKCE verification.
   *
   * Called by the SDK's /token handler before calling exchangeAuthorizationCode().
   * The SDK computes verifyChallenge(code_verifier, returned_challenge) to validate
   * the MCP client's PKCE. Returns '' if the code is unknown — the SDK will then
   * fail PKCE verification, resulting in an InvalidGrantError.
   *
   * @param _client - MCP client (unused — auth code lookup is sufficient)
   * @param authorizationCode - The MCP auth code issued at /oauth/callback
   */
  async challengeForAuthorizationCode(
    _client: OAuthClientInformationFull,
    authorizationCode: string,
  ): Promise<string> {
    const record = authCodes.get(authorizationCode);
    if (!record) {
      return ''; // SDK will fail PKCE verification → InvalidGrantError
    }
    return record.mcpClientCodeChallenge;
  }

  /**
   * Returns the XSUAA tokens stored at /oauth/callback time.
   *
   * At this point the SDK has already verified the MCP client's PKCE
   * (via challengeForAuthorizationCode + verifyChallenge). The XSUAA token
   * exchange happened at callback time — this method just retrieves and
   * returns the stored XSUAA tokens to the MCP client.
   *
   * The auth code is deleted after retrieval (single-use, per OAuth 2.1).
   */
  async exchangeAuthorizationCode(
    _client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    _redirectUri?: string,
    _resource?: URL,
  ): Promise<OAuthTokens> {
    const record = authCodes.get(authorizationCode);
    if (!record) {
      throw new Error('Invalid or expired authorization code');
    }

    // Delete the code — single use per OAuth 2.1
    authCodes.delete(authorizationCode);

    return {
      access_token: record.iasAccessToken,
      token_type: 'Bearer',
      expires_in: record.iasExpiresIn,
      ...(record.iasRefreshToken && { refresh_token: record.iasRefreshToken }),
    };
  }

  /**
   * Forwards the refresh token grant to XSUAA using the XSUAA app's credentials.
   *
   * MCP clients pass their refresh token to /token with grant_type=refresh_token.
   * The XSUAA app credentials (not the MCP client's credentials) are used for the
   * token endpoint call, since XSUAA does not know the DCR-registered MCP clients.
   */
  async exchangeRefreshToken(
    _client: OAuthClientInformationFull,
    refreshToken: string,
    _scopes?: string[],
    _resource?: URL,
  ): Promise<OAuthTokens> {
    const params = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: this.credentials.clientid,
      client_secret: this.credentials.clientsecret,
      refresh_token: refreshToken,
    });

    // XSUAA path: /oauth/token (differs from IAS /oauth2/token)
    const response = await fetch(`${this.credentials.url}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`XSUAA token refresh failed: ${response.status} ${body}`);
    }

    const data = (await response.json()) as Record<string, unknown>;
    return {
      access_token: data['access_token'] as string,
      token_type: (data['token_type'] as string) ?? 'Bearer',
      expires_in: data['expires_in'] as number | undefined,
      refresh_token: data['refresh_token'] as string | undefined,
    };
  }

  /**
   * Verifies an XSUAA access token using @sap/xssec.
   *
   * Delegates to createXsuaaVerifier() which uses @sap/xssec v4 for offline
   * JWKS-cached JWT validation. Called by requireBearerAuth() on every
   * authenticated request to /mcp.
   */
  async verifyAccessToken(token: string): Promise<AuthInfo> {
    return this.xsuaaVerifier.verifyAccessToken(token);
  }

  /**
   * Token revocation is not implemented for v1.
   * XSUAA supports revocation but it is out of scope for the initial deployment.
   */
  // revokeToken is optional per OAuthServerProvider interface — omitted intentionally
  revokeToken?(
    _client: OAuthClientInformationFull,
    _request: OAuthTokenRevocationRequest,
  ): Promise<void>;
}
