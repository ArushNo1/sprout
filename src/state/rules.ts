/**
 * Sprout's study rules, as pure functions with no database in sight.
 *
 * States, from the BSCI151 prototype:
 *   0 not rated   1 don't know   2 shaky or partial   3 says "I know this", unchecked
 *   4 passed a check once        5 passed a cold recall 2+ hours later, in a later sitting
 *
 * Every number a person might want to tune is a named constant at the top.
 */

export const STATES = [0, 1, 2, 3, 4, 5] as const;
export type NodeState = (typeof STATES)[number];

export type Outcome = 'pass' | 'partial' | 'fail';
export const OUTCOMES = ['pass', 'partial', 'fail'] as const satisfies readonly Outcome[];

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** A cold recall (4 -> 5) needs this long since the node reached 4, and a different sitting. */
export const COLD_RECALL_GAP_MS = 2 * HOUR;
/** After a node reaches 5, it comes back for review this many days after each passed review. */
export const REVIEW_LADDER_DAYS = [1, 3, 7, 14] as const;
/** Bites (concepts taught or recalled) in one sitting, unless a rule says otherwise. */
export const DEFAULT_BITES_PER_SITTING = 8;
/** Recalls start once this share of weight 2 and 3 nodes has been taught at least once. */
export const RECALL_COVERAGE = 0.8;
/** A prerequisite counts as met at this state or above. 3 is a self-rating, on purpose. */
export const PREREQ_MET_STATE = 3;

// --- Grading -----------------------------------------------------------------

/** One graded check: how many of the answer key's points the answer made. */
export interface CheckScore {
  pointsHit: number;
  pointsTotal: number;
  /** "Skip" or "I don't know": scores 0 whatever pointsHit says. */
  skipped?: boolean;
}

/**
 * All points is a pass, at least half is a partial, less is a fail. A node's
 * checks in one block are added up first, so two checks scoring 2/2 and 0/2
 * make a partial.
 */
export function grade(checks: CheckScore[]): Outcome {
  let hit = 0;
  let total = 0;
  for (const c of checks) {
    total += c.pointsTotal;
    hit += c.skipped ? 0 : Math.min(c.pointsHit, c.pointsTotal);
  }
  if (total === 0) return 'fail';
  if (hit >= total) return 'pass';
  if (hit * 2 >= total) return 'partial';
  return 'fail';
}

// --- Transitions -------------------------------------------------------------

/** What a node looks like to the rules. */
export interface Progress {
  state: NodeState;
  learnedAt: Date | null;
  learnedSessionId: string | null;
  hardPart: string | null;
  note: string | null;
  reviewStep: number | null;
  nextReviewAt: Date | null;
  firstTaughtAt: Date | null;
}

/** Which row of the table a node is on when a result comes in. */
export type Situation = 'fresh' | 'warm_4' | 'cold_4' | 'at_5';

/**
 * The transition table. 'stay' keeps the state. Misses from 4 or 5 behave
 * like any first-time miss.
 */
export const TRANSITIONS: Record<Situation, Record<Outcome, NodeState | 'stay'>> = {
  fresh: { pass: 4, partial: 2, fail: 1 }, // states 0 to 3
  warm_4: { pass: 'stay', partial: 2, fail: 1 }, // at 4, too soon or same sitting
  cold_4: { pass: 5, partial: 2, fail: 1 }, // at 4, 2+ hours and a later sitting
  at_5: { pass: 'stay', partial: 2, fail: 1 },
};

export function situation(p: Progress, sessionId: string, now: Date): Situation {
  if (p.state === 5) return 'at_5';
  if (p.state === 4) return isCold(p, sessionId, now) ? 'cold_4' : 'warm_4';
  return 'fresh';
}

/** A node at 4 is cold once 2 hours have passed since it was learned and this is a later sitting. */
export function isCold(p: Progress, sessionId: string, now: Date): boolean {
  if (p.state !== 4 || !p.learnedAt) return false;
  if (p.learnedSessionId !== null && p.learnedSessionId === sessionId) return false;
  return now.getTime() - p.learnedAt.getTime() >= COLD_RECALL_GAP_MS;
}

export function reviewDue(p: Progress, now: Date): boolean {
  return p.state === 5 && p.nextReviewAt !== null && p.nextReviewAt.getTime() <= now.getTime();
}

export type AttemptKind = 'check' | 'recall' | 'review';

export interface Applied {
  kind: AttemptKind;
  outcome: Outcome;
  from: NodeState;
  next: Progress;
}

/**
 * Applies one graded result to a node. `hardPart` is stored on a pass to 4
 * (the part to ask about at recall, phrased without the answer); `note` on a
 * partial.
 */
