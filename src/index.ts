import express from 'express';
import cors from 'cors';
import { randomUUID, randomBytes } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import 'dotenv/config';
import { createMcpServer } from './mcp-server.js';
import { DEFAULT_PORT, SERVER_NAME, SERVER_VERSION, AUTH_CODE_TTL_MS } from './constants.js';
import { getXsuaaCredentials } from './auth/xsuaa-credentials.js';
import { XsuaaOAuthServerProvider } from './auth/oauth-provider.js';
import { pendingAuthorizations, authCodes, cleanupExpiredEntries } from './auth/code-store.js';
import { jwtContextMiddleware } from './auth/jwt-context.js';
import { TokenManager } from './auth/token-manager.js';

// ---------------------------------------------------------------------------
// Credential loading — exits immediately with a clear message if XSUAA
// service binding is missing. This prevents silent failures at request time.
// ---------------------------------------------------------------------------
let xsuaaCredentials: ReturnType<typeof getXsuaaCredentials>;
try {
  xsuaaCredentials = getXsuaaCredentials();
} catch (err) {
  console.error(`[${SERVER_NAME}] FATAL: ${(err as Error).message}`);
  process.exit(1);
}

const port = parseInt(process.env.PORT ?? String(DEFAULT_PORT), 10);
const appBaseUrl = process.env.APP_BASE_URL ?? `http://localhost:${port}`;

// OAuth provider: implements OAuthServerProvider with PKCE proxy state machine.
// Acts as the authorization server for MCP clients, delegating user auth to XSUAA → IAS.
const oauthProvider = new XsuaaOAuthServerProvider(xsuaaCredentials, appBaseUrl);

// TokenManager: proactive refresh against the XSUAA token endpoint.
const tokenManager = new TokenManager(
  `${xsuaaCredentials.url}/oauth/token`,
  xsuaaCredentials.clientid,
  xsuaaCredentials.clientsecret,
);

// Bearer auth middleware: validates XSUAA JWTs on all /mcp routes.
const bearerAuth = requireBearerAuth({
  verifier: oauthProvider,
  requiredScopes: [],
  resourceMetadataUrl: new URL('/.well-known/oauth-protected-resource', appBaseUrl).href,
});

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------
const app = express();

// Parse JSON bodies (required before MCP handlers read req.body)
app.use(express.json({ limit: '4mb' }));

// CORS: expose Mcp-Session-Id and Location so clients can read them
app.use(
  cors({
    origin: true,
    credentials: true,
    exposedHeaders: ['Mcp-Session-Id', 'Location'],
    allowedHeaders: ['Content-Type', 'Authorization', 'mcp-session-id', 'MCP-Protocol-Version'],
  }),
);

// TRNS-03: Health endpoint for BTP CF health checks (public, no auth)
app.get('/health', (_req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    version: SERVER_VERSION,
  });
});

// ---------------------------------------------------------------------------
// Temporary diagnostic for the Joule integration experiment. Feature-flagged —
// set ENABLE_DIAG=true only in the throwaway environment used to observe what
// BTP destinations forward on behalf of Joule. Delete this block once the
// diagnostic is done (tracked by Stage 1 of the Joule plan).
//
// Behavior: for every request to /diag or /diag/*, log the method, URL,
// full header set, query, body shape, and — if an Authorization: Bearer
// is present — the decoded JWT header + payload (no signature verification,
// purely for inspection). Always respond 200 with a tiny JSON ack so the
// caller doesn't retry.
// ---------------------------------------------------------------------------
if (process.env.ENABLE_DIAG === 'true') {
  const decodeJwtNoVerify = (token: string): { header: unknown; payload: unknown } | null => {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    try {
      const b64url = (s: string) =>
        Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      return {
        header: JSON.parse(b64url(parts[0])) as unknown,
        payload: JSON.parse(b64url(parts[1])) as unknown,
      };
    } catch {
      return null;
    }
  };

  const logDiag = (req: express.Request, extra?: Record<string, unknown>): void => {
    const authHeader = req.headers['authorization'];
    const bearer =
      typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7)
        : null;
    const decoded = bearer ? decodeJwtNoVerify(bearer) : null;

    console.log(
      JSON.stringify({
        tag: 'diag',
        ts: new Date().toISOString(),
        method: req.method,
        url: req.originalUrl,
        headers: req.headers,
        query: req.query,
        body: req.body ?? null,
        jwtHeader: decoded?.header ?? null,
        jwtPayload: decoded?.payload ?? null,
        ...extra,
      }),
    );
  };

  // JSON-RPC-aware handler. If the request body is a JSON-RPC 2.0 request,
  // respond with a minimal but protocol-compliant envelope so MCP clients
  // (including Joule) walk the full handshake and we see headers at every
  // stage. Otherwise fall back to the plain ack for browser/curl probes.
  const handleDiag = (req: express.Request, res: express.Response): void => {
    // Synthesize/echo a session id so Streamable HTTP transport is happy.
    const incomingSession = req.headers['mcp-session-id'];
    const sessionId =
      typeof incomingSession === 'string' && incomingSession.length > 0
        ? incomingSession
        : randomUUID();
    res.setHeader('Mcp-Session-Id', sessionId);

    const body = req.body as
      | { jsonrpc?: string; id?: string | number; method?: string; params?: unknown }
      | undefined;
    const isJsonRpc =
      body !== undefined && body !== null && typeof body === 'object' && body.jsonrpc === '2.0';

    if (!isJsonRpc) {
      logDiag(req, { rpc: false });
      res.json({ ok: true, endpoint: 'diag', seen: req.method, sessionId });
      return;
    }

    const rpcId = body.id ?? null;
    const method = body.method ?? '';
    logDiag(req, { rpc: true, rpcMethod: method, rpcId });

    switch (method) {
      case 'initialize':
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            protocolVersion: '2025-03-26',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: `${SERVER_NAME}-diag`, version: SERVER_VERSION },
          },
        });
        return;
      case 'notifications/initialized':
      case 'notifications/cancelled':
        // Notifications have no id and expect no response body; still 200.
        res.status(200).end();
        return;
      case 'tools/list':
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            tools: [
              {
                name: 'diag_ping',
                description:
                  'Diagnostic-only tool. Returns the JWT claims and headers observed by the server. Not a real business tool — this server is in DIAG mode.',
                inputSchema: { type: 'object', properties: {}, additionalProperties: false },
              },
            ],
          },
        });
        return;
      case 'tools/call':
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            isError: false,
            content: [
              {
                type: 'text',
                text:
                  'Diagnostic server. The real MCP server is at /mcp (or /mcp-joule/mcp once Stage 2 ships). ' +
                  'Your headers and decoded JWT were logged to CF logs with tag "diag".',
              },
            ],
          },
        });
        return;
      default:
        res.json({
          jsonrpc: '2.0',
          id: rpcId,
          error: { code: -32601, message: `Method not found (diag mode): ${method}` },
        });
        return;
    }
  };

  app.all('/diag', handleDiag);
  // Joule appends /mcp to destination URLs, so /diag/mcp is the path it actually hits.
  app.all('/diag/*', handleDiag);

  console.error(`[${SERVER_NAME}] DIAG enabled at /diag and /diag/* (JSON-RPC aware)`);
}

