/**
 * AsyncLocalStorage-based JWT context threading.
 *
 * Stores the validated JWT and associated claims in AsyncLocalStorage during
 * each authenticated request. Tool handlers can retrieve the JWT without
 * parameter threading using getJwt() / getJwtContext().
 *
 * Middleware chain: requireBearerAuth → jwtContextMiddleware → mcpHandler
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request, Response, NextFunction } from 'express';
// Import bearerAuth to apply the req.auth module augmentation from the MCP SDK
import '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import type { JwtContext } from '../types.js';

export type { JwtContext };

/**
 * The AsyncLocalStorage store that holds the JWT context for the current async execution chain.
 * Created once at module load — never replaced.
 */
export const jwtStore = new AsyncLocalStorage<JwtContext>();

/**
 * Returns the raw JWT string from the current async context.
 *
 * @throws {Error} If called outside an authenticated request (no context in store).
 */
export function getJwt(): string {
  const ctx = jwtStore.getStore();
  if (!ctx?.jwt) {
    throw new Error('No JWT in context — must be called from within an authenticated request');
  }
  return ctx.jwt;
}

/**
 * Returns the full JWT context from the current async execution chain.
 *
 * @throws {Error} If called outside an authenticated request (no context in store).
 */
export function getJwtContext(): JwtContext {
  const ctx = jwtStore.getStore();
  if (!ctx) {
    throw new Error('No JWT context — must be called from within an authenticated request');
  }
  return ctx;
}

/**
 * Express middleware that populates AsyncLocalStorage from req.auth.
 *
 * Must be chained AFTER requireBearerAuth(), which sets req.auth from the validated token.
 * For unauthenticated routes (e.g. /health), req.auth is undefined and next() is called directly.
 */
export function jwtContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const auth = req.auth;
  if (!auth) {
    // Pass-through for public routes (no token required)
    next();
    return;
  }

  const ctx: JwtContext = {
    jwt: auth.token,
    clientId: auth.clientId,
    scopes: auth.scopes,
    expiresAt: auth.expiresAt,
  };

  // Run the rest of the request pipeline inside the AsyncLocalStorage context.
  // Node.js 18+ correctly propagates this through all await calls and Promise chains.
  jwtStore.run(ctx, next);
}
