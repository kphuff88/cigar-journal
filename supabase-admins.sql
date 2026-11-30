-- ============================================================
-- Multi-admin support: an admins table + a "Make admin" toggle.
--
-- The OWNER (your login email) is always an admin and can never be
-- removed. Other admins are granted / revoked from Admin -> Users.
-- All admin-only database rules go through one helper, is_admin().
--
-- BEFORE YOU RUN IT: replace REPLACE-WITH-YOUR-ADMIN-EMAIL (2 places)
-- with your owner login email. Run in Supabase -> SQL Editor. Safe to
-- re-run. (Also redeploy the "admin" Edge Function afterward.)
-- ============================================================

-- 1) The list of admins.
create table if not exists public.admins (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  email    text,
  added_at timestamptz default now()
);
alter table public.admins enable row level security;
grant select, insert, update, delete on table public.admins to service_role;
-- The app never writes this table directly — only the admin Edge Function
-- (service role) does. is_admin() reads it as a SECURITY DEFINER, so no
-- broad read grant is needed.

-- Seed the owner as the first admin.
insert into public.admins (user_id, email)
select id, email from auth.users
where lower(email) = lower('REPLACE-WITH-YOUR-ADMIN-EMAIL')
on conflict (user_id) do nothing;

-- 2) The single helper every admin rule uses. The owner email is a
--    permanent failsafe so you can never be locked out.
create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid())
      or lower(coalesce(auth.jwt() ->> 'email','')) = lower('REPLACE-WITH-YOUR-ADMIN-EMAIL');
$$;
grant execute on function public.is_admin() to authenticated;

-- 3) Repoint the existing admin-only rules at is_admin() (now multi-admin).
drop policy if exists "flags_admin_all" on public.app_flags;
create policy "flags_admin_all" on public.app_flags
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "feedback_admin_read" on public.feedback;
create policy "feedback_admin_read" on public.feedback
  for select to authenticated using (public.is_admin());
drop policy if exists "feedback_admin_update" on public.feedback;
create policy "feedback_admin_update" on public.feedback
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "feedback_admin_delete" on public.feedback;
create policy "feedback_admin_delete" on public.feedback
  for delete to authenticated using (public.is_admin());

drop policy if exists "signup_log_admin_read" on public.signup_log;
create policy "signup_log_admin_read" on public.signup_log
  for select to authenticated using (public.is_admin());
