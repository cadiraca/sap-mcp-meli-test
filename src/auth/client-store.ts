/**
 * In-memory OAuth client registration store.
 *
 * Implements OAuthRegisteredClientsStore from the MCP SDK. Backed by a Map so
 * registrations are lost on server restart. For v1 single-instance BTP CF
 * deployment this is acceptable — MCP clients re-register on each Claude
 * Desktop / mcp-remote startup anyway.
 *
 * For multi-instance or production deployments, replace the Map with a Redis
 * or database-backed implementation (out of scope for v1).
 */

import type { OAuthClientInformationFull } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js';

/** Backing store: clientId → full client registration record */
const clients = new Map<string, OAuthClientInformationFull>();

/**
 * Singleton client store implementing OAuthRegisteredClientsStore.
 *
 * The SDK's clientRegistrationHandler auto-generates client_id and
 * client_secret before calling registerClient, so this store only needs
 * to persist and retrieve the completed records.
 */
export const clientStore: OAuthRegisteredClientsStore = {
  /**
   * Returns the registration for the given client ID, or undefined if not found.
   */
  getClient(clientId: string): OAuthClientInformationFull | undefined {
    return clients.get(clientId);
  },

  /**
   * Persists a new client registration. The client_id has already been assigned
   * by the SDK's clientRegistrationHandler before this is called.
   */
  registerClient(
    client: Omit<OAuthClientInformationFull, 'client_id' | 'client_id_issued_at'>,
  ): OAuthClientInformationFull {
    // The SDK passes the fully-formed client object; we cast since the Omit
    // is just a TypeScript constraint on the input — client_id is present at runtime.
    const full = client as OAuthClientInformationFull;
    clients.set(full.client_id, full);
    return full;
  },
};
