import { describe, expect, it } from 'vitest';
import { freshDb, makeStudent } from './helpers/db';
import { connectClient, sampleNodes } from './helpers/mcp';

async function setup() {
  const { db } = await freshDb();
  const studentId = await makeStudent(db);
  const { client, call } = await connectClient(db, studentId);
  return { db, studentId, client, call };
}

describe('tool list', () => {
  it('has the six tools with titles and hints', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['forget_course', 'record_results', 'save_course', 'save_rule', 'show_map', 'start_session'],
    );
    for (const tool of tools) {
      expect(tool.title).toBeTruthy();
      expect(tool.annotations?.readOnlyHint).toBeTypeOf('boolean');
      expect(tool.annotations?.destructiveHint).toBeTypeOf('boolean');
    }
    expect(tools.find((t) => t.name === 'forget_course')!.annotations!.destructiveHint).toBe(true);
    expect(tools.find((t) => t.name === 'show_map')!.annotations!.readOnlyHint).toBe(true);
  });
});

describe('save_course', () => {
  it('stores nodes, dependencies and state 0 for each node', async () => {
    const { db, call } = await setup();
    const res = await call('save_course', { course: 'BSCI151 Unit 3', exam_date: '2027-03-04', nodes: sampleNodes() });
    expect(res.isError).toBe(false);
    expect(res.json()).toMatchObject({ course: 'BSCI151 Unit 3', created: true, nodes: 3, added: 3 });

    const deps = await db.query<{ node: string; on: string }>(
      `select a.concept as node, b.concept as on from node_dependency d
       join node a on a.id = d.node_id join node b on b.id = d.depends_on_id order by a.position`,
    );
    expect(deps.rows).toEqual([{ node: 'Osmosis', on: 'Diffusion' }, { node: 'Tonicity', on: 'Osmosis' }]);
    const states = await db.query<{ state: number }>('select state from node_state');
    expect(states.rows).toEqual([{ state: 0 }, { state: 0 }, { state: 0 }]);
    const course = await db.query<{ exam_date: unknown }>(`select to_char(exam_date, 'YYYY-MM-DD') as exam_date from course`);
    expect(course.rows).toEqual([{ exam_date: '2027-03-04' }]);
  });

  it('lists every graph problem and saves nothing', async () => {
    const { db, call } = await setup();
    const nodes = sampleNodes();
    nodes[0]!.depends_on = ['Tonicity'];
    nodes[1]!.depends_on = ['Diffusion', 'Mitosis'];
    const res = await call('save_course', { course: 'C', nodes });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/was not saved/);
    expect(res.text).toMatch(/"Mitosis", which is not a concept/);
    expect(res.text).toMatch(/Dependency cycle/);
    expect((await db.query('select 1 from course')).rows).toHaveLength(0);
  });

  it('rejects a malformed node before touching the database', async () => {
    const { db, call } = await setup();
    const nodes = sampleNodes();
    (nodes[1] as Record<string, unknown>).weight = 5;
    const res = await call('save_course', { course: 'C', nodes });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/nodes/);
    expect(res.text).toMatch(/weight/);
    expect((await db.query('select 1 from course')).rows).toHaveLength(0);
  });

  it('refuses to overwrite a course unless replace is true', async () => {
    const { call } = await setup();
    await call('save_course', { course: 'Bio', nodes: sampleNodes() });
    const again = await call('save_course', { course: 'bio', nodes: sampleNodes() });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/already exists.*replace: true/);
  });

  it('on replace keeps progress for matching concepts and drops the rest', async () => {
    const { db, studentId, call } = await setup();
    await call('save_course', { course: 'Bio', nodes: sampleNodes() });
    await db.query(
      `update node_state set state = 4 where student_id = $1 and node_id = (select id from node where concept = 'Osmosis')`,
      [studentId],
    );
    const nodes = sampleNodes();
    nodes.splice(2, 1); // drop Tonicity
    nodes[1]!.summary = 'Water moves across a semipermeable membrane.';
    nodes.push({ ...nodes[0]!, concept: 'Active transport', depends_on: ['Diffusion'] });
    const res = await call('save_course', { course: 'Bio', nodes, replace: true });
    expect(res.json()).toMatchObject({ created: false, added: 1, updated: 2, removed: 1 });

    const rows = await db.query<{ concept: string; state: number; summary: string }>(
      'select n.concept, s.state, n.summary from node n join node_state s on s.node_id = n.id order by n.position',
    );
    expect(rows.rows.map((r) => [r.concept, r.state])).toEqual([['Diffusion', 0], ['Osmosis', 4], ['Active transport', 0]]);
    expect(rows.rows[1]!.summary).toMatch(/semipermeable/);
    expect((await db.query('select 1 from node_dependency')).rows).toHaveLength(2);
  });

  it("keeps each student's courses separate", async () => {
    const { db, call } = await setup();
    await call('save_course', { course: 'Bio', nodes: sampleNodes() });
    const other = await makeStudent(db, 'someone-else');
    const second = await connectClient(db, other);
    const res = await second.call('save_course', { course: 'Bio', nodes: sampleNodes() });
    expect(res.json()).toMatchObject({ created: true });
    const gone = await second.call('forget_course', { course: 'Bio' });
    expect(gone.isError).toBe(false);
    expect((await db.query('select 1 from course')).rows).toHaveLength(1);
  });
});

