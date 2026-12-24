import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const json = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const PLACEHOLDER = /REPLACE_WITH_YOUR_DOMAIN/i;

/** wrangler.jsonc allows // comments; strip whole-line ones before parsing. */
function publicUrl(): string {
  const text = readFileSync(join(root, 'wrangler.jsonc'), 'utf8')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  return JSON.parse(text).vars.PUBLIC_URL as string;
}

describe('plugin', () => {
  const marketplace = json('.claude-plugin/marketplace.json');
  const entry = marketplace.plugins[0];
  const dir = entry.source as string;
  const manifest = json(join(dir, '.claude-plugin/plugin.json'));
  const mcp = json(join(dir, '.mcp.json'));

  it('lists one plugin whose folder exists and whose names match', () => {
    expect(marketplace.plugins).toHaveLength(1);
    expect(dir.startsWith('./') && !dir.includes('..')).toBe(true);
    expect(existsSync(join(root, dir))).toBe(true);
    expect(manifest.name).toBe(entry.name);
  });

  it('bundles the teaching skill, with its name matching its folder', () => {
    const skill = readFileSync(join(root, dir, 'skills/sprout/SKILL.md'), 'utf8');
    expect(skill).toMatch(/^---\nname: sprout\ndescription: .+\n---\n/);
  });

  it('has a README of at least 40 words and a license, as the directory asks', () => {
    const words = readFileSync(join(root, dir, 'README.md'), 'utf8')
      .replace(/```[\s\S]*?```/g, '')
      .split(/\s+/)
      .filter(Boolean);
    expect(words.length).toBeGreaterThanOrEqual(40);
    expect(manifest.license).toBe('MIT');
    expect(existsSync(join(root, dir, 'LICENSE'))).toBe(true);
  });

  it('points the bundled connector at the same Worker as wrangler.jsonc', () => {
    const url = mcp.mcpServers.sprout.url as string;
    expect(mcp.mcpServers.sprout.type).toBe('http');
    expect(url).toMatch(/^https:\/\/[^/]+\/mcp$/);
    const origin = publicUrl().replace(/\/+$/, '');
    // Both stay placeholders until the first deploy; once either is real, they must agree.
    if (!PLACEHOLDER.test(url) || !PLACEHOLDER.test(origin)) {
      expect(url).toBe(`${origin}/mcp`);
    }
  });
});
