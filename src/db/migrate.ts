import type { Db } from './client';

/** One numbered SQL file from migrations/, e.g. version "0001_init". */
export interface Migration {
  version: string;
  sql: string;
}

/**
 * Applies every migration that hasn't run yet, in version order, each in its
 * own transaction, and records it in schema_migrations. Safe to run again:
 * anything already applied is skipped. Returns the versions it applied.
 */
export async function runMigrations(db: Db, migrations: Migration[]): Promise<string[]> {
  await db.exec(`
    create table if not exists schema_migrations (
      version     text primary key,
      applied_at  timestamptz not null default now()
    )
  `);
  const { rows } = await db.query<{ version: string }>('select version from schema_migrations');
  const done = new Set(rows.map((r) => r.version));

  const applied: string[] = [];
  const ordered = [...migrations].sort((a, b) => a.version.localeCompare(b.version));
  for (const m of ordered) {
    if (done.has(m.version)) continue;
    await db.exec(`begin;\n${m.sql}\n;insert into schema_migrations (version) values ('${m.version.replace(/'/g, "''")}');\ncommit;`)
      .catch(async (error) => {
        await db.exec('rollback').catch(() => {});
        throw new Error(`Migration ${m.version} failed: ${(error as Error).message}`);
      });
    applied.push(m.version);
  }
  return applied;
}

/** Turns a file name like "0001_init.sql" into its version, or null if it isn't a migration. */
export function versionFromFileName(fileName: string): string | null {
  const match = /^(\d{4}_[a-z0-9_]+)\.sql$/.exec(fileName);
  return match ? match[1]! : null;
}
