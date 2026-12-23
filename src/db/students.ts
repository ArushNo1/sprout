import type { Queryable } from './client';

export interface GoogleProfile {
  sub: string;
  email: string;
  name?: string;
}

/**
 * Finds or creates the student for a Google account and returns their id.
 * Google's `sub` is the key, because an email address can change; the email
 * and name are refreshed on every sign-in.
 */
export async function upsertStudent(db: Queryable, profile: GoogleProfile): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `insert into student (google_sub, email, name)
     values ($1, $2, $3)
     on conflict (google_sub) do update
       set email = excluded.email, name = excluded.name, last_seen_at = now()
     returning id`,
    [profile.sub, profile.email, profile.name ?? null],
  );
  return rows[0]!.id;
}
