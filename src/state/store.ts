import type { Queryable } from '../db/client';
import type { NodeState, PlanNode, Progress } from './rules';

export interface NodeRow extends PlanNode {
  /** The id Claude gave the concept in the node bank. `id` is the database row id. */
  key: string;
  concept: string;
  summary: string;
  checks: { question: string; answer_key: string[] }[];
}

const toDate = (v: unknown): Date | null => (v === null || v === undefined ? null : new Date(v as string));

/**
 * Loads the course's active nodes with this student's progress, in bank order.
 * Archived nodes are left out, along with any dependency on one. `lock` holds
 * the rows until the transaction ends.
 */
export async function loadCourseNodes(db: Queryable, studentId: string, courseId: string, lock = false): Promise<NodeRow[]> {
  const { rows } = await db.query<Record<string, unknown>>(
    `select n.id, n.key, n.concept, n.summary, n.checks, n.weight, n.position,
            s.state, s.learned_at, s.learned_session_id, s.hard_part, s.note,
            s.first_taught_at, s.last_touched_at, s.review_step, s.next_review_at,
            coalesce((select json_agg(d.depends_on_id) from node_dependency d
                      join node t on t.id = d.depends_on_id and t.archived_at is null
                      where d.node_id = n.id), '[]'::json) as deps
     from node n
     join node_state s on s.node_id = n.id and s.student_id = $1
     where n.course_id = $2 and n.archived_at is null
     order by n.position
     ${lock ? 'for update of s' : ''}`,
    [studentId, courseId],
  );
  return rows.map((r) => ({
    id: r.id as string,
    key: r.key as string,
    concept: r.concept as string,
    summary: r.summary as string,
    checks: (typeof r.checks === 'string' ? JSON.parse(r.checks) : r.checks) as NodeRow['checks'],
    weight: r.weight as 1 | 2 | 3,
    position: r.position as number,
    state: r.state as NodeState,
    learnedAt: toDate(r.learned_at),
    learnedSessionId: (r.learned_session_id as string | null) ?? null,
    hardPart: (r.hard_part as string | null) ?? null,
    note: (r.note as string | null) ?? null,
    firstTaughtAt: toDate(r.first_taught_at),
    lastTouchedAt: toDate(r.last_touched_at),
    reviewStep: (r.review_step as number | null) ?? null,
    nextReviewAt: toDate(r.next_review_at),
    dependsOn: (typeof r.deps === 'string' ? JSON.parse(r.deps) : r.deps) as string[],
  }));
}

/** Writes a node's new progress, and logs a state change if the state moved. */
export async function saveProgress(
  db: Queryable,
  input: { studentId: string; nodeId: string; from: NodeState; next: Progress; now: Date },
): Promise<void> {
  const p = input.next;
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  await db.query(
    `update node_state set
       state = $3,
       state_entered_at = case when state <> $3 then $4::timestamptz else state_entered_at end,
       learned_at = $5, learned_session_id = $6, hard_part = $7, note = $8,
       first_taught_at = $9, last_touched_at = $4, review_step = $10, next_review_at = $11
     where student_id = $1 and node_id = $2`,
    [
      input.studentId, input.nodeId, p.state, input.now.toISOString(),
      iso(p.learnedAt), p.learnedSessionId, p.hardPart, p.note,
      iso(p.firstTaughtAt), p.reviewStep, iso(p.nextReviewAt),
    ],
  );
  if (p.state !== input.from) {
    await db.query(
      'insert into state_change (student_id, node_id, from_state, to_state, changed_at) values ($1, $2, $3, $4, $5)',
      [input.studentId, input.nodeId, input.from, p.state, input.now.toISOString()],
    );
  }
}
