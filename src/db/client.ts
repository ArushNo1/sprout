import { Client } from '@neondatabase/serverless';

/** Anything that can run one SQL statement with $1-style parameters. */
export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

/**
 * The database as the rest of Sprout sees it. Production uses Neon; tests use
 * PGlite (real Postgres compiled to WebAssembly), so the same SQL runs in both.
 */
export interface Db extends Queryable {
  /** Runs `fn` in one transaction: everything commits together or nothing does. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  /** Runs a script of several statements with no parameters (migrations). */
  exec(sql: string): Promise<void>;
}

export interface ClosableDb extends Db {
  close(): Promise<void>;
}

/**
 * A Neon connection for one request. Workers can't keep a connection open
 * between requests, so each request opens one over WebSockets the first time
 * it queries, and the caller closes it when the response is done.
 */
export function neonDb(connectionString: string): ClosableDb {
  const client = new Client(connectionString);
  let connecting: Promise<void> | undefined;
  const ready = () => (connecting ??= client.connect());

  const query: Queryable['query'] = async (text, params) => {
    await ready();
    const result = await client.query(text, params as unknown[] | undefined);
    return { rows: result.rows as never[] };
  };

  return {
    query,
    async transaction(fn) {
      await ready();
      await client.query('begin');
      try {
        const out = await fn({ query });
        await client.query('commit');
        return out;
      } catch (error) {
        await client.query('rollback');
        throw error;
      }
    },
    async exec(sql) {
      await ready();
      await client.query(sql);
    },
    async close() {
      if (connecting) await client.end();
    },
  };
}
