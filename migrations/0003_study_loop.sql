-- 0002: what the study loop needs.
--
-- study_session is one sitting: the plan start_session made and how many
-- bites it allows. node_state learns when a concept was learned (and in which
-- sitting, since a cold recall can't happen in the same one), the hard part to
-- recall later, a short note on partials, and where it is on the review
-- ladder. attempt logs every graded answer with the server's time, so a
-- mastery model can be fitted later from real data.

create table study_session (
  id           uuid primary key default gen_random_uuid(),
  student_id   uuid not null references student (id) on delete cascade,
  course_id    uuid not null references course (id) on delete cascade,
  started_at   timestamptz not null default now(),
  bite_budget  smallint not null check (bite_budget between 1 and 40),
  plan         jsonb not null default '[]'::jsonb   -- node ids, in the order planned
);
create index study_session_course_idx on study_session (student_id, course_id, started_at desc);

alter table node_state
  add column learned_at          timestamptz,
  add column learned_session_id  uuid references study_session (id) on delete set null,
  add column hard_part           text check (length(hard_part) <= 300),
  add column note                text check (length(note) <= 200),
  add column first_taught_at     timestamptz,
  add column last_touched_at     timestamptz,
  add column review_step         smallint check (review_step >= 0),
  add column next_review_at      timestamptz;

create table attempt (
  id            bigint generated always as identity primary key,
  student_id    uuid not null references student (id) on delete cascade,
  node_id       uuid not null references node (id) on delete cascade,
  session_id    uuid references study_session (id) on delete set null,
  kind          text not null check (kind in ('check', 'recall', 'review', 'self_rating')),
  points_hit    smallint check (points_hit >= 0),
  points_total  smallint check (points_total >= 1),
  skipped       boolean not null default false,
  outcome       text check (outcome in ('pass', 'partial', 'fail')),
  from_state    smallint not null check (from_state between 0 and 5),
  to_state      smallint not null check (to_state between 0 and 5),
  answered_at   timestamptz not null default now()
);
create index attempt_node_idx on attempt (student_id, node_id, answered_at);

-- A rule can also carry a setting the server reads. For now, just one.
alter table study_rule
  add column bites_per_sitting smallint check (bites_per_sitting between 2 and 20);
