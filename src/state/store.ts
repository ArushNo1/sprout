import type { Db } from '../db/client';
import { type MoveToFiveCheck, type NodeState, checkMoveToFive } from './rules';

export type MoveResult =
  | { ok: true; from: NodeState; to: NodeState }
  | { ok: false; reason: 'unknown_node' }
  | Exclude<MoveToFiveCheck, { ok: true }>;

/**
 * Moves one node to a new state and logs the move, in one transaction. This
 * is the only place states change, so the server-side rules live here: right
 * now that's the 2-hour wait before a 5. record_results will call this once
 * the transition table exists.
 */
export async function moveNodeState(
  db: Db,
  input: { studentId: string; nodeId: string; to: NodeState; now: Date },
): Promise<MoveResult> {
  return db.transaction(async (tx) => {
    const current = await tx.query<{ state: number }>(
      'select state from node_state where student_id = $1 and node_id = $2 for update',
      [input.studentId, input.nodeId],
    );
    const row = current.rows[0];
    if (!row) return { ok: false, reason: 'unknown_node' };
    const from = row.state as NodeState;

    if (input.to === 5) {
      const reached = await tx.query<{ changed_at: Date | string }>(
        `select changed_at from state_change
         where student_id = $1 and node_id = $2 and to_state = 4
         order by changed_at desc, id desc limit 1`,
        [input.studentId, input.nodeId],
      );
      const at = reached.rows[0]?.changed_at;
      const check = checkMoveToFive(from, at ? new Date(at) : null, input.now);
      if (!check.ok) return check;
    }

    await tx.query(
      'update node_state set state = $3, state_entered_at = $4 where student_id = $1 and node_id = $2',
      [input.studentId, input.nodeId, input.to, input.now.toISOString()],
    );
    await tx.query(
      'insert into state_change (student_id, node_id, from_state, to_state, changed_at) values ($1, $2, $3, $4, $5)',
      [input.studentId, input.nodeId, from, input.to, input.now.toISOString()],
    );
    return { ok: true, from, to: input.to };
  });
}
