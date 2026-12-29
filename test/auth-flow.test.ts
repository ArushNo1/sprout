import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { buildProvider } from '../src/index';
import { freshDb } from './helpers/db';
import { memoryKv } from './helpers/kv';
import { CookieJar, fakeGoogle, keepOpen, pkcePair, testCtx } from './helpers/worker';

const ORIGIN = 'https://sprout.test';
const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

async function setup() {
  const { db } = await freshDb();
  const google = fakeGoogle({ sub: 'google-123', email: 'student@umd.edu', name: 'Test Student' });
  const env = {
    PUBLIC_URL: ORIGIN,
    DATABASE_URL: 'unused',
    GOOGLE_CLIENT_ID: 'google-client-id',
    GOOGLE_CLIENT_SECRET: 'google-client-secret',
    OAUTH_KV: memoryKv(),
  } as Env;
  const provider = buildProvider(env, { openDb: () => keepOpen(db), fetch: google.fetch });
  const call = async (input: string, init?: RequestInit) => {
    const ctx = testCtx();
    const res = await provider.fetch(new Request(new URL(input, ORIGIN), init), env, ctx);
    await ctx.settle();
    return res;
  };
  return { db, google, call };
}

/** Walks the whole connect flow the way claude.ai does, and returns a Sprout access token. */
async function connect(t: Awaited<ReturnType<typeof setup>>) {
  const reg = await t.call('/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Claude',
      redirect_uris: [CLAUDE_CALLBACK],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  });
  expect(reg.status).toBe(201);
  const { client_id } = (await reg.json()) as { client_id: string };

  const pkce = await pkcePair();
  const jar = new CookieJar();
  const authorize = new URL('/authorize', ORIGIN);
  for (const [k, v] of Object.entries({
    response_type: 'code',
    client_id,
    redirect_uri: CLAUDE_CALLBACK,
    code_challenge: pkce.challenge,
    code_challenge_method: 'S256',
    state: 'claude-state',
    scope: 'sprout-learn',
    resource: `${ORIGIN}/mcp`,
  })) authorize.searchParams.set(k, v);

  // 1. Consent page.
  const consent = await t.call(authorize.toString());
  expect(consent.status).toBe(200);
  jar.take(consent);
  const html = await consent.text();
  expect(html).toContain('Connect Sprout Learn to Claude');
  expect(html).toContain('Continue with Google');
  // Claude's own host gets no warning and no raw ids or hosts.
  expect(html).not.toContain('class="note"');
  expect(html).not.toContain(client_id);
  const handle = /name="handle" value="([^"]+)"/.exec(html)![1]!;

  // 2. Allow: off to Google.
  const allow = await t.call('/authorize', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: jar.header() },
    body: new URLSearchParams({ handle, decision: 'approve' }),
  });
  expect(allow.status).toBe(302);
  jar.take(allow);
  const toGoogle = new URL(allow.headers.get('location')!);
  expect(toGoogle.origin).toBe('https://accounts.google.com');
  expect(toGoogle.searchParams.get('scope')).toBe('openid email profile');
  expect(toGoogle.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/callback`);

  // 3. Google sends the browser back.
  const back = await t.call(`/callback?code=google-code&state=${toGoogle.searchParams.get('state')}`, {
    headers: { cookie: jar.header() },
  });
  expect(back.status).toBe(302);
  const toClaude = new URL(back.headers.get('location')!);
  expect(`${toClaude.origin}${toClaude.pathname}`).toBe(CLAUDE_CALLBACK);
  expect(toClaude.searchParams.get('state')).toBe('claude-state');
  const code = toClaude.searchParams.get('code')!;
  expect(code).toBeTruthy();

  // 4. Claude trades the code for a token.
  const token = await t.call('/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: CLAUDE_CALLBACK,
      client_id,
      code_verifier: pkce.verifier,
      resource: `${ORIGIN}/mcp`,
    }),
  });
  expect(token.status).toBe(200);
  const tokens = (await token.json()) as { access_token: string; refresh_token?: string; scope?: string };
  return { ...tokens, client_id };
}

const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
};

describe('connecting Sprout from Claude', () => {
  it('publishes OAuth metadata', async () => {
    const t = await setup();
    const meta = await t.call('/.well-known/oauth-authorization-server');
    expect(meta.status).toBe(200);
    const body = (await meta.json()) as Record<string, unknown>;
    expect(body.authorization_endpoint).toBe(`${ORIGIN}/authorize`);
    expect(body.registration_endpoint).toBe(`${ORIGIN}/register`);
    expect(body.code_challenge_methods_supported).toContain('S256');
  });

  it('turns away /mcp without a token and points at the metadata', async () => {
    const t = await setup();
    const res = await t.call('/mcp', { method: 'POST', body: JSON.stringify(initialize) });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/resource_metadata=/);
  });

  it('signs in with Google end to end and serves MCP with the token', async () => {
    const t = await setup();
    const { access_token, refresh_token } = await connect(t);
    expect(refresh_token).toBeTruthy();

    // Google saw PKCE and Sprout's own client credentials.
    const exchange = t.google.calls.find((c) => c.url.endsWith('/token'))!;
    const sent = new URLSearchParams(exchange.body);
    expect(sent.get('client_id')).toBe('google-client-id');
    expect(sent.get('code_verifier')).toBeTruthy();

    // The student row exists.
    const students = await t.db.query<{ email: string }>('select email from student');
    expect(students.rows).toEqual([{ email: 'student@umd.edu' }]);

    const res = await t.call('/mcp', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${access_token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(initialize),
    });
    expect(res.status).toBe(200);
    const rpc = (await res.json()) as { result: { serverInfo: { name: string; title?: string; icons?: { src: string }[] } } };
    expect(rpc.result.serverInfo.name).toBe('sprout-learn');
    expect(rpc.result.serverInfo.title).toBe('Sprout Learn');
    expect(rpc.result.serverInfo.icons?.[0]?.src).toMatch(/^data:image\/png;base64,/);
  });

  it('sends the student back to Claude with access_denied on Deny', async () => {
    const t = await setup();
    const reg = await t.call('/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CLAUDE_CALLBACK], token_endpoint_auth_method: 'none' }),
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const pkce = await pkcePair();
    const jar = new CookieJar();
    const consent = await t.call(
      `/authorize?response_type=code&client_id=${client_id}&redirect_uri=${encodeURIComponent(CLAUDE_CALLBACK)}` +
        `&code_challenge=${pkce.challenge}&code_challenge_method=S256&state=s1&scope=sprout-learn`,
    );
    jar.take(consent);
    const handle = /name="handle" value="([^"]+)"/.exec(await consent.text())![1]!;
    const deny = await t.call('/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: jar.header() },
      body: new URLSearchParams({ handle, decision: 'deny' }),
    });
    expect(deny.status).toBe(302);
    const location = new URL(deny.headers.get('location')!);
    expect(location.searchParams.get('error')).toBe('access_denied');
    expect(location.searchParams.get('state')).toBe('s1');
  });

  it('refuses a consent form posted without the browser cookie', async () => {
    const t = await setup();
    const reg = await t.call('/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CLAUDE_CALLBACK], token_endpoint_auth_method: 'none' }),
    });
    const { client_id } = (await reg.json()) as { client_id: string };
    const pkce = await pkcePair();
    const consent = await t.call(
      `/authorize?response_type=code&client_id=${client_id}&redirect_uri=${encodeURIComponent(CLAUDE_CALLBACK)}` +
        `&code_challenge=${pkce.challenge}&code_challenge_method=S256&state=s1&scope=sprout-learn`,
    );
    const handle = /name="handle" value="([^"]+)"/.exec(await consent.text())![1]!;
    const forged = await t.call('/authorize', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ handle, decision: 'approve' }),
    });
    expect(forged.status).toBe(400);
    expect(forged.headers.get('location')).toBeNull();
  });

  it('shows an error page, not a redirect, for an unknown client', async () => {
    const t = await setup();
    const res = await t.call(
      `/authorize?response_type=code&client_id=nope&redirect_uri=${encodeURIComponent('https://evil.example/cb')}&state=x`,
    );
    expect(res.status).toBe(400);
    expect(res.headers.get('location')).toBeNull();
  });
});
