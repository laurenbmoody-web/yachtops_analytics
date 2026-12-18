-- Duties RLS hardening
--
-- Context: an audit of the duties subsystem found three issues.
--   1) HIGH  — public.sync_rotation_job is SECURITY DEFINER (bypasses RLS) and
--      had EXECUTE granted to anon/public with no caller authorization, so it
--      could write team_jobs rows into any tenant/department.
--   2) MED   — the write policies on the duty tables checked only tenant+tier,
--      not department, so a CHIEF/HOD could write any department's duties via
--      the API (the own-department rule was UI-only).
--   3) LOW   — rotation_assignments carried redundant/overlapping policies and a
--      dead `status = 'ACTIVE'` convention (statuses are stored lowercase).
--
-- This migration: locks down sync_rotation_job, department-scopes the write
-- policies (COMMAND writes any department; CHIEF/HOD only their own), and
-- consolidates the rotation_assignments policies. Reads stay tenant-scoped.

-- ============================================================
-- 1) sync_rotation_job — lock down + authorize the caller
-- ============================================================
revoke execute on function public.sync_rotation_job(uuid, uuid, uuid, uuid, date, text, uuid) from public;
revoke execute on function public.sync_rotation_job(uuid, uuid, uuid, uuid, date, text, uuid) from anon;
grant  execute on function public.sync_rotation_job(uuid, uuid, uuid, uuid, date, text, uuid) to authenticated, service_role;

create or replace function public.sync_rotation_job(
  p_assignment_id uuid, p_tenant_id uuid, p_department_id uuid, p_member_id uuid,
  p_date date, p_title text, p_created_by uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path = public
as $function$
declare
  v_job_id uuid;
begin
  if p_tenant_id is null or p_member_id is null or p_date is null or p_title is null then
    raise notice 'sync_rotation_job: missing required fields (tenant_id=%, member_id=%, date=%, title=%)',
      p_tenant_id, p_member_id, p_date, p_title;
    return null;
  end if;

  -- Authorization: unless called server-side (service_role), the caller must be
  -- an active COMMAND / CHIEF / HOD of this tenant, and CHIEF/HOD only for their
  -- own department. Mirrors the rotation_assignments write policies and the UI.
  if coalesce(auth.role(), '') <> 'service_role' then
    if not exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = p_tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (
          tm.permission_tier = 'COMMAND'
          or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = p_department_id)
        )
    ) then
      raise exception 'sync_rotation_job: not authorized for tenant % department %', p_tenant_id, p_department_id
        using errcode = '42501';
    end if;
  end if;

  -- created_by is NOT NULL. With no caller supplied, the round's own member is
  -- the only defensible answer -- never some other member picked at random.
  if p_created_by is null then
    p_created_by := p_member_id;
  end if;

  if p_assignment_id is not null then
    select id into v_job_id
    from public.team_jobs
    where rotation_assignment_id = p_assignment_id
      and source = 'rotation'
    limit 1;
  end if;

  if v_job_id is null then
    select id into v_job_id
    from public.team_jobs
    where tenant_id = p_tenant_id
      and assigned_to = p_member_id
      and due_date = p_date
      and source = 'rotation'
      and title = p_title
    limit 1;
  end if;

  if v_job_id is not null then
    update public.team_jobs
    set title = p_title,
        assigned_to = p_member_id,
        due_date = p_date,
        department_id = p_department_id,
        updated_at = now()
    where id = v_job_id;

    if p_assignment_id is not null then
      update public.rotation_assignments
      set linked_job_id = v_job_id
      where id = p_assignment_id and linked_job_id is null;
    end if;

    return v_job_id;
  else
    insert into public.team_jobs (
      tenant_id, department_id, title, assigned_to, due_date, status, source,
      rotation_assignment_id, created_by, is_private, cross_dept_status,
      created_at, updated_at
    ) values (
      p_tenant_id, p_department_id, p_title, p_member_id, p_date, 'OPEN', 'rotation',
      p_assignment_id, p_created_by, false, 'NONE', now(), now()
    )
    returning id into v_job_id;

    if p_assignment_id is not null then
      update public.rotation_assignments
      set linked_job_id = v_job_id
      where id = p_assignment_id;
    end if;

    return v_job_id;
  end if;
