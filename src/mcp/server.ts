import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Db } from '../db/client';
import { registerTools } from './tools';

/** What every tool call knows: who is asking, and the database. */
export interface ToolContext {
  db: Db;
  studentId: string;
  now: () => Date;
}

export const SERVER_INFO = { name: 'sprout', version: '0.1.0' } as const;

/** Builds the MCP server for one signed-in student. */
export function createSproutServer(ctx: ToolContext): McpServer {
  const server = new McpServer(SERVER_INFO);
  registerTools(server, ctx);
  return server;
}
