import { describe, expect, it } from 'vitest';
import { freshDb, makeStudent } from './helpers/db';
import { connectClient, sampleNodes } from './helpers/mcp';

const HOUR = 3_600_000;

async function setup() {
  const { db } = await freshDb();
  const studentId = await makeStudent(db);
  let now = new Date('2027-01-10T15:00:00Z');
  const clock = {
    now: () => now,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
  const { call } = await connectClient(db, studentId, clock.now);
  await call('save_course', { course: 'Bio', nodes: sampleNodes() });
  return { db, studentId, call, clock };
}

const all = (n = 2) => Array.from({ length: n }, () => ({ points_hit: 2, points_total: 2 }));

describe('start_session', () => {
  it('plans prerequisites before what needs them, with checks and the format', async () => {
    const { call } = await setup();
    const res = await call('start_session', { course: 'bio' });
    expect(res.isError).toBe(false);
    const plan = res.json() as Record<string, any>;
    expect(plan.course).toBe('Bio');
    expect(plan.sitting).toMatchObject({ bites: 8, phase: 'teach broadly first', taught_percent: 0 });
    // Tonicity and Osmosis are weight 3; Tonicity needs Osmosis, which needs Diffusion.
    expect(plan.teach.map((t: any) => t.concept)).toEqual(['Diffusion', 'Osmosis', 'Tonicity']);
    expect(plan.teach[0]).toMatchObject({ needed_for: 'Osmosis', where_they_are: 'not started' });
    expect(plan.teach[0].checks[0].answer_key).toEqual(['Defines diffusion', 'Names the gradient']);
    expect(plan.recall).toEqual([]);
    expect(plan.format.check).toMatch(/8 to 10/);
    expect(JSON.stringify(plan)).not.toMatch(/node_id|"id"/);
  });

  it('uses bites_per_sitting from a saved rule, course rule first', async () => {
    const { call } = await setup();
    await call('save_rule', { rule: 'Longer sessions', bites_per_sitting: 12 });
    await call('save_rule', { rule: 'Short sessions for Bio', course: 'Bio', bites_per_sitting: 2 });
    const plan = (await call('start_session', { course: 'Bio' })).json() as Record<string, any>;
    expect(plan.sitting.bites).toBe(2);
    expect(plan.teach).toHaveLength(2);
    expect(plan.student_rules).toEqual(['Longer sessions', 'Short sessions for Bio']);
  });

  it('names the saved courses when the course is wrong', async () => {
    const { call } = await setup();
    const res = await call('start_session', { course: 'Chem' });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/Saved courses: Bio/);
  });
});

