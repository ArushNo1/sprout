import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSite } from '../scripts/site';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('public pages', () => {
  it('match PRIVACY.md (run `npm run site` if this fails)', () => {
    for (const [name, html] of Object.entries(buildSite(read('PRIVACY.md')))) expect(read(`site/${name}`), name).toBe(html);
  });
});
