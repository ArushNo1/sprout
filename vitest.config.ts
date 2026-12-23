import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // Tests run in Node, which has no `cloudflare:` modules.
      'cloudflare:workers': resolve(import.meta.dirname, 'test/helpers/cloudflare-workers.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 30_000,
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
  },
});
