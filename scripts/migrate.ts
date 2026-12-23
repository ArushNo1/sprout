/**
 * Applies pending migrations to the database in DATABASE_URL.
 *
 *   DATABASE_URL=postgres://... npm run migrate
 *
 * Use Neon's direct (unpooled) connection string for this.
 */
import { neonDb } from '../src/db/client.ts';
import { runMigrations } from '../src/db/migrate.ts';
import { loadMigrations } from './load-migrations.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Set DATABASE_URL to your Neon connection string.');
  process.exit(1);
}

const db = neonDb(url);
try {
  const applied = await runMigrations(db, loadMigrations());
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Already up to date.');
} finally {
  await db.close();
}
