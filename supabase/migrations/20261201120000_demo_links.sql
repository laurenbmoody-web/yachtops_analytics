-- Passwordless demo links.
--
-- A demo link is /demo/<token>. The netlify `demo-login` function hashes the
-- token, looks it up here (service role only — RLS on, no policies, so no
-- browser can read or list this table), and mints a one-time sign-in for the
-- row's demo account. Only the SHA-256 of the token is stored, so the table
-- never holds a usable link.
--
-- Revoke a link:  update public.demo_links set active = false where label = '...';
-- Rotate:         insert a new row with a new token hash, deactivate the old one.
--
-- Demo accounts must belong only to demo vessels (e.g. "Horizon (Demo)").
-- Never point a row at a real crew member's email.
create table if not exists public.demo_links (
  id            uuid primary key default gen_random_uuid(),
  label         text not null,
  token_sha256  text not null unique,
  email         text not null,
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  use_count     integer not null default 0
);

alter table public.demo_links enable row level security;
revoke all on public.demo_links from anon, authenticated;