describe('save_rule', () => {
  it('saves a rule for all courses, and once only', async () => {
    const { call } = await setup();
    const first = await call('save_rule', { rule: 'Skip weight 1 concepts' });
    expect(first.json()).toMatchObject({ course: 'all courses', already_saved: false, total_rules: 1 });
    const again = await call('save_rule', { rule: 'skip weight 1 concepts ' });
    expect(again.json()).toMatchObject({ already_saved: true, total_rules: 1 });
  });

  it('scopes a rule to a course, and names the courses when it is wrong', async () => {
    const { call } = await setup();
    await call('save_course', { course: 'Bio', nodes: sampleNodes() });
    const scoped = await call('save_rule', { rule: 'Quiz me on diagrams', course: 'bio' });
    expect(scoped.json()).toMatchObject({ course: 'Bio' });
    const wrong = await call('save_rule', { rule: 'x', course: 'Chem' });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toMatch(/Saved courses: Bio/);
  });
});

describe('forget_course', () => {
  it('deletes the course with its nodes, progress and course rules, keeping global rules', async () => {
    const { db, call } = await setup();
    await call('save_course', { course: 'Bio', nodes: sampleNodes() });
    await call('save_rule', { rule: 'Course rule', course: 'Bio' });
    await call('save_rule', { rule: 'Global rule' });
    const res = await call('forget_course', { course: 'BIO' });
    expect(res.json()).toEqual({ deleted: 'Bio', nodes_deleted: 3 });
    for (const table of ['course', 'node', 'node_dependency', 'node_state']) {
      expect((await db.query(`select 1 from ${table}`)).rows).toHaveLength(0);
    }
    expect((await db.query<{ text: string }>('select text from study_rule')).rows).toEqual([{ text: 'Global rule' }]);
  });

  it('says which courses exist when the name is wrong', async () => {
    const { call } = await setup();
    const res = await call('forget_course', { course: 'Nope' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/No courses are saved yet/);
  });
});

describe('tools that wait on the study rules', () => {
  it('say so plainly', async () => {
    const { call } = await setup();
    for (const [name, args] of [
      ['start_session', { course: 'Bio' }],
      ['show_map', { course: 'Bio' }],
      ['record_results', { course: 'Bio', results: [{ concept: 'Osmosis', outcome: 'pass' }] }],
    ] as const) {
      const res = await call(name, args);
      expect(res.isError).toBe(true);
      expect(res.text).toMatch(/isn't available yet/);
    }
  });
});
