import { describe, expect, it } from 'vitest';
import { COLD_RECALL_GAP_MS, checkMoveToFive } from '../src/state/rules';
import { moveNodeState } from '../src/state/store';
import { freshDb, makeStudent } from './helpers/db';
import { connectClient, sampleNodes } from './helpers/mcp';

const t0 = new Date('2027-01-10T15:00:00Z');
const later = (ms: number) => new Date(t0.getTime() + ms);

describe('the 2-hour rule before state 5', () => {
  it('refuses a 5 inside 2 hours of reaching 4 and allows it after', () => {
    expect(checkMoveToFive(4, t0, later(COLD_RECALL_GAP_MS - 1))).toEqual({
      ok: false,
      reason: 'too_soon',
      allowedAt: later(COLD_RECALL_GAP_MS),
    });
    expect(checkMoveToFive(4, t0, later(COLD_RECALL_GAP_MS))).toEqual({ ok: true });
  });

  it('refuses a 5 from any state but 4', () => {
    expect(checkMoveToFive(3, t0, later(10 * COLD_RECALL_GAP_MS))).toEqual({ ok: false, reason: 'not_at_4' });
    expect(checkMoveToFive(4, null, t0)).toEqual({ ok: false, reason: 'not_at_4' });
  });

  it('is enforced where states are written, using the logged time of the move to 4', async () => {
    const { db } = await freshDb();
    const studentId = await makeStudent(db);
    const { call } = await connectClient(db, studentId);
    await call('save_course', { course: 'Bio', nodes: sampleNodes() });
    const nodeId = (await db.query<{ id: string }>(`select id from node where concept = 'Osmosis'`)).rows[0]!.id;

    expect(await moveNodeState(db, { studentId, nodeId, to: 4, now: t0 })).toEqual({ ok: true, from: 0, to: 4 });
    const early = await moveNodeState(db, { studentId, nodeId, to: 5, now: later(60 * 60 * 1000) });
    expect(early).toMatchObject({ ok: false, reason: 'too_soon' });
    const state = await db.query<{ state: number }>('select state from node_state where node_id = $1', [nodeId]);
    expect(state.rows[0]!.state).toBe(4);

    expect(await moveNodeState(db, { studentId, nodeId, to: 5, now: later(COLD_RECALL_GAP_MS) })).toEqual({
      ok: true,
      from: 4,
      to: 5,
    });
    const log = await db.query<{ from_state: number; to_state: number }>(
      'select from_state, to_state from state_change where node_id = $1 order by id',
      [nodeId],
    );
    expect(log.rows).toEqual([{ from_state: 0, to_state: 4 }, { from_state: 4, to_state: 5 }]);
  });

  it("won't move another student's node", async () => {
    const { db } = await freshDb();
    const owner = await makeStudent(db, 'owner');
    const stranger = await makeStudent(db, 'stranger');
    const { call } = await connectClient(db, owner);
    await call('save_course', { course: 'Bio', nodes: sampleNodes() });
    const nodeId = (await db.query<{ id: string }>('select id from node limit 1')).rows[0]!.id;
    expect(await moveNodeState(db, { studentId: stranger, nodeId, to: 4, now: t0 })).toEqual({
      ok: false,
      reason: 'unknown_node',
    });
  });
});
