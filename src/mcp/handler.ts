import type { OAuthResourceContext } from '@cloudflare/workers-oauth-provider';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { ClosableDb } from '../db/client';
import type { Env, SproutProps } from '../env';
import { createSproutServer } from './server';

/**
 * The /mcp endpoint. The OAuth library has already checked the bearer token
 * before this runs, and `ctx.props.studentId` says whose data this is.
 *
 * Each request gets a fresh MCP server and database connection (stateless
 * mode). Nothing is kept in memory between requests, so any Worker instance
 * can answer any request.
 */
export function createMcpHandler(openDb: (env: Env) => ClosableDb) {
  return {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      // The library sets props from the token; the Worker types can't express that.
      const { studentId } = (ctx as OAuthResourceContext<SproutProps>).props;
      if (request.method !== 'POST') {
        // Stateless servers have no stream to resume and no session to end.
        return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
      }
      const db = openDb(env);
      const server = createSproutServer({ db, studentId, now: () => new Date() });
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      try {
        await server.connect(transport);
        return await transport.handleRequest(request);
      } finally {
        ctx.waitUntil(Promise.allSettled([server.close(), db.close()]));
      }
    },
  };
}