// ---------------------------------------------------------------------------
// OAuth metadata + DCR + authorize + token + revoke endpoints
//
// Serves:
//   GET  /.well-known/oauth-authorization-server
//   GET  /.well-known/oauth-protected-resource
//   POST /register   (Dynamic Client Registration)
//   GET  /authorize  → calls oauthProvider.authorize() → redirects to XSUAA → IAS
//   POST /token      → calls oauthProvider.challengeForAuthorizationCode()
//                       + oauthProvider.exchangeAuthorizationCode() or exchangeRefreshToken()
//   POST /revoke
// ---------------------------------------------------------------------------
app.use(
  mcpAuthRouter({
    provider: oauthProvider,
    issuerUrl: new URL(appBaseUrl),
    baseUrl: new URL(appBaseUrl),
    serviceDocumentationUrl: new URL('/health', appBaseUrl),
    scopesSupported: ['openid'],
  }),
);

// ---------------------------------------------------------------------------
// GET /oauth/callback — XSUAA redirect target (PKCE proxy leg 2)
//
// XSUAA redirects here after IAS user authentication. This handler:
//  1. Looks up the pending authorization by state nonce
//  2. Exchanges the XSUAA auth code for XSUAA tokens (using server-owned PKCE)
//  3. Issues a new random MCP auth code, stores the XSUAA tokens keyed by it
//  4. Redirects to the MCP client's redirect_uri with the MCP auth code
//
// This route is outside mcpAuthRouter — it is a plain Express route because
// it must handle the XSUAA redirect before the MCP client completes its flow.
// ---------------------------------------------------------------------------
app.get('/oauth/callback', async (req, res) => {
  const { code, state, error, error_description } = req.query as Record<string, string>;

  // XSUAA returned an error response
  if (error) {
    console.error(`[${SERVER_NAME}] XSUAA auth error: ${error} — ${error_description}`);
    res.status(400).json({ error, error_description });
    return;
  }

  if (!code || !state) {
    res.status(400).json({
      error: 'invalid_request',
      error_description: 'Missing code or state parameter',
    });
    return;
  }

  // Look up the pending authorization by state nonce (written at /authorize time)
  const pending = pendingAuthorizations.get(state);
  if (!pending) {
    res.status(400).json({
      error: 'invalid_request',
      error_description: 'Unknown or expired state parameter',
    });
    return;
  }

  // Consume the pending authorization — single use
  pendingAuthorizations.delete(state);

  try {
    // Exchange the XSUAA authorization code for XSUAA tokens.
    // Use the XSUAA app credentials and the server-generated PKCE code_verifier.
    // XSUAA path: /oauth/token (differs from IAS /oauth2/token)
    const tokenParams = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: xsuaaCredentials.clientid,
      client_secret: xsuaaCredentials.clientsecret,
      code,
      redirect_uri: `${appBaseUrl}/oauth/callback`,
      code_verifier: pending.iasCodeVerifier,
    });

    const tokenResponse = await fetch(`${xsuaaCredentials.url}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenParams.toString(),
    });

    if (!tokenResponse.ok) {
      const body = await tokenResponse.text();
      console.error(
        `[${SERVER_NAME}] XSUAA token exchange failed: ${tokenResponse.status} ${body}`,
      );
      res.status(502).json({
        error: 'server_error',
        error_description: 'XSUAA token exchange failed',
      });
      return;
    }

    const xsuaaTokens = (await tokenResponse.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
    };

    // Generate a random MCP auth code to issue to the MCP client.
    // The XSUAA tokens are stored keyed by this code for retrieval at /token time.
    const mcpAuthCode = randomBytes(32).toString('hex');

    authCodes.set(mcpAuthCode, {
      iasAccessToken: xsuaaTokens.access_token,
      iasRefreshToken: xsuaaTokens.refresh_token,
      iasExpiresIn: xsuaaTokens.expires_in ?? 3600,
      mcpClientCodeChallenge: pending.mcpClientCodeChallenge,
      mcpClientCodeChallengeMethod: pending.mcpClientCodeChallengeMethod,
      clientId: pending.clientId,
      redirectUri: pending.redirectUri,
      createdAt: Date.now(),
    });

    // Redirect to the MCP client's redirect_uri with the MCP auth code and state
    const redirectUrl = new URL(pending.redirectUri);
    redirectUrl.searchParams.set('code', mcpAuthCode);
    redirectUrl.searchParams.set('state', state);

    res.redirect(redirectUrl.toString());
  } catch (err) {
    console.error(`[${SERVER_NAME}] OAuth callback error:`, err);
    res.status(500).json({
      error: 'server_error',
      error_description: 'Internal error during token exchange',
    });
  }
});

// In-memory session store: sessionId → transport
// One transport (and one McpServer) per session
const transports: Record<string, StreamableHTTPServerTransport> = {};

// TRNS-01 + TRNS-02: POST /mcp — session-aware MCP request handler
app.post('/mcp', bearerAuth, jwtContextMiddleware, async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;

  // Existing session: route to its transport
  if (sessionId && transports[sessionId]) {
    await transports[sessionId].handleRequest(req, res, req.body);
    return;
  }

  // New session: must be an initialize request
  if (!sessionId && isInitializeRequest(req.body)) {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true, // JSON responses (not SSE) — Joule + Claude Desktop
      enableDnsRebindingProtection: true, // AUTH-06: protect against DNS rebinding attacks
      onsessioninitialized: (id) => {
        transports[id] = transport;
        // Store the validated XSUAA token in the TokenManager for proactive refresh
        if (req.auth) {
          tokenManager.store(id, req.auth.token, undefined, req.auth.expiresAt ?? 0);
        }
      },
    });

    // Clean up session on transport close
    transport.onclose = () => {
      const sid = transport.sessionId;
      if (sid) {
        tokenManager.clear(sid);
        if (transports[sid]) {
          delete transports[sid];
        }
      }
    };

    const server = createMcpServer(); // One McpServer instance per session
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
    return;
  }

  // Session ID provided but not found
  if (sessionId) {
    res.status(404).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Session not found' },
      id: null,
    });
    return;
  }

  // No session ID and not an initialize request
  res.status(400).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Bad Request: missing session ID or not an initialize request' },
    id: null,
  });
});

// TRNS-01: GET /mcp — SSE stream for session or server info
app.get('/mcp', bearerAuth, jwtContextMiddleware, async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId && transports[sessionId]) {
    await transports[sessionId].handleRequest(req, res);
    return;
  }
  // No session: return server info (useful for discovery)
  res.json({ name: SERVER_NAME, version: SERVER_VERSION, transport: 'streamable-http' });
});

// TRNS-01: DELETE /mcp — session termination
app.delete('/mcp', bearerAuth, async (req, res) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId && transports[sessionId]) {
    tokenManager.clear(sessionId);
    await transports[sessionId].handleRequest(req, res);
    delete transports[sessionId];
    return;
  }
  res.status(404).json({ error: 'Session not found' });
});

// TRNS-01: HEAD /mcp — Joule compatibility probe (public, no auth)
app.head('/mcp', (_req, res) => res.status(200).end());

// Periodic cleanup of expired auth codes and pending authorizations.
// Prevents unbounded memory growth from abandoned authorization flows.
setInterval(() => cleanupExpiredEntries(AUTH_CODE_TTL_MS), AUTH_CODE_TTL_MS);

// Start server
app.listen(port, () => {
  console.error(`[${SERVER_NAME}] MCP server running on http://localhost:${port}`);
  console.error(`[${SERVER_NAME}] Health: http://localhost:${port}/health`);
  console.error(`[${SERVER_NAME}] MCP endpoint: http://localhost:${port}/mcp`);
  console.error(`[${SERVER_NAME}] OAuth proxy: XSUAA ${xsuaaCredentials.url}`);
  console.error(
    `[${SERVER_NAME}] OAuth metadata: ${appBaseUrl}/.well-known/oauth-authorization-server`,
  );
});
