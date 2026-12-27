import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerToolRoutes } from '../routers/tool.router.js';
import type { ServerDependencies } from './tool-handler.js';

export type { ServerDependencies } from './tool-handler.js';

export function createMcpServer(deps: ServerDependencies): McpServer {
  const server = new McpServer({
    name: 'community-bridge-mcp',
    version: '1.0.0',
  });

  registerToolRoutes(server, deps);
  return server;
}
