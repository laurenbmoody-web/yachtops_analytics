-- Department guides: handbooks, SOPs, quick guides and area guides that a
-- department's crew can read and its HOD/Chief keeps up to date.
--
-- Deliberately separate from vessel_documents: that vault is the ship's papers
-- and stays Command/Chief only. Nothing here widens access to it.
--
-- READ    published guides for your own department, plus any shared with all
--         crew. Command reads everything; a department's Chief/HOD also reads
--         its drafts.
-- WRITE   Command anywhere; Chief/HOD in their own department only.
--         department_id null = vessel-wide, which only Command can write.
--
-- A written guide keeps its text in `body`, so it is saved for offline reading
-- by the normal read cache:
--   { "steps": [{ "id", "text", "photo_path" }], "products": [..], "warning": ".." }
-- An uploaded guide has file_path instead.
--
-- Plain CREATE TABLE on purpose: if a table of this name already exists with
-- another shape, stop here rather than half-apply on top of it.

create table public.department_guides (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references public.tenants(id) on delete cascade,
  -- restrict, never set null: null means vessel-wide, so clearing it would
  -- publish one department's guides to everyone.
  department_id   uuid references public.departments(id) on delete restrict,
  shared_with_all boolean not null default false,
  kind            text not null default 'sop'
                    check (kind in ('handbook', 'sop', 'quick_guide', 'area_guide')),
  title           text not null check (length(btrim(title)) > 0),
  summary         text,
  body            jsonb not null default '{}'::jsonb check (jsonb_typeof(body) = 'object'),
  file_path       text,
  file_name       text,
  mime_type       text,
  size_bytes      bigint,
  status          text not null default 'draft' check (status in ('draft', 'published')),
  created_by      uuid,
  updated_by      uuid,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index department_guides_tenant_dept_idx
  on public.department_guides (tenant_id, department_id);

comment on table public.department_guides is
  'Handbooks, SOPs and quick guides by department. department_id null = vessel-wide (Command writes).';

-- ── who may do what ────────────────────────────────────────────────────────

create or replace function public.is_guide_editor(p_tenant uuid, p_department uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.tenant_members tm
     where tm.tenant_id = p_tenant
       and tm.user_id = auth.uid()
       and tm.active = true
       and (
         upper(coalesce(tm.permission_tier_override, tm.permission_tier, '')) = 'COMMAND'
         or (
           upper(coalesce(tm.permission_tier_override, tm.permission_tier, '')) in ('CHIEF', 'HOD')
           and p_department is not null
           and tm.department_id = p_department
         )
       )
  );
$$;

comment on function public.is_guide_editor is
  'Command anywhere on the vessel; Chief/HOD in their own department only.';

create or replace function public.is_guide_reader(p_tenant uuid, p_department uuid, p_shared boolean)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select exists (
    select 1 from public.tenant_members tm
     where tm.tenant_id = p_tenant
       and tm.user_id = auth.uid()
       and tm.active = true
       and (p_shared or p_department is null or tm.department_id = p_department)
  );
$$;

comment on function public.is_guide_reader is
  'Active crew of the vessel who may read a PUBLISHED guide: own department, shared, or vessel-wide.';

revoke all on function public.is_guide_editor(uuid, uuid) from public;
revoke all on function public.is_guide_reader(uuid, uuid, boolean) from public;
grant execute on function public.is_guide_editor(uuid, uuid) to authenticated;
grant execute on function public.is_guide_reader(uuid, uuid, boolean) to authenticated;

-- Who wrote it and when come from the session, not from what the client sends.
create or replace function public.department_guides_stamp()
returns trigger
language plpgsql
set search_path to 'public'
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    if new.tenant_id is distinct from old.tenant_id then
      raise exception 'A guide cannot be moved to another vessel';
    end if;
  end if;
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  new.updated_at := now();
  return new;
end;
$$;

create trigger department_guides_stamp
  before insert or update on public.department_guides
  for each row execute function public.department_guides_stamp();

alter table public.department_guides enable row level security;
grant select, insert, update, delete on public.department_guides to authenticated;

create policy department_guides_select on public.department_guides
  for select to authenticated using (
    public.is_guide_editor(tenant_id, department_id)
    or (status = 'published' and public.is_guide_reader(tenant_id, department_id, shared_with_all))
  );

create policy department_guides_insert on public.department_guides
  for insert to authenticated with check (public.is_guide_editor(tenant_id, department_id));

-- Both sides checked, so a HOD cannot move a guide into (or out of) a
-- department that is not theirs.
create policy department_guides_update on public.department_guides
  for update to authenticated
  using (public.is_guide_editor(tenant_id, department_id))
  with check (public.is_guide_editor(tenant_id, department_id));

create policy department_guides_delete on public.department_guides
  for delete to authenticated using (public.is_guide_editor(tenant_id, department_id));

-- ── files: {tenant_id}/{guide_id}/{file} in a private bucket ───────────────
-- A file follows its guide: the guide row is created first, and whoever can
-- read that row can read its files. The select policy's subquery runs under
-- department_guides' own RLS, so the two can never disagree.

insert into storage.buckets (id, name, public, file_size_limit)
values ('department-guides', 'department-guides', false, 52428800)
on conflict (id) do nothing;

create policy department_guides_files_read on storage.objects
  for select to authenticated using (
    bucket_id = 'department-guides'
    and exists (
      select 1 from public.department_guides g
       where g.tenant_id::text = (storage.foldername(objects.name))[1]
         and g.id::text = (storage.foldername(objects.name))[2]
    )
  );

create policy department_guides_files_insert on storage.objects
  for insert to authenticated with check (
    bucket_id = 'department-guides'
    and exists (
      select 1 from public.department_guides g
       where g.tenant_id::text = (storage.foldername(objects.name))[1]
         and g.id::text = (storage.foldername(objects.name))[2]
         and public.is_guide_editor(g.tenant_id, g.department_id)
    )
  );

create policy department_guides_files_delete on storage.objects
  for delete to authenticated using (
    bucket_id = 'department-guides'
    and exists (
      select 1 from public.department_guides g
       where g.tenant_id::text = (storage.foldername(objects.name))[1]
         and g.id::text = (storage.foldername(objects.name))[2]
         and public.is_guide_editor(g.tenant_id, g.department_id)
    )
  );
