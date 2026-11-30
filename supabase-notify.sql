-- ============================================================
-- Huffman's Cigar Log — notification on/off switches (Admin > Notifications)
--
-- These toggles gate the Web Push alerts for new signups, shops and
-- contact messages (the push itself lives in supabase-webpush.sql).
-- Paste into Supabase -> SQL Editor -> Run. Safe to run again.
--
-- BEFORE YOU RUN IT, replace REPLACE-WITH-YOUR-ADMIN-EMAIL (2 places)
-- with the email you log in with as admin. Keep real values OUT of GitHub.
-- (Note: once supabase-admins.sql is run, this policy is upgraded to the
--  multi-admin is_admin() check.)
-- ============================================================

-- On/off switches, controlled from the Admin > Notifications screen
create table if not exists public.app_flags (
  key     text primary key,
  enabled boolean not null default true
);
insert into public.app_flags (key, enabled) values
  ('notify_signups', true), ('notify_shops', true), ('notify_feedback', true)
on conflict (key) do nothing;

alter table public.app_flags enable row level security;
grant select, insert, update on table public.app_flags to authenticated;

-- Only the admin can read / flip the switches from the app.
drop policy if exists "flags_admin_all" on public.app_flags;
create policy "flags_admin_all" on public.app_flags
  for all to authenticated
  using      ((auth.jwt() ->> 'email') = 'REPLACE-WITH-YOUR-ADMIN-EMAIL')
  with check ((auth.jwt() ->> 'email') = 'REPLACE-WITH-YOUR-ADMIN-EMAIL');

-- Helper the push triggers use to check whether a switch is on
-- (defaults on if the row is missing).
create or replace function public.flag_on(k text) returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from public.app_flags where key = k), true);
$$;

-- Done. You should see "Success. No rows returned".
