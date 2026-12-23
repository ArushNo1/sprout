import type { Db, Queryable } from '../db/client';
import { findCourse, listCourseNames } from '../courses/store';
import {
  type CheckScore,
  DEFAULT_BITES_PER_SITTING,
  type NodeState,
  type Outcome,
  applyResult,
  applySelfRating,
  grade,
  planSitting,
} from '../state/rules';
import { type NodeRow, loadCourseNodes, saveProgress } from '../state/store';

const STATE_LABEL: Record<NodeState, string> = {
  0: 'not started',
  1: "didn't know it",
  2: 'shaky',
  3: 'says they know it, unchecked',
  4: 'passed once',
  5: 'retained',
};

/** The format Claude teaches in. Sent with every plan so it doesn't depend on a skill being installed. */
export const SITTING_FORMAT = {
  bite: 'One concept per bite, about 100 to 150 words. Teach the bites, then check.',
  check:
    'After the bites, one set of 8 to 10 questions across them, plus 1 or 2 that connect two concepts. Only ask what the bites taught.',
  recall: '4 to 6 questions in new wording, with no recap or hints first.',
  grading:
    "For each question, count how many of the answer_key points the answer made. Exact wording doesn't matter. A skip or \"I don't know\" is skipped: true; give the answer.",
  record: 'Send every answer from a block in one record_results call. Never show the student ids, states or times.',
};

async function bitesPerSitting(db: Queryable, studentId: string, courseId: string): Promise<number> {
  const { rows } = await db.query<{ bites_per_sitting: number }>(
    `select bites_per_sitting from study_rule
     where student_id = $1 and bites_per_sitting is not null and (course_id = $2 or course_id is null)
     order by (course_id is not null) desc, created_at desc limit 1`,
    [studentId, courseId],
  );
  return rows[0]?.bites_per_sitting ?? DEFAULT_BITES_PER_SITTING;
}

async function rulesFor(db: Queryable, studentId: string, courseId: string): Promise<string[]> {
  const { rows } = await db.query<{ text: string }>(
    `select text from study_rule where student_id = $1 and (course_id = $2 or course_id is null) order by created_at`,
    [studentId, courseId],
  );
  return rows.map((r) => r.text);
}

function checksFor(node: NodeRow) {
  return node.checks.map((c) => ({ question: c.question, answer_key: c.answer_key }));
}

export type StartSessionResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: 'course_not_found'; courses: string[] };

/** Opens a sitting: picks what to recall and teach, and saves the plan. */
export async function startSession(
  db: Db,
  input: { studentId: string; course: string; now: Date },
): Promise<StartSessionResult> {
  return db.transaction(async (tx) => {
    const course = await findCourse(tx, input.studentId, input.course);
    if (!course) return { ok: false, error: 'course_not_found', courses: await listCourseNames(tx, input.studentId) };

    const nodes = await loadCourseNodes(tx, input.studentId, course.id);
    const budget = await bitesPerSitting(tx, input.studentId, course.id);
    const plan = planSitting(nodes, budget, input.now);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const order = [...plan.recalls, ...plan.bites.map((b) => b.id)];

    const { rows } = await tx.query<{ id: string }>(
      `insert into study_session (student_id, course_id, started_at, bite_budget, plan)
       values ($1, $2, $3, $4, $5::jsonb) returning id`,
      [input.studentId, course.id, input.now.toISOString(), budget, JSON.stringify(order)],
    );

    const data: Record<string, unknown> = {
      session: rows[0]!.id,
      course: course.name,
      sitting: {
        bites: budget,
        phase: plan.recallsOn ? 'recall and teach' : 'teach broadly first',
        taught_percent: Math.round(plan.coverage * 100),
      },
      recall: plan.recalls.map((id) => {
        const n = byId.get(id)!;
        return {
          id: n.key,
          concept: n.concept,
          kind: n.state === 5 ? 'review' : 'cold recall',
          weight: n.weight,
          ask_about: n.hardPart,
          reference_checks: checksFor(n),
        };
      }),
      teach: plan.bites.map((b) => {
        const n = byId.get(b.id)!;
        return {
          id: n.key,
          concept: n.concept,
          summary: n.summary,
          weight: n.weight,
          where_they_are: STATE_LABEL[n.state],
          ...(n.note ? { last_note: n.note } : {}),
          ...(b.prerequisiteFor ? { needed_for: byId.get(b.prerequisiteFor)!.key } : {}),
          checks: checksFor(n),
        };
      }),
      student_rules: await rulesFor(tx, input.studentId, course.id),
      format: SITTING_FORMAT,
    };
    if (plan.skippedWeightOne > 0) data.skipped_low_weight = plan.skippedWeightOne;
    if (order.length === 0) {
      data.nothing_due = plan.nextDueAt
        ? { next_due_in_minutes: Math.max(1, Math.ceil((plan.nextDueAt.getTime() - input.now.getTime()) / 60000)) }
        : { reason: 'Every concept is retained and no review is scheduled.' };
    }
    return { ok: true, data };
  });
}

export interface ResultInput {
  /** The concept's id from the plan. */
  id: string;
  checks?: { points_hit: number; points_total: number; skipped?: boolean }[];
  known?: boolean;
  hard_part?: string;
  note?: string;
}

export type RecordResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: 'course_not_found'; courses: string[] }
  | { ok: false; error: 'no_session' }
  | { ok: false; error: 'invalid'; problems: string[] };

