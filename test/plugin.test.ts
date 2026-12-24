import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const json = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const PLACEHOLDER = /REPLACE_WITH_YOUR_DOMAIN/i;

/** Read as text, so the test doesn't depend on the `cf` package to load the config. */
function publicUrl(): string {
  const text = readFileSync(join(root, 'cloudflare.config.ts'), 'utf8');
  const url = text.match(/PUBLIC_URL:\s*bindings\.text\(\s*["']([^"']+)["']/)?.[1];
  if (!url) throw new Error('PUBLIC_URL not found in cloudflare.config.ts');
  return url;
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
    const skill = readFileSync(join(root, dir, 'skills/sprout-learn/SKILL.md'), 'utf8');
    expect(skill).toMatch(/^---\nname: sprout-learn\ndescription: .+\n---\n/);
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

  it('points the bundled connector at the same Worker as cloudflare.config.ts', () => {
    const url = mcp.mcpServers['sprout-learn'].url as string;
    expect(mcp.mcpServers['sprout-learn'].type).toBe('http');
    expect(url).toMatch(/^https:\/\/[^/]+\/mcp$/);
    const origin = publicUrl().replace(/\/+$/, '');
    // Both stay placeholders until the first deploy; once either is real, they must agree.
    if (!PLACEHOLDER.test(url) || !PLACEHOLDER.test(origin)) {
      expect(url).toBe(`${origin}/mcp`);
    }
  });
});
