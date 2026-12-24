import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ICON_192_PNG } from '../brand/icon';
import type { Db } from '../db/client';
import { registerTools } from './tools';

/** What every tool call knows: who is asking, and the database. */
export interface ToolContext {
  db: Db;
  studentId: string;
  now: () => Date;
}

/** Name, title and icon that clients show for the connector. The icon is inline so it needs no extra request. */
export const SERVER_INFO = {
  name: 'sprout-learn',
  title: 'Sprout Learn',
  version: '0.1.0',
  description: 'Study a course with Claude, with your progress kept between chats.',
  websiteUrl: 'https://learn.sproutlearn.tech',
  icons: [{ src: `data:image/png;base64,${ICON_192_PNG}`, mimeType: 'image/png', sizes: ['192x192'] }],
};

/** Sent to clients that read server instructions. The same format also rides in every start_session result. */
export const SERVER_INSTRUCTIONS = [
  'Sprout stores a student\'s courses and study progress and decides what to study next.',
  'To add a course: read the student\'s files, write a node bank, and call save_course.',
  'To study: call start_session, teach and check what it returns, then send the block\'s graded answers to record_results.',
  'The server decides states, recall timing and what comes next.',
].join(' ');

/** Builds the MCP server for one signed-in student. */
export function createSproutServer(ctx: ToolContext): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: SERVER_INSTRUCTIONS });
  registerTools(server, ctx);
  return server;
}
