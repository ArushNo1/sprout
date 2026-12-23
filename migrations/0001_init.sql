-- 0001: Sprout's first tables.
--
-- A student owns courses. A course is a node bank: concepts (nodes) with
-- check questions, a weight, and dependencies on other nodes in the same
-- course. node_state holds where the student is on each node (states 0-5),
-- and state_change keeps every move so rules like "no 5 within 2 hours of
-- reaching 4" can be checked from history.
--
-- Course files and slides are never stored here, only the compiled node bank.

create table student (
  id            uuid primary key default gen_random_uuid(),
  google_sub    text not null unique,          -- Google's stable account id
  email         text not null,
  name          text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);

create table course (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references student (id) on delete cascade,
  name        text not null check (length(name) between 1 and 120),
  exam_date   date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
-- Course names are unique per student, ignoring case.
create unique index course_student_name_key on course (student_id, lower(name));

create table node (
  id          uuid primary key default gen_random_uuid(),
  course_id   uuid not null references course (id) on delete cascade,
  concept     text not null check (length(concept) between 1 and 120),
  summary     text not null,
  -- [{"question": "...", "answer_key": "..."}], 2 or 3 of them
  checks      jsonb not null check (jsonb_typeof(checks) = 'array' and jsonb_array_length(checks) between 2 and 3),
  weight      smallint not null check (weight between 1 and 3),
  position    integer not null,                -- order the node bank listed it in
  created_at  timestamptz not null default now()
);
-- Concept names are unique within a course, ignoring case.
create unique index node_course_concept_key on node (course_id, lower(concept));

-- "node_id depends on depends_on_id". save_course rejects cycles before
-- anything is written; the database only guards against self-loops.
create table node_dependency (
  node_id        uuid not null references node (id) on delete cascade,
  depends_on_id  uuid not null references node (id) on delete cascade,
  primary key (node_id, depends_on_id),
  check (node_id <> depends_on_id)
);
create index node_dependency_depends_on_idx on node_dependency (depends_on_id);

-- Where a student stands on a node. The meaning of each state and the moves
-- between them are still being settled, so this only fixes the range 0-5.
create table node_state (
  student_id        uuid not null references student (id) on delete cascade,
  node_id           uuid not null references node (id) on delete cascade,
  state             smallint not null default 0 check (state between 0 and 5),
  state_entered_at  timestamptz not null default now(),
  primary key (student_id, node_id)
);
create index node_state_node_idx on node_state (node_id);

-- Every state move, oldest first. Append-only.
create table state_change (
  id          bigint generated always as identity primary key,
  student_id  uuid not null references student (id) on delete cascade,
  node_id     uuid not null references node (id) on delete cascade,
  from_state  smallint not null check (from_state between 0 and 5),
  to_state    smallint not null check (to_state between 0 and 5),
  changed_at  timestamptz not null default now()
);
create index state_change_node_idx on state_change (student_id, node_id, changed_at desc);

-- Rules the student states in their own words ("skip weight 1 topics").
-- course_id null means the rule applies to every course.
create table study_rule (
  id          uuid primary key default gen_random_uuid(),
  student_id  uuid not null references student (id) on delete cascade,
  course_id   uuid references course (id) on delete cascade,
  text        text not null check (length(text) between 1 and 500),
  created_at  timestamptz not null default now()
);
create index study_rule_student_idx on study_rule (student_id);
