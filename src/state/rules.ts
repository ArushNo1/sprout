/**
 * Sprout's study rules: how a node moves between states 0 to 5, when cold
 * recalls are due, how big a bite is, and which nodes come next.
 *
 * Only one rule is settled so far, and it's enforced here:
 *
 *   A node can't move to state 5 within 2 hours of reaching state 4.
 *   (4 = passed once; 5 = passed a cold recall later, so the 5 has to show
 *   the student still knows it after a gap, not just a minute later.)
 *
 * Everything else is waiting on the rules from the BSCI151 prototype and is
 * marked TODO(state-rules). The shapes below are placeholders meant to bend:
 * change them freely once the real table is in.
 */

export const STATES = [0, 1, 2, 3, 4, 5] as const;
export type NodeState = (typeof STATES)[number];

export function isNodeState(n: number): n is NodeState {
  return Number.isInteger(n) && n >= 0 && n <= 5;
}

/** How a check went. Claude grades; the server decides what the grade means. */
export type Outcome = 'pass' | 'partial' | 'fail';
export const OUTCOMES = ['pass', 'partial', 'fail'] as const satisfies readonly Outcome[];

/** The one settled rule: a cold recall must wait this long after a node reaches 4. */
export const COLD_RECALL_GAP_MS = 2 * 60 * 60 * 1000;

/**
 * TODO(state-rules): the transition table. One row per (state, outcome,
 * and maybe whether it was a first pass or a recall) giving the next state.
 * Left empty on purpose: nothing should guess these.
 */
export interface TransitionRule {
  from: NodeState;
  outcome: Outcome;
  kind?: 'first_pass' | 'recall';
  to: NodeState;
}
export const TRANSITIONS: readonly TransitionRule[] = [];

// TODO(state-rules): recall timing (when a node at 4 or 5 is due again).
// TODO(state-rules): bite size (how many nodes per bite, and per lane if lanes come back).
// TODO(state-rules): picking order (which node comes next: weight, state, unmet dependencies).

export type MoveToFiveCheck = { ok: true } | { ok: false; reason: 'not_at_4' } | { ok: false; reason: 'too_soon'; allowedAt: Date };

/**
 * Whether a node may move to 5 right now. `reachedFourAt` is when it last
 * moved to 4 (null if it never has).
 */
export function checkMoveToFive(current: NodeState, reachedFourAt: Date | null, now: Date): MoveToFiveCheck {
  if (current !== 4 || !reachedFourAt) return { ok: false, reason: 'not_at_4' };
  const allowedAt = new Date(reachedFourAt.getTime() + COLD_RECALL_GAP_MS);
  return now.getTime() >= allowedAt.getTime() ? { ok: true } : { ok: false, reason: 'too_soon', allowedAt };
}
