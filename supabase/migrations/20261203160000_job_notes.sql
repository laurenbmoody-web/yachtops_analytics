-- Notes on a job.
--
-- The Jobs card has had a Notes section for a long time: you type a note, it
-- appears, it looks saved. It was only ever written to the card in React state
-- and localStorage (team_jobs has no notes column, and fetchJobsFromSupabase
-- sets `notes: []` on every load), so a note vanished on refresh for its author
-- and never reached the person the job was assigned to.
--
-- Same shape and access as job_steps: shared the way the job is. Any active
-- member of the vessel can read and add notes; only the author edits or deletes
-- their own.

create table if not exists public.job_notes (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null,
  job_id      uuid not null references public.team_jobs(id) on delete cascade,
  text        text not null,
  author_id   uuid default auth.uid(),
  author_name text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists job_notes_job_idx
  on public.job_notes (job_id, created_at);

alter table public.job_notes enable row level security;

drop policy if exists job_notes_select on public.job_notes;
create policy job_notes_select on public.job_notes
  for select using (
    tenant_id in (
      select tm.tenant_id from public.tenant_members tm
      where tm.user_id = auth.uid() and tm.active = true
    )
  );

drop policy if exists job_notes_insert on public.job_notes;
create policy job_notes_insert on public.job_notes
  for insert with check (
    author_id = auth.uid()
    and tenant_id in (
      select tm.tenant_id from public.tenant_members tm
      where tm.user_id = auth.uid() and tm.active = true
    )
  );

drop policy if exists job_notes_update on public.job_notes;
create policy job_notes_update on public.job_notes
  for update using (author_id = auth.uid())
  with check (author_id = auth.uid());

drop policy if exists job_notes_delete on public.job_notes;
create policy job_notes_delete on public.job_notes
  for delete using (author_id = auth.uid());
