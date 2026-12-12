-- Access tests for 20261212090000_department_guides.sql.
--
-- Runs on a throwaway Postgres (see .github/workflows/tests.yml), never on a
-- real project: it builds just enough of Supabase (roles, auth.uid(), storage,
-- the tables the migration references), applies the real migration file, then
-- acts as each kind of crew member. Any failed check aborts with an error.
\set ON_ERROR_STOP on

-- ── the parts of Supabase the migration leans on ───────────────────────────
create role anon nologin;
create role authenticated nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable
  as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated;

create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable
  as $$ select (string_to_array(name, '/'))[1 : array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema storage to anon, authenticated;
grant select, insert, update, delete on storage.objects to anon, authenticated;

create table public.tenants (id uuid primary key);
create table public.departments (id uuid primary key, name text);
create table public.tenant_members (
  tenant_id uuid, user_id uuid, department_id uuid,
  permission_tier text, permission_tier_override text, active boolean
);
-- Locked down on purpose: the helpers must work without the caller being able
-- to read the membership table.
alter table public.tenant_members enable row level security;

\ir ../migrations/20261212090000_department_guides.sql

-- ── people ─────────────────────────────────────────────────────────────────
-- vessels: a1 (ours), b1 (another). departments: d1 Interior, d2 Deck.
create function pg_temp.u(t text) returns uuid language sql immutable
  as $$ select (lpad(t, 8, '0') || '-0000-4000-8000-000000000000')::uuid $$;

insert into public.tenants values (pg_temp.u('a1')), (pg_temp.u('b1'));
insert into public.departments values (pg_temp.u('d1'), 'Interior'), (pg_temp.u('d2'), 'Deck');
insert into public.tenant_members values
  (pg_temp.u('a1'), pg_temp.u('1'), null,            'COMMAND', null,  true),   -- 1 captain
  (pg_temp.u('a1'), pg_temp.u('2'), pg_temp.u('d1'), 'CHIEF',   null,  true),   -- 2 chief stew
  (pg_temp.u('a1'), pg_temp.u('3'), pg_temp.u('d1'), 'HOD',     null,  true),   -- 3 interior HOD
  (pg_temp.u('a1'), pg_temp.u('4'), pg_temp.u('d1'), 'CREW',    null,  true),   -- 4 stew
  (pg_temp.u('a1'), pg_temp.u('5'), pg_temp.u('d2'), 'CREW',    null,  true),   -- 5 deckhand
  (pg_temp.u('a1'), pg_temp.u('6'), pg_temp.u('d2'), 'CHIEF',   null,  true),   -- 6 chief of deck
  (pg_temp.u('a1'), pg_temp.u('7'), pg_temp.u('d1'), 'CHIEF',   null,  false),  -- 7 left the vessel
  (pg_temp.u('b1'), pg_temp.u('8'), pg_temp.u('d1'), 'COMMAND', null,  true),   -- 8 captain, other vessel
  (pg_temp.u('a1'), pg_temp.u('9'), pg_temp.u('d1'), 'CREW',    'HOD', true),   -- 9 crew raised to HOD
  (pg_temp.u('a1'), pg_temp.u('10'), pg_temp.u('d1'), 'CHIEF',  'CREW', true);  -- 10 chief lowered to crew

insert into public.department_guides (id, tenant_id, department_id, title, status, shared_with_all) values
  (pg_temp.u('e1'), pg_temp.u('a1'), pg_temp.u('d1'), 'Laundry SOP',     'published', false),
  (pg_temp.u('e2'), pg_temp.u('a1'), pg_temp.u('d1'), 'Turndown draft',  'draft',     false),
  (pg_temp.u('e3'), pg_temp.u('a1'), pg_temp.u('d1'), 'Crew mess rules', 'published', true),
  (pg_temp.u('e4'), pg_temp.u('a1'), pg_temp.u('d2'), 'Tender SOP',      'published', false),
  (pg_temp.u('e5'), pg_temp.u('a1'), null,            'Crew handbook',   'published', false),
  (pg_temp.u('e6'), pg_temp.u('a1'), pg_temp.u('d1'), 'Shared draft',    'draft',     true),
  (pg_temp.u('e7'), pg_temp.u('a1'), null,            'Handbook draft',  'draft',     false),
  (pg_temp.u('e8'), pg_temp.u('b1'), pg_temp.u('d1'), 'Other vessel',    'published', true);
insert into storage.objects (bucket_id, name)
  select 'department-guides', tenant_id || '/' || id || '/file.pdf' from public.department_guides;

-- ── helpers ────────────────────────────────────────────────────────────────
create function public.t_reads(who text, expected text) returns void language plpgsql as $$
declare got text; files int;
begin
  perform set_config('test.uid', who, true);
  set local role authenticated;
  select coalesce(string_agg(title, ', ' order by title), '') into got from public.department_guides;
  select count(*) into files from storage.objects;
  reset role;
  if got is distinct from expected then
    raise exception 'reader %: expected [%], got [%]', who, expected, got;
  end if;
  -- Files must follow the rows exactly.
  if files <> coalesce(array_length(string_to_array(nullif(expected, ''), ', '), 1), 0) then
    raise exception 'reader %: sees % files for guides [%]', who, files, expected;
  end if;
end $$;

-- Runs one statement as a person. want = rows it should affect; -1 = refused.
create function public.t_writes(who text, label text, stmt text, want int) returns void language plpgsql as $$
declare n int;
begin
  perform set_config('test.uid', who, true);
  begin
    set local role authenticated;
    execute stmt;
    get diagnostics n = row_count;
    reset role;
    raise exception using errcode = 'T0001', message = n::text;  -- undo the write
  exception
    when sqlstate 'T0001' then n := sqlerrm::int;
    when insufficient_privilege then n := -1;
  end;
  reset role;
  if n <> want then raise exception '% (user %): expected %, got %', label, who, want, n; end if;
end $$;

-- ── reading ────────────────────────────────────────────────────────────────
begin;
select t_reads(pg_temp.u('1')::text, 'Crew handbook, Crew mess rules, Handbook draft, Laundry SOP, Shared draft, Tender SOP, Turndown draft');
select t_reads(pg_temp.u('2')::text, 'Crew handbook, Crew mess rules, Laundry SOP, Shared draft, Turndown draft');
select t_reads(pg_temp.u('3')::text, 'Crew handbook, Crew mess rules, Laundry SOP, Shared draft, Turndown draft');
select t_reads(pg_temp.u('4')::text, 'Crew handbook, Crew mess rules, Laundry SOP');
select t_reads(pg_temp.u('5')::text, 'Crew handbook, Crew mess rules, Tender SOP');
select t_reads(pg_temp.u('6')::text, 'Crew handbook, Crew mess rules, Tender SOP');
select t_reads(pg_temp.u('7')::text, '');
select t_reads(pg_temp.u('8')::text, 'Other vessel');
select t_reads(pg_temp.u('9')::text, 'Crew handbook, Crew mess rules, Laundry SOP, Shared draft, Turndown draft');
select t_reads(pg_temp.u('10')::text, 'Crew handbook, Crew mess rules, Laundry SOP');
select t_reads('', '');
commit;

-- ── writing ────────────────────────────────────────────────────────────────
\set ins_d1 'insert into public.department_guides (tenant_id, department_id, title) values (''000000a1-0000-4000-8000-000000000000'', ''000000d1-0000-4000-8000-000000000000'', ''New'')'
\set ins_all 'insert into public.department_guides (tenant_id, title) values (''000000a1-0000-4000-8000-000000000000'', ''New'')'
\set upd_e1 'update public.department_guides set title = ''x'' where id = ''000000e1-0000-4000-8000-000000000000'''
\set del_e1 'delete from public.department_guides where id = ''000000e1-0000-4000-8000-000000000000'''
\set move_e1 'update public.department_guides set department_id = ''000000d2-0000-4000-8000-000000000000'' where id = ''000000e1-0000-4000-8000-000000000000'''
\set open_e1 'update public.department_guides set department_id = null where id = ''000000e1-0000-4000-8000-000000000000'''
\set file_e1 'insert into storage.objects (bucket_id, name) values (''department-guides'', ''000000a1-0000-4000-8000-000000000000/000000e1-0000-4000-8000-000000000000/new.jpg'')'
\set file_xx 'insert into storage.objects (bucket_id, name) values (''department-guides'', ''000000a1-0000-4000-8000-000000000000/no-such-guide/new.jpg'')'
\set rmfile  'delete from storage.objects where name like ''%000000e1%'''

begin;
select t_writes(pg_temp.u(who)::text, label, stmt, want) from (values
  ('1', 'captain adds',               :'ins_d1',   1),
  ('1', 'captain adds vessel-wide',   :'ins_all',  1),
  ('1', 'captain moves department',   :'move_e1',  1),
  ('2', 'chief stew adds',            :'ins_d1',   1),
  ('2', 'chief stew edits',           :'upd_e1',   1),
  ('2', 'chief stew deletes',         :'del_e1',   1),
  ('2', 'chief stew adds vessel-wide',:'ins_all', -1),
  ('2', 'chief stew gives to deck',   :'move_e1', -1),
  ('2', 'chief stew makes vessel-wide',:'open_e1',-1),
  ('2', 'chief stew uploads',         :'file_e1',  1),
  ('2', 'upload without a guide',     :'file_xx', -1),
  ('2', 'chief stew removes file',    :'rmfile',   1),
  ('3', 'HOD edits',                  :'upd_e1',   1),
  ('9', 'raised to HOD edits',        :'upd_e1',   1),
  ('10','lowered chief edits',        :'upd_e1',   0),
  ('4', 'stew adds',                  :'ins_d1',  -1),
  ('4', 'stew edits',                 :'upd_e1',   0),
  ('4', 'stew deletes',               :'del_e1',   0),
  ('4', 'stew uploads',               :'file_e1', -1),
  ('4', 'stew removes file',          :'rmfile',   0),
  ('6', 'chief of deck adds interior',:'ins_d1',  -1),
  ('6', 'chief of deck edits interior',:'upd_e1',  0),
  ('7', 'leaver adds',                :'ins_d1',  -1),
  ('7', 'leaver edits',               :'upd_e1',   0),
  ('8', 'other vessel adds',          :'ins_d1',  -1),
  ('8', 'other vessel edits',         :'upd_e1',   0),
  ('8', 'other vessel uploads',       :'file_e1', -1)
) as t(who, label, stmt, want);
commit;

-- ── the author stamp cannot be faked ───────────────────────────────────────
begin;
select set_config('test.uid', pg_temp.u('2')::text, true);
set local role authenticated;
insert into public.department_guides (id, tenant_id, department_id, title, created_by, updated_by)
values ('000000f1-0000-4000-8000-000000000000', '000000a1-0000-4000-8000-000000000000',
        '000000d1-0000-4000-8000-000000000000', 'Stamped',
        '00000001-0000-4000-8000-000000000000', '00000001-0000-4000-8000-000000000000');
reset role;
do $$ begin
  if not exists (select 1 from public.department_guides
     where title = 'Stamped' and created_by = '00000002-0000-4000-8000-000000000000'
       and updated_by = created_by) then
    raise exception 'author stamp was taken from the client';
  end if;
end $$;
rollback;

do $$ begin
  if (select public from storage.buckets where id = 'department-guides') then
    raise exception 'the guides bucket must be private';
  end if;
end $$;

\echo 'department_guides access: all checks passed'
