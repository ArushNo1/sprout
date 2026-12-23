import { PGlite } from '@electric-sql/pglite';
import type { Db, Queryable } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrate';
import { loadMigrations } from '../../scripts/load-migrations';

/** Wraps PGlite in Sprout's Db interface. */
export function pgliteDb(pg: PGlite): Db {
  const query: Queryable['query'] = async (text, params) => {
    const result = await pg.query(text, params as unknown[] | undefined);
    return { rows: result.rows as never[] };
  };
  return {
    query,
    transaction: (fn) =>
      pg.transaction(async (tx) =>
        fn({
          query: async (text, params) => {
            const result = await tx.query(text, params as unknown[] | undefined);
            return { rows: result.rows as never[] };
          },
        }),
      ),
    exec: async (sql) => {
      await pg.exec(sql);
    },
  };
}

/** A fresh in-memory Postgres with every migration applied. */
export async function freshDb(): Promise<{ db: Db; pg: PGlite }> {
  const pg = new PGlite();
  const db = pgliteDb(pg);
  await runMigrations(db, loadMigrations());
  return { db, pg };
}

/** Inserts a student and returns their id. */
export async function makeStudent(db: Db, sub = 'google-sub-1'): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    'insert into student (google_sub, email, name) values ($1, $2, $3) returning id',
    [sub, `${sub}@example.com`, 'Test Student'],
  );
  return rows[0]!.id;
}
