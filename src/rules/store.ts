import type { Db } from '../db/client';
import { findCourse, listCourseNames } from '../courses/store';

export const MAX_RULES_PER_STUDENT = 100;

export type SaveRuleResult =
  | {
      ok: true;
      ruleId: string;
      rule: string;
      course: string | null;
      duplicate: boolean;
      totalRules: number;
      bitesPerSitting: number | null;
    }
  | { ok: false; error: 'course_not_found'; courses: string[] }
  | { ok: false; error: 'too_many_rules' };

/**
 * Stores a rule the student stated in their own words, for one course or for
 * all of them. Saving the same text again for the same scope is a no-op.
 */
export async function saveRule(
  db: Db,
  input: { studentId: string; text: string; course?: string; bitesPerSitting?: number },
): Promise<SaveRuleResult> {
  return db.transaction(async (tx) => {
    let courseId: string | null = null;
    let courseName: string | null = null;
    if (input.course !== undefined) {
      const course = await findCourse(tx, input.studentId, input.course);
      if (!course) return { ok: false, error: 'course_not_found', courses: await listCourseNames(tx, input.studentId) };
      courseId = course.id;
      courseName = course.name;
    }
    const text = input.text.trim();
    const count = async () =>
      (await tx.query<{ n: number }>('select count(*)::int as n from study_rule where student_id = $1', [input.studentId]))
        .rows[0]!.n;

    const same = await tx.query<{ id: string }>(
      `select id from study_rule
       where student_id = $1 and course_id is not distinct from $2 and lower(text) = lower($3)`,
      [input.studentId, courseId, text],
    );
    const bites = input.bitesPerSitting ?? null;
    if (same.rows[0]) {
      if (bites !== null) {
        await tx.query('update study_rule set bites_per_sitting = $2 where id = $1', [same.rows[0].id, bites]);
      }
      return { ok: true, ruleId: same.rows[0].id, rule: text, course: courseName, duplicate: true, totalRules: await count(), bitesPerSitting: bites };
    }
    if ((await count()) >= MAX_RULES_PER_STUDENT) return { ok: false, error: 'too_many_rules' };

    const { rows } = await tx.query<{ id: string }>(
      'insert into study_rule (student_id, course_id, text, bites_per_sitting) values ($1, $2, $3, $4) returning id',
      [input.studentId, courseId, text, bites],
    );
    return { ok: true, ruleId: rows[0]!.id, rule: text, course: courseName, duplicate: false, totalRules: await count(), bitesPerSitting: bites };
  });
}
