-- Guest preference back-sync moves to the server.
--
-- guests.allergies / guests.health_conditions / guests.preferences_summary are
-- kept in step with the guest's guest_preferences rows. The client used to do
-- it after every write (src/utils/preferencesSync.js) by re-reading the rows it
-- could see and rewriting the guest. Problems:
--   * Offline, that read comes from the device's saved copy, so it could not
--     safely be made offline-capable.
--   * Writers that bypassed preferencesStorage (the preference wizard) never
--     synced at all.
--   * It REBUILT guests.allergies from preference rows only, so an allergy
--     typed straight onto the guest record was silently dropped the moment
--     any allergy preference was saved.
--
-- Now a trigger does it on every insert / update / delete, whoever writes and
-- whenever an offline write lands:
--   * allergies / health_conditions are edited by DELTA — add the item that
--     was added, remove the item that was removed (unless another preference
--     still lists it). Items that came from anywhere else are never touched.
--   * preferences_summary (non-safety narrative) is rebuilt as before.
-- Each change appends a guests.history_log entry in the same camelCase shape
-- as src/utils/guestHistoryLog.js.

-- Is this preference row real (not a legacy auto-synced mirror)?
create or replace function public.guest_pref_is_real(p_source text, p_tags jsonb)
returns boolean language sql immutable as $$
  select coalesce(p_source, '') <> 'guest_profile'
     and not (coalesce(p_tags, '[]'::jsonb) ?| array['auto-synced', 'auto_synced'])
$$;

create or replace function public.guest_history_entry(p_action text, p_changes jsonb)
returns jsonb language sql volatile as $$
  select jsonb_build_object(
    'id', 'history-' || (extract(epoch from clock_timestamp()) * 1000)::bigint || '-' || substr(md5(random()::text), 1, 9),
    'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'action', p_action, 'actorUserId', auth.uid(), 'changes', p_changes)
$$;

-- Comma list edit: remove p_remove (case-insensitive) unless still listed by
-- another real preference for this guest/column, then append p_add if absent.
create or replace function public.guest_allergy_delta(p_guest uuid, p_health boolean, p_remove text, p_add text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  cur text; items text[]; next text;
  rm text := nullif(btrim(coalesce(p_remove, '')), '');
  ad text := nullif(btrim(coalesce(p_add, '')), '');
  col text := case when p_health then 'health_conditions' else 'allergies' end;
begin
  if p_guest is null or (rm is null and ad is null) or lower(coalesce(rm, '')) = lower(coalesce(ad, '')) then return; end if;
  select id, allergies, health_conditions into g from public.guests where id = p_guest for update;
  if not found then return; end if;
  cur := coalesce(case when p_health then g.health_conditions else g.allergies end, '');
  items := array(select btrim(x) from unnest(string_to_array(cur, ',')) x where btrim(x) <> '');

  if rm is not null and not exists (
       select 1 from public.guest_preferences gp
        where gp.guest_id = p_guest and gp.category = 'Allergies'
          and ((gp.key = 'Health Conditions') = p_health)
          and lower(btrim(gp.value)) = lower(rm)
          and public.guest_pref_is_real(gp.source, gp.tags)) then
    items := array(select x from unnest(items) x where lower(x) <> lower(rm));
  end if;
  if ad is not null and not exists (select 1 from unnest(items) x where lower(x) = lower(ad)) then
    items := items || ad;
  end if;

  next := array_to_string(items, ', ');
  if next = cur then return; end if;

  update public.guests set
      allergies = case when p_health then allergies else next end,
      health_conditions = case when p_health then next else health_conditions end,
      history_log = coalesce(case when jsonb_typeof(history_log) = 'array' then history_log end, '[]'::jsonb)
        || jsonb_build_array(public.guest_history_entry(
             case when p_health then 'health_conditions_changed' else 'allergies_changed' end,
             jsonb_build_object(col, jsonb_build_object('from', nullif(cur, ''), 'to', nullif(next, '')))))
   where id = p_guest;
end;
$$;

create or replace function public.rebuild_guest_preferences_summary(p_guest uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare g record; v_sum text;
begin
  if p_guest is null then return; end if;
  select id, preferences_summary into g from public.guests where id = p_guest for update;
  if not found then return; end if;
  select coalesce(string_agg(case when coalesce(btrim(key), '') <> '' then btrim(key) || ': ' || btrim(value) else btrim(value) end,
                             '. ' order by category, created_at, id), '')
    into v_sum
    from public.guest_preferences
   where guest_id = p_guest and category is distinct from 'Allergies'
     and coalesce(btrim(value), '') <> '' and public.guest_pref_is_real(source, tags);
  if v_sum <> '' and v_sum !~ '[.!?]$' then v_sum := v_sum || '.'; end if;
  if coalesce(g.preferences_summary, '') = v_sum then return; end if;
  update public.guests set
      preferences_summary = v_sum,
      history_log = coalesce(case when jsonb_typeof(history_log) = 'array' then history_log end, '[]'::jsonb)
        || jsonb_build_array(public.guest_history_entry('preferences_changed',
             jsonb_build_object('preferences_summary', jsonb_build_object('from', nullif(g.preferences_summary, ''), 'to', nullif(v_sum, '')))))
   where id = p_guest;
end;
$$;

revoke all on function public.guest_allergy_delta(uuid, boolean, text, text) from public, anon, authenticated;
revoke all on function public.rebuild_guest_preferences_summary(uuid) from public, anon, authenticated;

create or replace function public.trg_guest_preferences_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  old_allergy boolean := tg_op in ('UPDATE', 'DELETE') and old.category = 'Allergies' and public.guest_pref_is_real(old.source, old.tags);
  new_allergy boolean := tg_op in ('INSERT', 'UPDATE') and new.category = 'Allergies' and public.guest_pref_is_real(new.source, new.tags);
  old_health boolean := old_allergy and old.key = 'Health Conditions';
  new_health boolean := new_allergy and new.key = 'Health Conditions';
begin
  -- Allergies / health: remove what left, add what arrived.
  if old_allergy and new_allergy and old.guest_id = new.guest_id and old_health = new_health then
    perform public.guest_allergy_delta(new.guest_id, new_health, old.value, new.value);
  else
    if old_allergy then perform public.guest_allergy_delta(old.guest_id, old_health, old.value, null); end if;
    if new_allergy then perform public.guest_allergy_delta(new.guest_id, new_health, null, new.value); end if;
  end if;

  -- Narrative summary: rebuild for any guest whose non-allergy rows changed.
  if tg_op in ('INSERT', 'UPDATE') and new.category is distinct from 'Allergies' then
    perform public.rebuild_guest_preferences_summary(new.guest_id);
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.category is distinct from 'Allergies'
     and (tg_op = 'DELETE' or old.guest_id is distinct from new.guest_id or new.category = 'Allergies') then
    perform public.rebuild_guest_preferences_summary(old.guest_id);
  end if;
  return null;
end;
$$;

drop trigger if exists guest_preferences_sync on public.guest_preferences;
create trigger guest_preferences_sync
  after insert or update or delete on public.guest_preferences
  for each row execute function public.trg_guest_preferences_sync();
