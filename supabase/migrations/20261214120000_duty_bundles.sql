-- Reusable duty bundles: a chief groups duties into "a fair day's work"
-- (e.g. Dayheads + Captain's Cabin as one bundle, Crew Mess as another), and
-- Auto-fill rotates whole bundles through the crew. Fairness is the chief's
-- bundle design, not an effort estimate the app can't judge.
--
-- A bundle is just a named list of duty_set_template ids per department. When
-- Auto-fill places a bundle on a person for a day, it still creates one
-- rotation_assignment per due duty, so jobs / checklists are unchanged.

create table if not exists public.duty_bundles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  department_id uuid,
  name text not null,
  template_ids uuid[] not null default '{}',
  created_by uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists idx_duty_bundles_tenant_dept
  on public.duty_bundles(tenant_id, department_id);

alter table public.duty_bundles enable row level security;

-- Any active (non-invited) tenant member reads; COMMAND / CHIEF / HOD manage —
-- mirrors duty_set_templates.
drop policy if exists duty_bundles_select on public.duty_bundles;
create policy duty_bundles_select on public.duty_bundles
  for select to authenticated
  using (tenant_id in (
    select tm.tenant_id from public.tenant_members tm
    where tm.user_id = auth.uid() and tm.active = true
      and lower(coalesce(tm.status, 'active')) <> 'invited'));

drop policy if exists duty_bundles_insert on public.duty_bundles;
create policy duty_bundles_insert on public.duty_bundles
  for insert to authenticated
  with check (tenant_id in (
    select tm.tenant_id from public.tenant_members tm
    where tm.user_id = auth.uid() and tm.active = true
      and lower(coalesce(tm.status, 'active')) <> 'invited'
      and tm.permission_tier = any (array['COMMAND', 'CHIEF', 'HOD'])));

drop policy if exists duty_bundles_update on public.duty_bundles;
create policy duty_bundles_update on public.duty_bundles
  for update to authenticated
  using (tenant_id in (
    select tm.tenant_id from public.tenant_members tm
    where tm.user_id = auth.uid() and tm.active = true
      and lower(coalesce(tm.status, 'active')) <> 'invited'
      and tm.permission_tier = any (array['COMMAND', 'CHIEF', 'HOD'])));

drop policy if exists duty_bundles_delete on public.duty_bundles;
create policy duty_bundles_delete on public.duty_bundles
  for delete to authenticated
  using (tenant_id in (
    select tm.tenant_id from public.tenant_members tm
    where tm.user_id = auth.uid() and tm.active = true
      and lower(coalesce(tm.status, 'active')) <> 'invited'
      and tm.permission_tier = any (array['COMMAND', 'CHIEF', 'HOD'])));