const CHANGE: Record<string, string> = {
  'check:4': 'learned',
  'recall:5': 'retained',
};

/** Records one block of graded answers, all in one transaction, and says what's left of the sitting. */
export async function recordResults(
  db: Db,
  input: { studentId: string; course: string; results: ResultInput[]; now: Date },
): Promise<RecordResult> {
  return db.transaction(async (tx) => {
    const course = await findCourse(tx, input.studentId, input.course);
    if (!course) return { ok: false, error: 'course_not_found', courses: await listCourseNames(tx, input.studentId) };

    const session = (
      await tx.query<{ id: string; plan: unknown }>(
        `select id, plan from study_session where student_id = $1 and course_id = $2 order by started_at desc limit 1`,
        [input.studentId, course.id],
      )
    ).rows[0];
    if (!session) return { ok: false, error: 'no_session' };

    const nodes = await loadCourseNodes(tx, input.studentId, course.id, true);
    const byKey = new Map(nodes.map((n) => [n.key, n]));

    const problems: string[] = [];
    const seen = new Set<string>();
    input.results.forEach((r, i) => {
      if (!byKey.has(r.id)) problems.push(`results[${i}]: "${r.id}" is not a concept id in ${course.name}.`);
      if (seen.has(r.id)) problems.push(`results[${i}]: "${r.id}" appears more than once. Send each concept once per block.`);
      seen.add(r.id);
      const hasChecks = (r.checks?.length ?? 0) > 0;
      if (hasChecks === (r.known === true)) {
        problems.push(`results[${i}] "${r.id}": send either checks (graded answers) or known: true, not both or neither.`);
      }
      r.checks?.forEach((c, j) => {
        if (c.points_hit > c.points_total) problems.push(`results[${i}].checks[${j}]: points_hit is more than points_total.`);
      });
    });
    if (problems.length > 0) return { ok: false, error: 'invalid', problems };

    const out: Record<string, unknown>[] = [];
    for (const r of input.results) {
      const node = byKey.get(r.id)!;
      if (r.known) {
        const next = applySelfRating(node);
        await saveProgress(tx, { studentId: input.studentId, nodeId: node.id, from: node.state, next, now: input.now });
        await logAttempt(tx, { studentId: input.studentId, nodeId: node.id, sessionId: session.id, kind: 'self_rating', from: node.state, to: next.state, now: input.now });
        out.push({ id: node.key, concept: node.concept, outcome: 'self-rated', change: next.state === node.state ? 'unchanged' : 'marked as known, check it when it comes up' });
        continue;
      }
      const scores: CheckScore[] = r.checks!.map((c) => ({ pointsHit: c.points_hit, pointsTotal: c.points_total, skipped: c.skipped }));
      const outcome = grade(scores);
      const applied = applyResult(node, outcome, { sessionId: session.id, now: input.now, hardPart: r.hard_part, note: r.note });
      await saveProgress(tx, { studentId: input.studentId, nodeId: node.id, from: node.state, next: applied.next, now: input.now });
      for (const s of scores) {
        await logAttempt(tx, {
          studentId: input.studentId, nodeId: node.id, sessionId: session.id, kind: applied.kind,
          from: node.state, to: applied.next.state, now: input.now, score: s, outcome: grade([s]),
        });
      }
      out.push({ id: node.key, concept: node.concept, outcome, change: describe(applied.kind, outcome, node.state, applied.next.state) });
    }

    const planned = (typeof session.plan === 'string' ? JSON.parse(session.plan) : session.plan) as string[];
    const touched = new Set(
      (await tx.query<{ node_id: string }>('select distinct node_id from attempt where session_id = $1', [session.id])).rows.map((r) => r.node_id),
    );
    // A concept archived since the plan was made just drops out of the sitting.
    const active = new Map(nodes.map((n) => [n.id, n]));
    const left = planned.filter((id) => active.has(id));
    const remaining = left.filter((id) => !touched.has(id)).map((id) => active.get(id)!.key);
    return {
      ok: true,
      data: {
        results: out,
        sitting: {
          planned: left.length,
          done: left.length - remaining.length,
          remaining,
          next: remaining.length > 0 ? 'Continue with the remaining concepts.' : 'This sitting is done. Stop at a natural break.',
        },
      },
    };
  });
}

function describe(kind: string, outcome: Outcome, from: NodeState, to: NodeState): string {
  if (outcome === 'pass') {
    if (kind === 'review') return 'review passed';
    if (from === to) return to === 4 ? 'passed again; cold recall comes later' : 'still retained';
    return CHANGE[`${kind}:${to}`] ?? 'passed';
  }
  return outcome === 'partial' ? 'shaky, will come back' : "didn't know it yet, will come back";
}

async function logAttempt(
  db: Queryable,
  a: {
    studentId: string; nodeId: string; sessionId: string; kind: string; from: NodeState; to: NodeState; now: Date;
    score?: CheckScore; outcome?: Outcome;
  },
): Promise<void> {
  await db.query(
    `insert into attempt (student_id, node_id, session_id, kind, points_hit, points_total, skipped, outcome, from_state, to_state, answered_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      a.studentId, a.nodeId, a.sessionId, a.kind,
      a.score ? (a.score.skipped ? 0 : a.score.pointsHit) : null,
      a.score?.pointsTotal ?? null, a.score?.skipped === true, a.outcome ?? null,
      a.from, a.to, a.now.toISOString(),
    ],
  );
}
