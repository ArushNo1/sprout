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

export interface StudentData {
  id: string;
  email: string;
  courses: number;
  attempts: number;
}

/** The accounts signed in with this email address, with how much each has stored. */
export async function findStudentsByEmail(db: Queryable, email: string): Promise<StudentData[]> {
  const { rows } = await db.query<StudentData>(
    `select s.id, s.email,
            (select count(*)::int from course c where c.student_id = s.id) as courses,
            (select count(*)::int from attempt a where a.student_id = s.id) as attempts
       from student s where lower(s.email) = lower($1) order by s.created_at`,
    [email],
  );
  return rows;
}

/**
 * Permanently deletes a student. Every table that holds their data references
 * `student` with `on delete cascade`, so this one row takes all of it.
 */
export async function deleteStudent(db: Queryable, id: string): Promise<void> {
  await db.query('delete from student where id = $1', [id]);
}