export function applyResult(
  p: Progress,
  outcome: Outcome,
  ctx: { sessionId: string; now: Date; hardPart?: string; note?: string },
): Applied {
  const where = situation(p, ctx.sessionId, ctx.now);
  const kind: AttemptKind = where === 'cold_4' ? 'recall' : where === 'at_5' && reviewDue(p, ctx.now) ? 'review' : 'check';
  const target = TRANSITIONS[where][outcome];
  const to: NodeState = target === 'stay' ? p.state : target;
  const base: Progress = { ...p, firstTaughtAt: p.firstTaughtAt ?? ctx.now };

  let next: Progress;
  if (to === 4 && p.state !== 4) {
    next = { ...base, state: 4, learnedAt: ctx.now, learnedSessionId: ctx.sessionId, hardPart: ctx.hardPart ?? null, note: null, reviewStep: null, nextReviewAt: null };
  } else if (to === 5 && p.state === 4) {
    next = { ...base, state: 5, reviewStep: 0, nextReviewAt: addDays(ctx.now, REVIEW_LADDER_DAYS[0]) };
  } else if (to === 5 && kind === 'review') {
    // Passed a due review: climb the ladder, or finish it after the last rung.
    const step = (p.reviewStep ?? 0) + 1;
    const days = REVIEW_LADDER_DAYS[step];
    next = { ...base, reviewStep: step, nextReviewAt: days === undefined ? null : addDays(ctx.now, days) };
  } else if (to === 2 || to === 1) {
    next = {
      ...base,
      state: to,
      learnedAt: null,
      learnedSessionId: null,
      note: outcome === 'partial' ? (ctx.note ?? null) : p.note,
      reviewStep: null,
      nextReviewAt: null,
    };
  } else {
    next = base; // a pass that keeps the state: 4 too soon, or 5 not yet due
  }
  return { kind, outcome, from: p.state, next };
}

/** "I already know this" sets 3, never lowers a node, and never sets 4 or 5. */
export function applySelfRating(p: Progress): Progress {
  return p.state < 3 ? { ...p, state: 3 } : p;
}

function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * DAY);
}

// --- Picking what to study ---------------------------------------------------

export interface PlanNode extends Progress {
  id: string;
  weight: 1 | 2 | 3;
  position: number;
  lastTouchedAt: Date | null;
  dependsOn: string[];
}

export interface Plan {
  /** Coverage before this sitting: share of weight 2-3 nodes taught at least once. */
  coverage: number;
  /** Whether recalls are on yet. */
  recallsOn: boolean;
  /** Due cold recalls and reviews, most important first. */
  recalls: string[];
  /** Nodes to teach, in order; each unmet prerequisite comes right before what needs it. */
  bites: { id: string; prerequisiteFor: string | null }[];
  /** Weight 1 nodes that weren't offered. */
  skippedWeightOne: number;
  /** When the next recall or review comes due, if nothing is left to teach. */
  nextDueAt: Date | null;
}

/**
 * Plans one sitting of `budget` bites. Recalls go first once coverage is
 * reached, then new teaching: weight 3 before 2, lower state first, then the
 * node touched longest ago. Weight 1 is skipped. A node whose prerequisites
 * aren't met brings them along, taught right before it.
 */
export function planSitting(nodes: PlanNode[], budget: number, now: Date): Plan {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const core = nodes.filter((n) => n.weight >= 2);
  const pool = core.length > 0 ? core : nodes;
  const coverage = pool.length === 0 ? 1 : pool.filter((n) => n.firstTaughtAt !== null).length / pool.length;
  const recallsOn = coverage >= RECALL_COVERAGE;

  // A brand-new sitting has no id yet, so any node learned 2+ hours ago is cold.
  const due = nodes.filter((n) => (n.state === 4 && isCold(n, '', now)) || reviewDue(n, now));
  const dueAt = (n: PlanNode) => (n.state === 5 ? n.nextReviewAt! : n.learnedAt!).getTime();
  due.sort((a, b) => b.weight - a.weight || dueAt(a) - dueAt(b) || a.position - b.position);

  const recalls = recallsOn ? due.slice(0, budget).map((n) => n.id) : [];
  const planned = new Set(recalls);
  const bites: Plan['bites'] = [];
  let left = budget - recalls.length;

  const candidates = nodes
    .filter((n) => n.weight >= 2 && n.state <= 3)
    .sort(
      (a, b) =>
        b.weight - a.weight ||
        a.state - b.state ||
        (a.lastTouchedAt?.getTime() ?? -Infinity) - (b.lastTouchedAt?.getTime() ?? -Infinity) ||
        a.position - b.position,
    );

  for (const node of candidates) {
    if (left <= 0) break;
    if (planned.has(node.id)) continue;
    const group = [...unmetPrereqs(node, byId, planned), node.id];
    if (group.length > left && planned.size > 0) continue; // doesn't fit; try a smaller one
    for (const id of group) {
      planned.add(id);
      bites.push({ id, prerequisiteFor: id === node.id ? null : node.id });
    }
    left -= group.length;
  }

  let nextDueAt: Date | null = null;
  if (recalls.length === 0 && bites.length === 0) {
    for (const n of nodes) {
      const at =
        n.state === 4 && n.learnedAt
          ? new Date(n.learnedAt.getTime() + COLD_RECALL_GAP_MS)
          : n.state === 5
            ? n.nextReviewAt
            : null;
      if (at && (!nextDueAt || at < nextDueAt)) nextDueAt = at;
    }
  }

  return {
    coverage,
    recallsOn,
    recalls,
    bites,
    skippedWeightOne: nodes.filter((n) => n.weight === 1 && n.state <= 3).length,
    nextDueAt,
  };
}

/** Prerequisites below state 3, deepest first, leaving out anything already planned. */
function unmetPrereqs(node: PlanNode, byId: Map<string, PlanNode>, planned: Set<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>([node.id]);
  const visit = (n: PlanNode) => {
    for (const depId of n.dependsOn) {
      if (seen.has(depId)) continue;
      seen.add(depId);
      const dep = byId.get(depId);
      if (!dep || dep.state >= PREREQ_MET_STATE || planned.has(depId)) continue;
      visit(dep); // its own unmet prerequisites come first
      out.push(depId);
    }
  };
  visit(node);
  return out;
}
