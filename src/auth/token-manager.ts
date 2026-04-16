/**
 * Per-session proactive JWT refresh scheduler for IAS/XSUAA token endpoints.
 *
 * Schedules a token refresh 5 minutes before expiry (REFRESH_MARGIN_SECONDS)
 * using setTimeout. On refresh success, re-schedules the next refresh
 * recursively. On failure, logs a warning and lets the existing token expire
 * naturally — the next authenticated request will receive a 401 with re-auth
 * guidance via the RFC 9728 resource metadata URL.
 *
 * Joule sessions (no refresh token) skip scheduling entirely — Joule manages
 * its own token lifecycle independently.
 */

import { REFRESH_MARGIN_SECONDS } from '../constants.js';

interface StoredTokens {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number; // seconds since epoch (from JWT exp claim)
  refreshTimer?: ReturnType<typeof setTimeout>;
}

export class TokenManager {
  private readonly tokenUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly sessions: Map<string, StoredTokens>;

  constructor(tokenUrl: string, clientId: string, clientSecret: string) {
    this.tokenUrl = tokenUrl;
    this.clientId = clientId;
    this.clientSecret = clientSecret;
    this.sessions = new Map();
  }

  /**
   * Stores tokens for a session and schedules proactive refresh if a refresh
   * token is available.
   *
   * When called recursively from refresh(), the previous timer is already
   * cleared (store() calls cancelRefresh() first), preventing timer leaks.
   *
   * @param sessionId - Session identifier
   * @param accessToken - JWT access token string
   * @param refreshToken - OAuth refresh token (undefined for Joule sessions)
   * @param expiresAt - Token expiry as seconds since epoch (JWT exp claim)
   */
  store(
    sessionId: string,
    accessToken: string,
    refreshToken: string | undefined,
    expiresAt: number,
  ): void {
    // Cancel any existing timer before storing new tokens
    this.cancelRefresh(sessionId);

    const stored: StoredTokens = { accessToken, refreshToken, expiresAt };

    if (refreshToken) {
      // Schedule proactive refresh: fire REFRESH_MARGIN_SECONDS before expiry
      const delayMs = Math.max(
        0,
        (expiresAt - Date.now() / 1000 - REFRESH_MARGIN_SECONDS) * 1000,
      );
      stored.refreshTimer = setTimeout(() => {
        void this.refresh(sessionId);
      }, delayMs);
      console.error(
        `[TokenManager] Scheduled refresh for session ${sessionId.slice(0, 8)}... in ${Math.round(delayMs / 1000)}s`,
      );
    }
    // Joule path: no refresh token → no timer; Joule manages its own lifecycle

    this.sessions.set(sessionId, stored);
  }

  /**
   * Returns the current access token for a session, or undefined if not found.
   */
  getToken(sessionId: string): string | undefined {
    return this.sessions.get(sessionId)?.accessToken;
  }

  /**
   * Cancels the refresh timer and removes the session from the store.
   * Must be called on session close (transport.onclose and DELETE /mcp) to
   * prevent timer memory leaks.
   */
  clear(sessionId: string): void {
    this.cancelRefresh(sessionId);
    this.sessions.delete(sessionId);
    console.error(`[TokenManager] Cleared session ${sessionId.slice(0, 8)}...`);
  }

  /**
   * Executes the OAuth token refresh grant and reschedules the next refresh.
   *
   * On success: updates the stored access token and schedules the next refresh.
   * On failure: logs a warning and leaves the existing token — the session
   *   continues until the access token naturally expires and a 401 is returned.
   */
  private async refresh(sessionId: string): Promise<void> {
    const stored = this.sessions.get(sessionId);
    if (!stored?.refreshToken) {
      // Defensive: should never happen since we only schedule timers when a
      // refresh token exists, but guard anyway.
      return;
    }

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: stored.refreshToken,
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });

    let response: Response;
    try {
      response = await fetch(this.tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
    } catch (err) {
      console.error(
        `[TokenManager] Refresh failed for session ${sessionId.slice(0, 8)}... (network error): ${(err as Error).message}`,
      );
      this.cancelRefresh(sessionId);
      return;
    }

    if (!response.ok) {
      console.error(
        `[TokenManager] Refresh failed for session ${sessionId.slice(0, 8)}...: ${response.status} ${response.statusText}`,
      );
      // Cancel the (now-expired) timer reference but keep the session entry
      // so the stored access token remains available until it actually expires.
      this.cancelRefresh(sessionId);
      return;
    }

    const data = (await response.json()) as {
      access_token: string;
      expires_in: number;
      refresh_token?: string;
    };

    const newExpiresAt = Math.floor(Date.now() / 1000) + data.expires_in;
    // Use the rotated refresh token if the IdP returned one; otherwise reuse the
    // existing one (IdPs may or may not rotate on each grant).
    const nextRefreshToken = data.refresh_token ?? stored.refreshToken;

    console.error(`[TokenManager] Refreshed token for session ${sessionId.slice(0, 8)}...`);

    // Recursively schedule the next refresh cycle
    this.store(sessionId, data.access_token, nextRefreshToken, newExpiresAt);
  }

  /**
   * Clears the scheduled refresh timer for a session without removing the
   * session from the Map. Used internally before replacing stored tokens or
   * on refresh failure.
   */
  private cancelRefresh(sessionId: string): void {
    const stored = this.sessions.get(sessionId);
    if (stored?.refreshTimer !== undefined) {
      clearTimeout(stored.refreshTimer);
      stored.refreshTimer = undefined;
    }
  }
}
