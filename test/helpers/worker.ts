import type { ClosableDb, Db } from '../../src/db/client';

/** A minimal ExecutionContext that collects waitUntil promises. */
export function testCtx(): ExecutionContext & { settle(): Promise<void> } {
  const pending: Promise<unknown>[] = [];
  return {
    waitUntil: (p: Promise<unknown>) => void pending.push(p),
    passThroughOnException: () => {},
    props: {},
    async settle() {
      await Promise.allSettled(pending);
    },
  } as unknown as ExecutionContext & { settle(): Promise<void> };
}

/** A Db whose close() does nothing, so one test database serves many requests. */
export function keepOpen(db: Db): ClosableDb {
  return { ...db, close: async () => {} };
}

/** Collects Set-Cookie headers and replays them, like a browser would (path and expiry ignored). */
export class CookieJar {
  private cookies = new Map<string, string>();
  take(res: Response): void {
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const eq = pair!.indexOf('=');
      const name = pair!.slice(0, eq).trim();
      const value = pair!.slice(eq + 1).trim();
      if (/max-age=0/i.test(line) || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

/** Fake Google endpoints: hands out one token and one profile. */
export function fakeGoogle(profile: { sub: string; email: string; name?: string; email_verified?: boolean }) {
  const calls: { url: string; body?: string }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, body: init?.body ? String(init.body) : undefined });
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'google-access-token', token_type: 'Bearer' });
    }
    if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
      return Response.json({ email_verified: true, ...profile });
    }
    return new Response('unexpected', { status: 500 });
  };
  return { fetch: fetchImpl, calls };
}

export async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = 'v'.repeat(20) + crypto.randomUUID() + crypto.randomUUID();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = Buffer.from(digest).toString('base64url');
  return { verifier, challenge };
}
