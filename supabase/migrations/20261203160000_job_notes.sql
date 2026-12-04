-- Notes on a job: let the Jobs card's Notes section use public.job_notes.
--
-- The card's Notes section only ever wrote to React state and localStorage,
-- so a note vanished on refresh and never reached the assignee. public.job_notes
-- already exists (the Edit Job modal writes comments to it) with columns
-- id, tenant_id, job_id, note, created_by, created_at, and RLS from
-- 20260615130000_enable_rls_four_exposed_tables.sql (any active member reads
-- and adds; author edits; author or COMMAND deletes). That table and its
-- policies are kept as they are. This only adds the author's display name, so
-- the card can show who wrote a note without a profile lookup per note.

alter table public.job_notes add column if not exists author_name text;

create index if not exists job_notes_job_idx
  on public.job_notes (job_id, created_at);
