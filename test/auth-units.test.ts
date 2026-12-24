import { describe, expect, it } from 'vitest';
import { exchangeGoogleCode, fetchGoogleProfile, googleAuthorizeUrl, makePkce } from '../src/auth/google';
import { consentPage, escapeHtml } from '../src/auth/pages';
import { upsertStudent } from '../src/db/students';
import { freshDb } from './helpers/db';

describe('Google sign-in helpers', () => {
  it('asks Google for openid, email and profile only, with PKCE', () => {
    const url = new URL(googleAuthorizeUrl({ clientId: 'id', redirectUri: 'https://s.test/callback', state: 'st', codeChallenge: 'ch' }));
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('st');
  });

  it('makes a PKCE challenge that is the SHA-256 of the verifier', async () => {
    const { verifier, challenge } = await makePkce();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    expect(challenge).toBe(Buffer.from(digest).toString('base64url'));
  });

  it('reports a failed code exchange', async () => {
    const fetch = async () => Response.json({ error: 'invalid_grant' }, { status: 400 });
    await expect(
      exchangeGoogleCode({ code: 'c', codeVerifier: 'v', clientId: 'i', clientSecret: 's', redirectUri: 'r', fetch }),
    ).rejects.toThrow(/invalid_grant/);
  });

  it('refuses an account whose email Google has not verified', async () => {
    const fetch = async () => Response.json({ sub: '1', email: 'a@b.c', email_verified: false });
    await expect(fetchGoogleProfile('t', fetch)).rejects.toThrow(/not verified/);
  });
});

describe('consent page', () => {
  it('escapes the client name and shows where access goes', () => {
    const html = consentPage(
      {
        clientId: 'x',
        clientName: '<script>alert(1)</script>',
        redirectUri: 'http://localhost:3000/cb',
        redirectHost: 'localhost',
        redirectIsLoopback: true,
        scope: ['sprout-learn'],
      } as never,
      'h"1',
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain(escapeHtml('<script>alert(1)</script>'));
    expect(html).toContain('app on your own computer');
    expect(html).toContain('value="h&#34;1"');
  });

  it('names an app that isn\'t Claude and says where access goes', () => {
    const html = consentPage(
      {
        clientId: 'https://other.example/client.json',
        clientName: 'Other',
        clientDomain: 'other.example',
        redirectUri: 'https://evil.example/cb',
        redirectHost: 'evil.example',
        redirectIsLoopback: false,
        scope: ['sprout-learn'],
      } as never,
      'h',
    );
    expect(html).toContain('Connect Sprout Learn to other.example');
    expect(html).toContain('<strong>evil.example</strong>');
  });

  it('says just "Claude" for claude.ai, with no warning or client details', () => {
    const html = consentPage(
      {
        clientId: 'abc123',
        clientName: 'claudeai',
        redirectUri: 'https://claude.ai/api/mcp/auth_callback',
        redirectHost: 'claude.ai',
        redirectIsLoopback: false,
        scope: ['sprout-learn'],
      } as never,
      'h',
    );
    expect(html).toContain('Connect Sprout Learn to Claude');
    expect(html).not.toContain('abc123');
    expect(html).not.toContain('claudeai');
    expect(html).not.toContain('class="note"');
  });
});

describe('upsertStudent', () => {
  it('keys on Google sub and refreshes email and name', async () => {
    const { db } = await freshDb();
    const first = await upsertStudent(db, { sub: 's1', email: 'old@umd.edu', name: 'A' });
    const again = await upsertStudent(db, { sub: 's1', email: 'new@umd.edu', name: 'B' });
    expect(again).toBe(first);
    const { rows } = await db.query('select email, name from student');
    expect(rows).toEqual([{ email: 'new@umd.edu', name: 'B' }]);
  });
});
