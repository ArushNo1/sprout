import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { runMigrations, versionFromFileName } from '../src/db/migrate';
import { loadMigrations } from '../scripts/load-migrations';
import { freshDb, makeStudent, pgliteDb } from './helpers/db';

describe('migrations', () => {
  it('apply once, then are skipped on the next run', async () => {
    const db = pgliteDb(new PGlite());
    const all = loadMigrations();
    expect(all.map((m) => m.version)).toEqual(expect.arrayContaining(['0001_init', '0002_node_ids']));
    expect(await runMigrations(db, all)).toEqual(all.map((m) => m.version));
    expect(await runMigrations(db, all)).toEqual([]);
  });

  it('roll back a failing migration and record nothing', async () => {
    const db = pgliteDb(new PGlite());
    await expect(
      runMigrations(db, [{ version: '0001_bad', sql: 'create table a (id int); select * from missing_table;' }]),
    ).rejects.toThrow(/0001_bad failed/);
    const tables = await db.query(`select 1 from information_schema.tables where table_name = 'a'`);
    expect(tables.rows).toHaveLength(0);
    const recorded = await db.query('select version from schema_migrations');
    expect(recorded.rows).toHaveLength(0);
  });

  it('only treats NNNN_name.sql files as migrations', () => {
    expect(versionFromFileName('0001_init.sql')).toBe('0001_init');
    expect(versionFromFileName('README.md')).toBeNull();
    expect(versionFromFileName('1_init.sql')).toBeNull();
  });
});

describe('schema rules', () => {
  it('refuse a concept id that is not a short lowercase slug', async () => {
    const { db } = await freshDb();
    const student = await makeStudent(db);
    const course = (await db.query<{ id: string }>(
      'insert into course (student_id, name) values ($1, $2) returning id', [student, 'C'],
    )).rows[0]!.id;
    const checks = JSON.stringify([{ question: 'q1', answer_key: 'a1' }, { question: 'q2', answer_key: 'a2' }]);
    await expect(
      db.query(
        `insert into node (course_id, key, concept, summary, checks, weight, position) values ($1, 'Has Space', 'A', 's', $2::jsonb, 1, 0)`,
        [course, checks],
      ),
    ).rejects.toThrow(/node_key_format/);
  });

  it('let a forgotten course name be used again', async () => {
    const { db } = await freshDb();
    const student = await makeStudent(db);
    await db.query(`insert into course (student_id, name, archived_at) values ($1, 'Bio', now())`, [student]);
    await db.query(`insert into course (student_id, name) values ($1, 'bio')`, [student]);
    expect((await db.query('select 1 from course')).rows).toHaveLength(2);
  });

  it('keep course names unique per student, ignoring case', async () => {
    const { db } = await freshDb();
    const student = await makeStudent(db);
    await db.query('insert into course (student_id, name) values ($1, $2)', [student, 'BSCI151']);
    await expect(
      db.query('insert into course (student_id, name) values ($1, $2)', [student, 'bsci151']),
    ).rejects.toThrow(/course_student_name_key/);
  });

  it('refuse a node that depends on itself and states outside 0-5', async () => {
    const { db } = await freshDb();
    const student = await makeStudent(db);
    const course = (await db.query<{ id: string }>(
      'insert into course (student_id, name) values ($1, $2) returning id', [student, 'C'],
    )).rows[0]!.id;
    const checks = JSON.stringify([{ question: 'q1', answer_key: 'a1' }, { question: 'q2', answer_key: 'a2' }]);
    const node = (await db.query<{ id: string }>(
      `insert into node (course_id, key, concept, summary, checks, weight, position)
       values ($1, 'osmosis', 'Osmosis', 's', $2::jsonb, 2, 0) returning id`, [course, checks],
    )).rows[0]!.id;
    await expect(
      db.query('insert into node_dependency (node_id, depends_on_id) values ($1, $1)', [node]),
    ).rejects.toThrow();
    await expect(
      db.query('insert into node_state (student_id, node_id, state) values ($1, $2, 6)', [student, node]),
    ).rejects.toThrow();
  });

  it('delete a course with everything under it', async () => {
    const { db } = await freshDb();
    const student = await makeStudent(db);
    const course = (await db.query<{ id: string }>(
      'insert into course (student_id, name) values ($1, $2) returning id', [student, 'C'],
    )).rows[0]!.id;
    const checks = JSON.stringify([{ question: 'q1', answer_key: 'a1' }, { question: 'q2', answer_key: 'a2' }]);
    const node = (await db.query<{ id: string }>(
      `insert into node (course_id, key, concept, summary, checks, weight, position)
       values ($1, 'a', 'A', 's', $2::jsonb, 1, 0) returning id`, [course, checks],
    )).rows[0]!.id;
    await db.query('insert into node_state (student_id, node_id) values ($1, $2)', [student, node]);
    await db.query('insert into study_rule (student_id, course_id, text) values ($1, $2, $3)', [student, course, 'x']);
    await db.query('delete from course where id = $1', [course]);
    for (const table of ['node', 'node_state', 'study_rule']) {
      expect((await db.query(`select 1 from ${table}`)).rows).toHaveLength(0);
    }
  });
});
