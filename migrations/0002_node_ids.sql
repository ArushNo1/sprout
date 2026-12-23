-- 0002: concepts get stable ids, and nothing is ever deleted by a save.
--
-- node.key is the short id Claude gives each concept ("osmosis",
-- "membrane-transport"). Dependencies and progress follow the id, so a
-- concept can be renamed without losing anything.
--
-- archived_at hides a concept that a later save left out, or a course the
-- student asked to forget, without deleting its progress. Names only need to
-- be unique among what's still showing.

alter table node add column key text;
update node set key = 'n' || position;
alter table node alter column key set not null;
alter table node add constraint node_key_format check (key ~ '^[a-z0-9][a-z0-9_-]{0,59}$');
create unique index node_course_key_key on node (course_id, key);

alter table node add column archived_at timestamptz;
drop index node_course_concept_key;
create unique index node_course_concept_key on node (course_id, lower(concept)) where archived_at is null;

alter table course add column archived_at timestamptz;
drop index course_student_name_key;
create unique index course_student_name_key on course (student_id, lower(name)) where archived_at is null;
