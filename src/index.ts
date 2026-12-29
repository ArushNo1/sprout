import OAuthProvider from '@cloudflare/workers-oauth-provider';
import { type AuthDeps, SPROUT_SCOPE, createAuthHandler } from './auth/handler';
import { ICON_192_PNG, ICON_48_PNG, pngResponse } from './brand/icon';
import { neonDb } from './db/client';
import type { Env } from './env';
import { createMcpHandler } from './mcp/handler';

export type { Env } from './env';

/** A tiny page for browsers, so the Worker's address has a title and Sprout's icon wherever it's shown. */
const HOME_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sprout Learn</title><link rel="icon" type="image/png" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png"></head>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:30rem;margin:3rem auto;padding:0 1rem">
<h1>Sprout Learn</h1><p>This is Sprout Learn's server. To use it, add Sprout Learn in Claude.</p>
<p><a href="https://github.com/ArushNo1/sprout#readme">How to add it</a></p></body></html>`;

/** Plain routes that need no sign-in. */
export function handleRequest(request: Request): Response {
  const url = new URL(request.url);
  if (url.pathname === '/favicon.ico') return pngResponse(ICON_48_PNG);
  if (url.pathname === '/icon.png') return pngResponse(ICON_192_PNG);
  if (url.pathname === '/' && (request.headers.get('accept') ?? '').includes('text/html')) {
    return new Response(HOME_HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
  if (url.pathname === '/' || url.pathname === '/health') {
    return Response.json({ name: 'sprout-learn', ok: true });
  }
  return new Response('Not found', { status: 404 });
}

const defaultDeps: AuthDeps = { openDb: (env) => neonDb(env.DATABASE_URL) };

/**
 * Sprout is its own OAuth server toward Claude. Claude registers itself
 * (dynamic registration or a client metadata document), sends the student to
 * /authorize, and gets a Sprout token it presents on every /mcp request.
 * The provider is built on first use because the resource URL comes from env.
 */
export function buildProvider(env: Pick<Env, 'PUBLIC_URL'>, deps: AuthDeps = defaultDeps): OAuthProvider<Env> {
  const origin = env.PUBLIC_URL.replace(/\/+$/, '');
  return new OAuthProvider<Env>({
    apiRoute: '/mcp',
    apiHandler: createMcpHandler(deps.openDb),
    defaultHandler: createAuthHandler(deps, handleRequest),
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/token',
    clientRegistrationEndpoint: '/register',
    clientIdMetadataDocumentEnabled: true,
    scopesSupported: [SPROUT_SCOPE],
    requiredScopes: [SPROUT_SCOPE],
    resourceMetadata: { resource: `${origin}/mcp` },
    // A student who studies at least every 60 days never has to sign in again.
    refreshTokenIdleTTL: 60 * 24 * 60 * 60,
  });
}

let cached: { origin: string; provider: OAuthProvider<Env> } | undefined;

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (!cached || cached.origin !== env.PUBLIC_URL) {
      cached = { origin: env.PUBLIC_URL, provider: buildProvider(env) };
    }
    return cached.provider.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
