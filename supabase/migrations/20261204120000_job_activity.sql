-- Activity log for team jobs: an append-only history of edits, completions and
-- comments, shown in the job drawer's metadata. Tenant-scoped and author-
-- stamped, the same shape as job_notes so the offline outbox can write it.

create table if not exists public.job_activity (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  job_id uuid not null,
  actor_id uuid,
  actor_name text,
  kind text not null,          -- field | comment_added | comment_deleted
                               -- | completed | reopened | created
  field text,                  -- which field changed, for a field edit
  summary text not null,       -- the human sentence shown in the log
  detail jsonb,                -- optional { from, to }
  created_at timestamptz not null default now()
);

create index if not exists job_activity_job_idx
  on public.job_activity (tenant_id, job_id, created_at desc);

alter table public.job_activity enable row level security;

-- Any active member of the job's tenant can read the history.
drop policy if exists job_activity_select on public.job_activity;
create policy job_activity_select on public.job_activity for select
  using (exists (select 1 from public.tenant_members tm
    where tm.tenant_id = job_activity.tenant_id and tm.user_id = auth.uid() and tm.active));

-- You can only write entries stamped with your own id, in your own tenant.
drop policy if exists job_activity_insert on public.job_activity;
create policy job_activity_insert on public.job_activity for insert
  with check (actor_id = auth.uid() and exists (select 1 from public.tenant_members tm
    where tm.tenant_id = job_activity.tenant_id and tm.user_id = auth.uid() and tm.active));

-- Append-only: no update or delete policies, so the history cannot be rewritten
-- from the app.
