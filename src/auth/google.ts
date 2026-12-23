/**
 * The "Sign in with Google" step. Sprout asks Google only for openid, email
 * and profile, which are non-sensitive scopes, so the Google app doesn't need
 * Google's verification review. Sprout keeps no Google tokens: it reads who
 * the person is once and throws the token away.
 */

export const GOOGLE_SCOPES = ['openid', 'email', 'profile'] as const;

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

export class GoogleSignInError extends Error {}

export function googleAuthorizeUrl(options: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set('client_id', options.clientId);
  url.searchParams.set('redirect_uri', options.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_SCOPES.join(' '));
  url.searchParams.set('state', options.state);
  url.searchParams.set('code_challenge', options.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

/** Trades Google's one-time code for an access token. */
export async function exchangeGoogleCode(options: {
  code: string;
  codeVerifier: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: typeof fetch;
}): Promise<string> {
  const doFetch = options.fetch ?? fetch;
  const res = await doFetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: options.code,
      code_verifier: options.codeVerifier,
      client_id: options.clientId,
      client_secret: options.clientSecret,
      redirect_uri: options.redirectUri,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (!res.ok || typeof body.access_token !== 'string') {
    throw new GoogleSignInError(`Google token exchange failed (${res.status}${body.error ? `: ${body.error}` : ''})`);
  }
  return body.access_token;
}

/** Reads who signed in. Requires a verified email, so nobody signs up as someone else's address. */
export async function fetchGoogleProfile(
  accessToken: string,
  doFetch: typeof fetch = fetch,
): Promise<{ sub: string; email: string; name?: string }> {
  const res = await doFetch(USERINFO_URL, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new GoogleSignInError(`Google profile request failed (${res.status})`);
  const body = (await res.json()) as { sub?: unknown; email?: unknown; email_verified?: unknown; name?: unknown };
  if (typeof body.sub !== 'string' || typeof body.email !== 'string') {
    throw new GoogleSignInError('Google profile is missing sub or email');
  }
  if (body.email_verified !== true) throw new GoogleSignInError('Google account email is not verified');
  return { sub: body.sub, email: body.email, name: typeof body.name === 'string' ? body.name : undefined };
}

/** PKCE: a random verifier and its SHA-256 challenge, base64url-encoded. */
export async function makePkce(): Promise<{ verifier: string; challenge: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const verifier = base64url(bytes);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