describe('record_results', () => {
  it('needs an open sitting first', async () => {
    const { call } = await setup();
    const res = await call('record_results', { course: 'Bio', results: [{ concept: 'Osmosis', checks: all() }] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/start_session first/);
  });

  it('runs a full day: learn, too-soon recall, cold recall the next sitting, review', async () => {
    const { db, call, clock } = await setup();
    await call('start_session', { course: 'Bio' });
    const block = await call('record_results', {
      course: 'Bio',
      results: [
        { concept: 'Diffusion', checks: all(), hard_part: 'which way particles move' },
        { concept: 'Osmosis', checks: [{ points_hit: 1, points_total: 2 }], note: 'forgot the membrane' },
        { concept: 'tonicity', checks: [{ points_hit: 0, points_total: 2, skipped: true }] },
      ],
    });
    const out = block.json() as Record<string, any>;
    expect(out.results.map((r: any) => [r.concept, r.outcome])).toEqual([
      ['Diffusion', 'pass'],
      ['Osmosis', 'partial'],
      ['Tonicity', 'fail'],
    ]);
    expect(out.sitting).toMatchObject({ planned: 3, done: 3, remaining: [] });
    expect(out.sitting.next).toMatch(/done/);

    const states = async () =>
      Object.fromEntries(
        (await db.query<{ concept: string; state: number }>(
          'select n.concept, s.state from node n join node_state s on s.node_id = n.id',
        )).rows.map((r) => [r.concept, r.state]),
      );
    expect(await states()).toEqual({ Diffusion: 4, Osmosis: 2, Tonicity: 1 });

    // Same sitting, 3 hours later: still not a cold recall.
    clock.advance(3 * HOUR);
    await call('record_results', { course: 'Bio', results: [{ concept: 'Diffusion', checks: all() }] });
    expect((await states()).Diffusion).toBe(4);

    // A new sitting: Diffusion is cold, but coverage is 100% so recalls are on.
    const plan = (await call('start_session', { course: 'Bio' })).json() as Record<string, any>;
    expect(plan.sitting.phase).toBe('recall and teach');
    expect(plan.recall).toEqual([
      expect.objectContaining({ concept: 'Diffusion', kind: 'cold recall', ask_about: 'which way particles move' }),
    ]);
    expect(plan.teach.find((t: any) => t.concept === 'Osmosis')).toMatchObject({ last_note: 'forgot the membrane' });
    const recall = (await call('record_results', { course: 'Bio', results: [{ concept: 'Diffusion', checks: all() }] })).json() as Record<string, any>;
    expect(recall.results[0]).toMatchObject({ outcome: 'pass', change: 'retained' });
    expect((await states()).Diffusion).toBe(5);

    // A day later the review is due.
    clock.advance(25 * HOUR);
    const next = (await call('start_session', { course: 'Bio' })).json() as Record<string, any>;
    expect(next.recall[0]).toMatchObject({ concept: 'Diffusion', kind: 'review' });
    const review = (await call('record_results', { course: 'Bio', results: [{ concept: 'Diffusion', checks: all() }] })).json() as Record<string, any>;
    expect(review.results[0].change).toBe('review passed');

    // Every answer is logged with the server's time.
    const log = await db.query<{ kind: string; n: number }>(
      'select kind, count(*)::int as n from attempt group by kind order by kind',
    );
    expect(log.rows).toEqual([
      { kind: 'check', n: 6 },
      { kind: 'recall', n: 2 },
      { kind: 'review', n: 2 },
    ]);
  });

  it('takes "I already know this" as 3, which unlocks what depends on it', async () => {
    const { db, call } = await setup();
    await call('start_session', { course: 'Bio' });
    const res = await call('record_results', {
      course: 'Bio',
      results: [{ concept: 'Diffusion', known: true }, { concept: 'Osmosis', known: true }],
    });
    expect(res.isError).toBe(false);
    const plan = (await call('start_session', { course: 'Bio' })).json() as Record<string, any>;
    // Tonicity's prerequisites are self-rated, so it no longer drags them in first.
    expect(plan.teach[0]).toMatchObject({ concept: 'Tonicity' });
    expect(plan.teach.find((t: any) => t.concept === 'Osmosis')).toMatchObject({ where_they_are: 'says they know it, unchecked' });
    const states = await db.query<{ state: number }>('select state from node_state order by state');
    expect(states.rows.map((r) => r.state)).toEqual([0, 3, 3]);
  });

  it('rejects the whole block when one entry is wrong', async () => {
    const { db, call } = await setup();
    await call('start_session', { course: 'Bio' });
    const res = await call('record_results', {
      course: 'Bio',
      results: [
        { concept: 'Diffusion', checks: all() },
        { concept: 'Mitosis', checks: all() },
        { concept: 'diffusion', checks: all() },
        { concept: 'Osmosis', checks: all(), known: true },
        { concept: 'Tonicity', checks: [{ points_hit: 3, points_total: 2 }] },
      ],
    });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/Nothing was recorded/);
    expect(res.text).toMatch(/"Mitosis" is not a concept/);
    expect(res.text).toMatch(/more than once/);
    expect(res.text).toMatch(/either checks .* or known/);
    expect(res.text).toMatch(/points_hit is more than points_total/);
    expect((await db.query('select 1 from attempt')).rows).toHaveLength(0);
    expect((await db.query('select 1 from node_state where state <> 0')).rows).toHaveLength(0);
  });

  it('says when to come back when nothing is due', async () => {
    const { call } = await setup();
    await call('start_session', { course: 'Bio' });
    await call('record_results', {
      course: 'Bio',
      results: ['Diffusion', 'Osmosis', 'Tonicity'].map((concept) => ({ concept, checks: all() })),
    });
    const plan = (await call('start_session', { course: 'Bio' })).json() as Record<string, any>;
    expect(plan.teach).toEqual([]);
    expect(plan.recall).toEqual([]);
    expect(plan.nothing_due).toEqual({ next_due_in_minutes: 120 });
  });
});
