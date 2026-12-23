import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { versionFromFileName, type Migration } from '../src/db/migrate.ts';

export const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url).pathname;

/** Reads migrations/NNNN_name.sql files, in order. */
export function loadMigrations(dir = MIGRATIONS_DIR): Migration[] {
  return readdirSync(dir)
    .map((file) => ({ file, version: versionFromFileName(file) }))
    .filter((f): f is { file: string; version: string } => f.version !== null)
    .sort((a, b) => a.version.localeCompare(b.version))
    .map(({ file, version }) => ({ version, sql: readFileSync(join(dir, file), 'utf8') }));
}
