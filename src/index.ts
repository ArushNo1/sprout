/**
 * Sprout's Worker entry point.
 *
 * For now this only answers a health check. Sign-in (OAuth + Google) and the
 * MCP endpoint at /mcp arrive in the next PRs.
 */
export interface Env {
  PUBLIC_URL: string;
}

export function handleRequest(request: Request): Response {
  const url = new URL(request.url);
  if (url.pathname === '/' || url.pathname === '/health') {
    return Response.json({ name: 'sprout', ok: true });
  }
  return new Response('Not found', { status: 404 });
}

export default {
  async fetch(request: Request): Promise<Response> {
    return handleRequest(request);
  },
} satisfies ExportedHandler<Env>;
