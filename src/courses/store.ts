import type { Db, Queryable } from '../db/client';
import { conceptKey, type ValidNode } from './nodeBank';

export interface CourseRow {
  id: string;
  name: string;
}

/** Finds a student's course by name, ignoring case. */
export async function findCourse(db: Queryable, studentId: string, name: string): Promise<CourseRow | null> {
  const { rows } = await db.query<CourseRow>(
    'select id, name from course where student_id = $1 and lower(name) = lower($2)',
    [studentId, name.trim()],
  );
  return rows[0] ?? null;
}

export async function listCourseNames(db: Queryable, studentId: string): Promise<string[]> {
  const { rows } = await db.query<{ name: string }>('select name from course where student_id = $1 order by name', [
    studentId,
  ]);
  return rows.map((r) => r.name);
}

export type SaveCourseResult =
  | {
      ok: true;
      courseId: string;
      course: string;
      created: boolean;
      nodes: number;
      added: number;
      updated: number;
      removed: number;
    }
  | { ok: false; error: 'course_exists'; course: string };

/**
 * Stores a validated node bank, all in one transaction.
 *
 * A new course gets every node at state 0. Saving over an existing course
 * needs `replace: true`, and then nodes are matched by concept name: a
 * matched node keeps its id, state and history and gets the new summary,
 * checks and weight; a new name is added at state 0; a name that's gone is
 * removed along with its progress. Renaming a concept therefore resets it.
 */
export async function saveCourse(
  db: Db,
  input: { studentId: string; name: string; examDate: string | null; replace: boolean; nodes: ValidNode[] },
): Promise<SaveCourseResult> {
  return db.transaction(async (tx) => {
    const existing = await findCourse(tx, input.studentId, input.name);
    if (existing && !input.replace) return { ok: false, error: 'course_exists', course: existing.name };

    let courseId: string;
    let previous = new Map<string, string>(); // concept key -> node id
    if (existing) {
      courseId = existing.id;
      await tx.query('update course set name = $2, exam_date = $3, updated_at = now() where id = $1', [
        courseId,
        input.name.trim(),
        input.examDate,
      ]);
      const { rows } = await tx.query<{ id: string; concept: string }>(
        'select id, concept from node where course_id = $1',
        [courseId],
      );
      previous = new Map(rows.map((r) => [conceptKey(r.concept), r.id]));
    } else {
      const { rows } = await tx.query<{ id: string }>(
        'insert into course (student_id, name, exam_date) values ($1, $2, $3) returning id',
        [input.studentId, input.name.trim(), input.examDate],
      );
      courseId = rows[0]!.id;
    }

    const kept = input.nodes.filter((n) => previous.has(n.key));
    const fresh = input.nodes.filter((n) => !previous.has(n.key));
    const keptKeys = new Set(kept.map((n) => n.key));
    const removedIds = [...previous].filter(([key]) => !keptKeys.has(key)).map(([, id]) => id);

    // Dependencies are rebuilt from scratch every save.
    if (existing) await tx.query('delete from node_dependency where node_id in (select id from node where course_id = $1)', [courseId]);
    if (removedIds.length > 0) {
      await tx.query(
        `delete from node where id in (select (value #>> '{}')::uuid from jsonb_array_elements($1::jsonb))`,
        [JSON.stringify(removedIds)],
      );
    }

    const row = (n: ValidNode) => ({
      concept: n.concept,
      summary: n.summary,
      checks: n.checks,
      weight: n.weight,
      position: n.position,
    });

    if (kept.length > 0) {
      await tx.query(
        `update node set concept = x.concept, summary = x.summary, checks = x.checks, weight = x.weight, position = x.position
         from jsonb_to_recordset($1::jsonb) as x(id uuid, concept text, summary text, checks jsonb, weight smallint, position int)
         where node.id = x.id`,
        [JSON.stringify(kept.map((n) => ({ id: previous.get(n.key), ...row(n) })))],
      );
    }

    const idByKey = new Map<string, string>(kept.map((n) => [n.key, previous.get(n.key)!]));
    if (fresh.length > 0) {
      const { rows } = await tx.query<{ id: string; position: number }>(
        `insert into node (course_id, concept, summary, checks, weight, position)
         select $1, x.concept, x.summary, x.checks, x.weight, x.position
         from jsonb_to_recordset($2::jsonb) as x(concept text, summary text, checks jsonb, weight smallint, position int)
         returning id, position`,
        [courseId, JSON.stringify(fresh.map(row))],
      );
      const byPosition = new Map(fresh.map((n) => [n.position, n.key]));
      for (const r of rows) idByKey.set(byPosition.get(r.position)!, r.id);
      await tx.query(
        `insert into node_state (student_id, node_id)
         select $1, (value #>> '{}')::uuid from jsonb_array_elements($2::jsonb)`,
        [input.studentId, JSON.stringify(rows.map((r) => r.id))],
      );
    }

    const edges = input.nodes.flatMap((n) =>
      n.depends_on.map((dep) => ({ node: idByKey.get(n.key)!, on: idByKey.get(conceptKey(dep))! })),
    );
    if (edges.length > 0) {
      await tx.query(
        `insert into node_dependency (node_id, depends_on_id)
         select (e ->> 'node')::uuid, (e ->> 'on')::uuid from jsonb_array_elements($1::jsonb) e`,
        [JSON.stringify(edges)],
      );
    }

    return {
      ok: true,
      courseId,
      course: input.name.trim(),
      created: !existing,
      nodes: input.nodes.length,
      added: fresh.length,
      updated: kept.length,
      removed: removedIds.length,
    };
  });
}

/** Deletes a course and everything under it: nodes, dependencies, progress, history and course rules. */
export async function forgetCourse(
  db: Db,
  studentId: string,
  name: string,
): Promise<{ ok: true; course: string; nodes: number } | { ok: false; courses: string[] }> {
  return db.transaction(async (tx) => {
    const course = await findCourse(tx, studentId, name);
    if (!course) return { ok: false, courses: await listCourseNames(tx, studentId) };
    const { rows } = await tx.query<{ n: number }>('select count(*)::int as n from node where course_id = $1', [course.id]);
    await tx.query('delete from course where id = $1 and student_id = $2', [course.id, studentId]);
    return { ok: true, course: course.name, nodes: rows[0]!.n };
  });
}
