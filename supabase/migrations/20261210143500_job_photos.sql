-- Photos on jobs: a text[] of Storage object paths (like labels), plus a
-- private job-photos bucket scoped to tenant members (mirrors laundry-photos).
alter table public.team_jobs add column if not exists photos text[] not null default '{}';

insert into storage.buckets (id, name, public)
values ('job-photos', 'job-photos', false)
on conflict (id) do nothing;

drop policy if exists "job_photos_read" on storage.objects;
drop policy if exists "job_photos_insert" on storage.objects;
drop policy if exists "job_photos_delete" on storage.objects;

create policy "job_photos_read" on storage.objects for select
  using (bucket_id = 'job-photos' and is_tenant_member((nullif((storage.foldername(name))[1], ''))::uuid));
create policy "job_photos_insert" on storage.objects for insert
  with check (bucket_id = 'job-photos' and is_tenant_member((nullif((storage.foldername(name))[1], ''))::uuid));
create policy "job_photos_delete" on storage.objects for delete
  using (bucket_id = 'job-photos' and is_tenant_member((nullif((storage.foldername(name))[1], ''))::uuid));
