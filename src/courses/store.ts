import type { Db, Queryable } from '../db/client';
import type { ValidNode } from './nodeBank';

export interface CourseRow {
  id: string;
  name: string;
}

/** Finds a student's course by name, ignoring case. Forgotten courses don't count. */
export async function findCourse(db: Queryable, studentId: string, name: string): Promise<CourseRow | null> {
  const { rows } = await db.query<CourseRow>(
    'select id, name from course where student_id = $1 and lower(name) = lower($2) and archived_at is null',
    [studentId, name.trim()],
  );
  return rows[0] ?? null;
}

export async function listCourseNames(db: Queryable, studentId: string): Promise<string[]> {
  const { rows } = await db.query<{ name: string }>(
    'select name from course where student_id = $1 and archived_at is null order by name',
    [studentId],
  );
  return rows.map((r) => r.name);
}

export interface SaveCourseResult {
  courseId: string;
  course: string;
  created: boolean;
  concepts: number;
  added: number;
  updated: number;
  /** Concepts left out of this save: hidden, with their progress kept. */
  archived: number;
  /** Concepts that were archived before and are back in this save. */
  restored: number;
}

/**
 * Stores a validated node bank, all in one transaction. Nothing is ever
 * deleted, so this needs no confirmation from the student.
 *
 * A new course gets every concept at state 0. Saving a course that already
 * exists updates it, matching concepts by id: a matched concept keeps its
 * progress and gets the new name, summary, checks and weight; a new id starts
 * at state 0; an id left out is archived (hidden, progress kept) and comes
 * back with its progress if a later save includes it again.
 */
export async function saveCourse(
  db: Db,
  input: { studentId: string; name: string; examDate: string | null; nodes: ValidNode[] },
): Promise<SaveCourseResult> {
  return db.transaction(async (tx) => {
    const existing = await findCourse(tx, input.studentId, input.name);
    let courseId: string;
    let previous = new Map<string, { id: string; archived: boolean }>(); // key -> node
    if (existing) {
      courseId = existing.id;
      // The stored name keeps its casing; a missing exam date keeps the old one.
      await tx.query('update course set exam_date = coalesce($2, exam_date), updated_at = now() where id = $1', [
        courseId,
        input.examDate,
      ]);
      const { rows } = await tx.query<{ id: string; key: string; archived: boolean }>(
        'select id, key, archived_at is not null as archived from node where course_id = $1',
        [courseId],
      );
      previous = new Map(rows.map((r) => [r.key, { id: r.id, archived: r.archived }]));
    } else {
      const { rows } = await tx.query<{ id: string }>(
        'insert into course (student_id, name, exam_date) values ($1, $2, $3) returning id',
        [input.studentId, input.name.trim(), input.examDate],
      );
      courseId = rows[0]!.id;
    }

    const kept = input.nodes.filter((n) => previous.has(n.id));
    const fresh = input.nodes.filter((n) => !previous.has(n.id));
    const savedIds = new Set(input.nodes.map((n) => n.id));
    const toArchive = [...previous].filter(([key, n]) => !savedIds.has(key) && !n.archived).map(([, n]) => n.id);
    const restored = kept.filter((n) => previous.get(n.id)!.archived).length;

    // Dependencies are rebuilt from the bank every save.
    if (existing) {
      await tx.query('delete from node_dependency where node_id in (select id from node where course_id = $1)', [courseId]);
    }
    // Archive first, so a concept that took an archived one's name doesn't collide.
    if (toArchive.length > 0) {
      await tx.query(
        `update node set archived_at = now()
         where id in (select (value #>> '{}')::uuid from jsonb_array_elements($1::jsonb))`,
        [JSON.stringify(toArchive)],
      );
    }

    const row = (n: ValidNode) => ({
      key: n.id,
      concept: n.concept,
      summary: n.summary,
      checks: n.checks,
      weight: n.weight,
      position: n.position,
    });

    if (kept.length > 0) {
      await tx.query(
        `update node set concept = x.concept, summary = x.summary, checks = x.checks, weight = x.weight,
                         position = x.position, archived_at = null
         from jsonb_to_recordset($1::jsonb) as x(id uuid, concept text, summary text, checks jsonb, weight smallint, position int)
         where node.id = x.id`,
        [JSON.stringify(kept.map((n) => ({ id: previous.get(n.id)!.id, ...row(n) })))],
      );
    }

    const nodeIdByKey = new Map<string, string>(kept.map((n) => [n.id, previous.get(n.id)!.id]));
    if (fresh.length > 0) {
      const { rows } = await tx.query<{ id: string; key: string }>(
        `insert into node (course_id, key, concept, summary, checks, weight, position)
         select $1, x.key, x.concept, x.summary, x.checks, x.weight, x.position
         from jsonb_to_recordset($2::jsonb) as x(key text, concept text, summary text, checks jsonb, weight smallint, position int)
         returning id, key`,
        [courseId, JSON.stringify(fresh.map(row))],
      );
      for (const r of rows) nodeIdByKey.set(r.key, r.id);
      await tx.query(
        `insert into node_state (student_id, node_id)
         select $1, (value #>> '{}')::uuid from jsonb_array_elements($2::jsonb)`,
        [input.studentId, JSON.stringify(rows.map((r) => r.id))],
      );
    }

    const edges = input.nodes.flatMap((n) =>
      n.depends_on.map((dep) => ({ node: nodeIdByKey.get(n.id)!, on: nodeIdByKey.get(dep)! })),
    );
    if (edges.length > 0) {
      await tx.query(
        `insert into node_dependency (node_id, depends_on_id)
         select (e ->> 'node')::uuid, (e ->> 'on')::uuid from jsonb_array_elements($1::jsonb) e`,
        [JSON.stringify(edges)],
      );
    }

    return {
      courseId,
      course: existing ? existing.name : input.name.trim(),
      created: !existing,
      concepts: input.nodes.length,
      added: fresh.length,
      updated: kept.length - restored,
      archived: toArchive.length,
      restored,
    };
  });
}

/**
 * Takes a course off the student's list. Nothing is deleted: the course and
 * its progress are hidden, so this needs no confirmation, and the name is free
 * to use again.
 */
export async function forgetCourse(
  db: Db,
  studentId: string,
  name: string,
): Promise<{ ok: true; course: string } | { ok: false; courses: string[] }> {
  return db.transaction(async (tx) => {
    const course = await findCourse(tx, studentId, name);
    if (!course) return { ok: false, courses: await listCourseNames(tx, studentId) };
    await tx.query('update course set archived_at = now() where id = $1 and student_id = $2', [course.id, studentId]);
    return { ok: true, course: course.name };
  });
}
