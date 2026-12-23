import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Db } from '../db/client';

/** What every tool call knows: who is asking, and the database. */
export interface ToolContext {
  db: Db;
  studentId: string;
  now: () => Date;
}

export const SERVER_INFO = { name: 'sprout', version: '0.1.0' } as const;

/** Builds the MCP server for one signed-in student. Tools are added in the next PR. */
export function createSproutServer(_ctx: ToolContext): McpServer {
  return new McpServer(SERVER_INFO);
}
