import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SERVER_NAME, SERVER_VERSION } from './constants.js';
import { registerPingTool } from './tools/ping.js';
import { registerAllBankStatementTools } from './tools/bank-statement-tools.js';

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  registerPingTool(server);
  registerAllBankStatementTools(server);

  return server;
}
