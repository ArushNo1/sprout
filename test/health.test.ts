import { describe, expect, it } from 'vitest';
import { handleRequest } from '../src/index';

describe('health check', () => {
  it('answers on / and /health', async () => {
    for (const path of ['/', '/health']) {
      const res = handleRequest(new Request(`https://sprout.test${path}`));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ name: 'sprout-learn', ok: true });
    }
  });

  it('404s anything else', () => {
    expect(handleRequest(new Request('https://sprout.test/nope')).status).toBe(404);
  });
});

describe('icon and home page', () => {
  it('serves the icon as a PNG at /favicon.ico and /icon.png', async () => {
    for (const path of ['/favicon.ico', '/icon.png']) {
      const res = handleRequest(new Request(`https://sprout.test${path}`));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect([...bytes.slice(1, 4)].map((b) => String.fromCharCode(b)).join('')).toBe('PNG');
    }
  });

  it('gives browsers a titled page that links the icon', async () => {
    const res = handleRequest(new Request('https://sprout.test/', { headers: { accept: 'text/html' } }));
    const html = await res.text();
    expect(html).toContain('<title>Sprout Learn</title>');
    expect(html).toContain('rel="icon"');
  });
});
