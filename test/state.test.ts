import { describe, expect, it } from 'vitest';
import {
  COLD_RECALL_GAP_MS,
  type NodeState,
  type Outcome,
  type PlanNode,
  type Progress,
  REVIEW_LADDER_DAYS,
  applyResult,
  applySelfRating,
  grade,
  planSitting,
} from '../src/state/rules';

const t0 = new Date('2027-01-10T15:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(t0.getTime() + ms);

function progress(state: NodeState, extra: Partial<Progress> = {}): Progress {
  return {
    state,
    learnedAt: null,
    learnedSessionId: null,
    hardPart: null,
    note: null,
    reviewStep: null,
    nextReviewAt: null,
    firstTaughtAt: state > 0 ? t0 : null,
    ...extra,
  };
}

describe('grading by answer key points', () => {
  it.each([
    [[{ pointsHit: 3, pointsTotal: 3 }], 'pass'],
    [[{ pointsHit: 2, pointsTotal: 4 }], 'partial'],
    [[{ pointsHit: 1, pointsTotal: 3 }], 'fail'],
    [[{ pointsHit: 0, pointsTotal: 1 }], 'fail'],
    [[{ pointsHit: 2, pointsTotal: 2 }, { pointsHit: 0, pointsTotal: 2 }], 'partial'],
    [[{ pointsHit: 2, pointsTotal: 2, skipped: true }], 'fail'],
    [[{ pointsHit: 9, pointsTotal: 2 }], 'pass'],
  ] as const)('%j -> %s', (checks, expected) => {
    expect(grade([...checks])).toBe(expected);
  });
});

describe('transition table', () => {
  const learned4 = (learnedSession: string, hoursAgo: number) =>
    progress(4, { learnedAt: at(-hoursAgo * HOUR), learnedSessionId: learnedSession });

  // [description, progress, outcome, session, expected state, expected kind]
  const cases: [string, Progress, Outcome, string, NodeState, string][] = [
    ['0 pass', progress(0), 'pass', 's1', 4, 'check'],
    ['0 partial', progress(0), 'partial', 's1', 2, 'check'],
    ['0 fail', progress(0), 'fail', 's1', 1, 'check'],
    ['1 pass', progress(1), 'pass', 's1', 4, 'check'],
    ['2 partial', progress(2), 'partial', 's1', 2, 'check'],
    ['3 pass (self-rating checked)', progress(3), 'pass', 's1', 4, 'check'],
    ['3 fail (self-rating wrong)', progress(3), 'fail', 's1', 1, 'check'],
    ['4 pass, 1h, later sitting: stays', learned4('s0', 1), 'pass', 's1', 4, 'check'],
    ['4 pass, 3h, same sitting: stays', learned4('s1', 3), 'pass', 's1', 4, 'check'],
    ['4 pass, 3h, later sitting: 5', learned4('s0', 3), 'pass', 's1', 5, 'recall'],
    ['4 pass, exactly 2h, later sitting: 5', learned4('s0', 2), 'pass', 's1', 5, 'recall'],
    ['4 partial cold', learned4('s0', 3), 'partial', 's1', 2, 'recall'],
    ['4 fail warm', learned4('s0', 1), 'fail', 's1', 1, 'check'],
    ['5 pass, not due: stays', progress(5, { reviewStep: 0, nextReviewAt: at(DAY) }), 'pass', 's1', 5, 'check'],
    ['5 partial when due', progress(5, { reviewStep: 0, nextReviewAt: at(-1) }), 'partial', 's1', 2, 'review'],
    ['5 fail when due', progress(5, { reviewStep: 1, nextReviewAt: at(-1) }), 'fail', 's1', 1, 'review'],
  ];

  it.each(cases)('%s', (_name, p, outcome, session, state, kind) => {
    const r = applyResult(p, outcome, { sessionId: session, now: t0 });
    expect(r.next.state).toBe(state);
    expect(r.kind).toBe(kind);
  });

  it('stores learned time, sitting and hard part on a pass to 4', () => {
    const r = applyResult(progress(1, { note: 'old' }), 'pass', { sessionId: 's1', now: t0, hardPart: 'why water moves' });
    expect(r.next).toMatchObject({ learnedAt: t0, learnedSessionId: 's1', hardPart: 'why water moves', note: null });
  });

  it('stores a note on a partial and clears recall timing', () => {
    const p = progress(4, { learnedAt: at(-3 * HOUR), learnedSessionId: 's0' });
    const r = applyResult(p, 'partial', { sessionId: 's1', now: t0, note: 'forgot the membrane' });
    expect(r.next).toMatchObject({ state: 2, note: 'forgot the membrane', learnedAt: null, nextReviewAt: null });
  });

  it('marks a node as taught the first time it is graded', () => {
    expect(applyResult(progress(0), 'fail', { sessionId: 's1', now: t0 }).next.firstTaughtAt).toEqual(t0);
  });

  it('restarts the 2 hours after a failed recall is passed again', () => {
    const failed = applyResult(progress(4, { learnedAt: at(-3 * HOUR), learnedSessionId: 's0' }), 'fail', { sessionId: 's1', now: t0 });
    const again = applyResult(failed.next, 'pass', { sessionId: 's1', now: at(HOUR) });
    expect(again.next).toMatchObject({ state: 4, learnedAt: at(HOUR), learnedSessionId: 's1' });
  });
});

describe('review ladder after 5', () => {
  it('reviews at 1, 3, 7 and 14 days, then stops', () => {
    const p0 = progress(4, { learnedAt: at(-3 * HOUR), learnedSessionId: 's0' });
    let r = applyResult(p0, 'pass', { sessionId: 's1', now: t0 });
    expect(r.next).toMatchObject({ state: 5, reviewStep: 0, nextReviewAt: at(DAY) });

    let now = t0;
    for (let step = 1; step < REVIEW_LADDER_DAYS.length; step++) {
      now = r.next.nextReviewAt!;
      r = applyResult(r.next, 'pass', { sessionId: `s${step + 1}`, now });
      expect(r.kind).toBe('review');
      expect(r.next.reviewStep).toBe(step);
      expect(r.next.nextReviewAt).toEqual(new Date(now.getTime() + REVIEW_LADDER_DAYS[step]! * DAY));
    }
    now = r.next.nextReviewAt!;
    r = applyResult(r.next, 'pass', { sessionId: 'last', now });
    expect(r.next).toMatchObject({ state: 5, nextReviewAt: null });
  });
});

describe('self-rating', () => {
  it('sets 3 and never sets 4 or 5 or lowers a node', () => {
    expect(applySelfRating(progress(0)).state).toBe(3);
    expect(applySelfRating(progress(2)).state).toBe(3);
    expect(applySelfRating(progress(4)).state).toBe(4);
    expect(applySelfRating(progress(5)).state).toBe(5);
  });
});

describe('planning a sitting', () => {
  let n = 0;
  const node = (id: string, weight: 1 | 2 | 3, state: NodeState, extra: Partial<PlanNode> = {}): PlanNode => ({
    ...progress(state),
    id,
    weight,
    position: n++,
    lastTouchedAt: null,
    dependsOn: [],
    ...extra,
  });

  it('teaches weight 3 before 2, lower state first, skips weight 1', () => {
    const plan = planSitting(
      [node('a', 2, 0), node('b', 3, 2), node('c', 3, 0), node('d', 1, 0), node('e', 3, 3)],
      8,
      t0,
    );
    expect(plan.bites.map((b) => b.id)).toEqual(['c', 'b', 'e', 'a']);
    expect(plan.skippedWeightOne).toBe(1);
  });

  it('breaks ties by least recently touched', () => {
    const plan = planSitting(
      [node('recent', 3, 1, { lastTouchedAt: at(-HOUR) }), node('old', 3, 1, { lastTouchedAt: at(-DAY) })],
      8,
      t0,
    );
    expect(plan.bites.map((b) => b.id)).toEqual(['old', 'recent']);
  });

  it('brings unmet prerequisites along, right before what needs them, even weight 1', () => {
    const plan = planSitting(
      [node('base', 1, 0), node('mid', 2, 0, { dependsOn: ['base'] }), node('top', 3, 0, { dependsOn: ['mid'] })],
      8,
      t0,
    );
    expect(plan.bites).toEqual([
      { id: 'base', prerequisiteFor: 'top' },
      { id: 'mid', prerequisiteFor: 'top' },
      { id: 'top', prerequisiteFor: null },
    ]);
  });

  it('counts a self-rated 3 as a met prerequisite', () => {
    const plan = planSitting([node('base', 2, 3), node('top', 3, 0, { dependsOn: ['base'] })], 1, t0);
    expect(plan.bites).toEqual([{ id: 'top', prerequisiteFor: null }]);
  });

  it('respects the bite budget', () => {
    const nodes = Array.from({ length: 12 }, (_, i) => node(`n${i}`, 3, 0));
    expect(planSitting(nodes, 8, t0).bites).toHaveLength(8);
    expect(planSitting(nodes, 3, t0).bites).toHaveLength(3);
  });

  it('holds recalls until 80% of weight 2 and 3 nodes are taught', () => {
    const cold = (id: string) => node(id, 3, 4, { learnedAt: at(-3 * HOUR), learnedSessionId: 's0' });
    const few = planSitting([cold('a'), node('b', 3, 0), node('c', 2, 0)], 8, t0);
    expect(few.recallsOn).toBe(false);
    expect(few.recalls).toEqual([]);

    const most = planSitting([cold('a'), cold('b'), cold('c'), cold('d'), node('e', 2, 0)], 8, t0);
    expect(most.coverage).toBe(0.8);
    expect(most.recalls).toEqual(['a', 'b', 'c', 'd']);
    expect(most.bites.map((b) => b.id)).toEqual(['e']);
  });

  it('puts due recalls first by weight then oldest, counting them toward the budget', () => {
    const plan = planSitting(
      [
        node('w2', 2, 4, { learnedAt: at(-10 * HOUR), learnedSessionId: 's0' }),
        node('w3new', 3, 4, { learnedAt: at(-3 * HOUR), learnedSessionId: 's0' }),
        node('w3old', 3, 4, { learnedAt: at(-9 * HOUR), learnedSessionId: 's0' }),
        node('rev', 3, 5, { nextReviewAt: at(-HOUR), reviewStep: 0 }),
        node('notyet', 3, 4, { learnedAt: at(-HOUR), learnedSessionId: 's0' }),
      ],
      3,
      t0,
    );
    expect(plan.recalls).toEqual(['w3old', 'w3new', 'rev']);
    expect(plan.bites).toEqual([]);
  });

  it('says when the next recall is due when nothing is due now', () => {
    const plan = planSitting([node('a', 3, 4, { learnedAt: at(-HOUR), learnedSessionId: 's0' })], 8, t0);
    expect(plan.recalls).toEqual([]);
    expect(plan.bites).toEqual([]);
    expect(plan.nextDueAt).toEqual(at(COLD_RECALL_GAP_MS - HOUR));
  });
});