exception
  when insufficient_privilege then
    raise;  -- let authorization failures propagate to the client
  when others then
    raise notice 'sync_rotation_job error for assignment %: %', p_assignment_id, sqlerrm;
    return null;
end;
$function$;

-- ============================================================
-- 2) duty_set_templates — department-scoped writes
-- ============================================================
drop policy if exists duty_set_templates_insert on public.duty_set_templates;
drop policy if exists duty_set_templates_update on public.duty_set_templates;
drop policy if exists duty_set_templates_delete on public.duty_set_templates;

create policy duty_set_templates_insert on public.duty_set_templates
  for insert to authenticated
  with check (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = duty_set_templates.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = duty_set_templates.department_id))
    )
  );

create policy duty_set_templates_update on public.duty_set_templates
  for update to authenticated
  using (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = duty_set_templates.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = duty_set_templates.department_id))
    )
  )
  with check (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = duty_set_templates.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = duty_set_templates.department_id))
    )
  );

create policy duty_set_templates_delete on public.duty_set_templates
  for delete to authenticated
  using (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = duty_set_templates.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = duty_set_templates.department_id))
    )
  );

-- ============================================================
-- 3) duty_bundles — department-scoped writes
-- ============================================================
drop policy if exists duty_bundles_insert on public.duty_bundles;
drop policy if exists duty_bundles_update on public.duty_bundles;
drop policy if exists duty_bundles_delete on public.duty_bundles;

create policy duty_bundles_insert on public.duty_bundles
  for insert to authenticated
  with check (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = duty_bundles.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = duty_bundles.department_id))
    )
  );

create policy duty_bundles_update on public.duty_bundles
  for update to authenticated
  using (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = duty_bundles.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = duty_bundles.department_id))
    )
  )
  with check (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = duty_bundles.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = duty_bundles.department_id))
    )
  );

create policy duty_bundles_delete on public.duty_bundles
  for delete to authenticated
  using (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = duty_bundles.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = duty_bundles.department_id))
    )
  );

-- ============================================================
-- 4) rotation_assignments — consolidate + department-scoped writes
-- ============================================================
drop policy if exists rotation_assignments_write_command_chief on public.rotation_assignments;
drop policy if exists rotation_assignments_insert on public.rotation_assignments;
drop policy if exists rotation_assignments_update on public.rotation_assignments;
drop policy if exists rotation_assignments_delete on public.rotation_assignments;
drop policy if exists rotation_assignments_select on public.rotation_assignments;
drop policy if exists rotation_assignments_select_tenant on public.rotation_assignments;

-- Read: any active member of the tenant (the schedule is gated in the UI).
create policy rotation_assignments_select on public.rotation_assignments
  for select to authenticated
  using (
    tenant_id in (
      select tm.tenant_id from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
    )
  );

create policy rotation_assignments_insert on public.rotation_assignments
  for insert to authenticated
  with check (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = rotation_assignments.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = rotation_assignments.department_id))
    )
  );

create policy rotation_assignments_update on public.rotation_assignments
  for update to authenticated
  using (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = rotation_assignments.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = rotation_assignments.department_id))
    )
  )
  with check (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = rotation_assignments.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = rotation_assignments.department_id))
    )
  );

create policy rotation_assignments_delete on public.rotation_assignments
  for delete to authenticated
  using (
    exists (
      select 1 from public.tenant_members tm
      where tm.user_id = auth.uid()
        and tm.tenant_id = rotation_assignments.tenant_id
        and tm.active = true
        and lower(coalesce(tm.status, 'active')) <> 'invited'
        and (tm.permission_tier = 'COMMAND'
             or (tm.permission_tier in ('CHIEF', 'HOD') and tm.department_id = rotation_assignments.department_id))
    )
  );
