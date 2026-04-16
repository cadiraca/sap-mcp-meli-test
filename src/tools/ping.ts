import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

export function registerPingTool(server: McpServer): void {
  server.registerTool(
    'ping',
    {
      title: 'Ping',
      description:
        'Health check stub tool. Returns server timestamp and optional echo message. ' +
        'Use this to verify the MCP pipeline is working before running bank statement tools.',
      inputSchema: z.object({
        message: z.string().optional().describe('Optional echo message'),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ message }) => {
      const result = {
        pong: true,
        timestamp: new Date().toISOString(),
        echo: message ?? null,
        server: 'bank-statement-mcp-server',
        version: '1.0.0',
      };

      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
      };
    },
  );
}
