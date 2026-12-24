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
