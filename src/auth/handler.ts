import { AuthorizationError, CimdFetchError, authorizationErrorRedirect } from '@cloudflare/workers-oauth-provider';
import type { ClosableDb } from '../db/client';
import { upsertStudent } from '../db/students';
import type { Env, SproutProps } from '../env';
import { GoogleSignInError, exchangeGoogleCode, fetchGoogleProfile, googleAuthorizeUrl, makePkce } from './google';
import { consentPage, errorPage } from './pages';

/** Sprout grants one scope: use this student's Sprout data. */
export const SPROUT_SCOPE = 'sprout-learn';

export interface AuthDeps {
  openDb(env: Env): ClosableDb;
  fetch?: typeof fetch;
}

/**
 * The sign-in pages. Claude (the OAuth client) sends the person here; the
 * library handles discovery, registration and tokens, and this code owns the
 * three pages in between:
 *
 *   GET  /authorize  validate Claude's request, show the consent page
 *   POST /authorize  on Allow, send the browser to Google
 *   GET  /callback   Google sends the browser back; find or create the
 *                    student, then hand Claude its authorization code
 *
 * Everything else (/, /health, unknown paths) falls through to `fallback`.
 */
export function createAuthHandler(deps: AuthDeps, fallback: (request: Request) => Response) {
  return {
    async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
      const url = new URL(request.url);
      try {
        if (url.pathname === '/authorize' && request.method === 'GET') return await showConsent(request, env);
        if (url.pathname === '/authorize' && request.method === 'POST') return await submitConsent(request, env);
        if (url.pathname === '/callback' && request.method === 'GET') return await googleCallback(request, env, ctx, deps);
        return fallback(request);
      } catch (error) {
        return renderError(error);
      }
    },
  };
}

async function showConsent(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const authRequest = await oauth.parseAuthRequest(request);
  const details = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  consent.headers.set('content-type', 'text/html; charset=utf-8');
  return new Response(consentPage(details, consent.handle), { headers: consent.headers });
}

async function submitConsent(request: Request, env: Env): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const form = await request.formData();
  const handle = String(form.get('handle') ?? '');
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle);
    denied.headers.set('location', denied.redirectTo);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(request, handle);
  const pkce = await makePkce();
  const upstream = await oauth.beginUpstream(approved.request, {
    data: { verifier: pkce.verifier },
    headers: approved.headers,
  });
  upstream.headers.set(
    'location',
    googleAuthorizeUrl({
      clientId: env.GOOGLE_CLIENT_ID,
      redirectUri: callbackUrl(env),
      state: upstream.state,
      codeChallenge: pkce.challenge,
    }),
  );
  return new Response(null, { status: 302, headers: upstream.headers });
}

async function googleCallback(request: Request, env: Env, ctx: ExecutionContext, deps: AuthDeps): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  // Refuses unless the state matches the cookie this browser got on Allow.
  const { request: original, data, headers } = await oauth.finishUpstream<{ verifier: string }>(request);
  const params = new URL(request.url).searchParams;
  const code = params.get('code');

  if (params.get('error') || !code) {
    headers.set('location', authorizationErrorRedirect(original, 'access_denied', 'Google sign-in was cancelled'));
    return new Response(null, { status: 302, headers });
  }

  let studentId: string;
  try {
    const googleToken = await exchangeGoogleCode({
      code,
      codeVerifier: data.verifier,
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: callbackUrl(env),
      fetch: deps.fetch,
    });
    const profile = await fetchGoogleProfile(googleToken, deps.fetch);
    const db = deps.openDb(env);
    try {
      studentId = await upsertStudent(db, profile);
    } finally {
      ctx.waitUntil(db.close());
    }
  } catch (error) {
    if (!(error instanceof GoogleSignInError)) console.error('sign-in failed', error);
    headers.set('location', authorizationErrorRedirect(original, 'server_error', 'Sign-in could not be completed'));
    return new Response(null, { status: 302, headers });
  }

  const props: SproutProps = { studentId };
  const { redirectTo } = await oauth.completeAuthorization({
    request: original,
    userId: studentId,
    metadata: {},
    scope: [SPROUT_SCOPE],
    props,
  });
  headers.set('location', redirectTo);
  return new Response(null, { status: 302, headers });
}

export function callbackUrl(env: Env): string {
  return `${env.PUBLIC_URL.replace(/\/+$/, '')}/callback`;
}

function renderError(error: unknown): Response {
  // A validated client and redirect URI: tell the client what went wrong.
  if (error instanceof AuthorizationError && error.redirectTo) {
    return Response.redirect(error.redirectTo, 302);
  }
  // Anything else is shown here, never redirected: the client isn't trusted yet.
  if (error instanceof AuthorizationError || error instanceof CimdFetchError) {
    const message =
      error instanceof AuthorizationError ? error.description : 'The app asking to connect could not be verified.';
    return new Response(errorPage(message), {
      status: 400,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
  throw error;
}
