import { describe, expect, it } from 'vitest';
import { deleteStudent, findStudentsByEmail } from '../src/db/students';
import { freshDb, makeStudent } from './helpers/db';
import { connectClient, sampleNodes } from './helpers/mcp';

describe('deleting a student', () => {
  it('removes everything they stored and leaves other students alone', async () => {
    const { db } = await freshDb();
    const gone = await makeStudent(db, 'gone');
    const kept = await makeStudent(db, 'kept');
    for (const id of [gone, kept]) {
      const { call } = await connectClient(db, id);
      await call('save_course', { course: 'Bio', nodes: sampleNodes() });
      await call('save_rule', { rule: 'longer sessions', course: 'Bio', bites_per_sitting: 12 });
      await call('start_session', { course: 'Bio' });
      await call('record_results', { course: 'Bio', results: [{ id: sampleNodes()[0]!.id, known: true }] });
    }

    const tables = ['course', 'node_state', 'state_change', 'study_rule', 'study_session', 'attempt'];
    const rows = async (table: string, id: string) =>
      (await db.query<{ n: number }>(`select count(*)::int as n from ${table} where student_id = $1`, [id])).rows[0]!.n;
    for (const table of tables) expect(await rows(table, gone), table).toBeGreaterThan(0);

    expect(await findStudentsByEmail(db, 'GONE@example.com')).toMatchObject([{ id: gone, courses: 1 }]);
    await deleteStudent(db, gone);

    expect(await findStudentsByEmail(db, 'gone@example.com')).toEqual([]);
    for (const table of tables) {
      expect(await rows(table, gone), table).toBe(0);
      expect(await rows(table, kept), table).toBeGreaterThan(0);
    }
    const nodes = await db.query<{ n: number }>('select count(*)::int as n from node');
    expect(nodes.rows[0]!.n).toBe(sampleNodes().length);
  });
});
