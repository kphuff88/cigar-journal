-- ============================================================
-- Admin Messages inbox + home-screen badge support
--
-- Lets the admin READ / mark-done / delete the contact messages users
-- send (they land in public.feedback), and logs signups so the app can
-- show a badge count on your Cigar Log icon.
--
-- BEFORE YOU RUN IT: replace REPLACE-WITH-YOUR-ADMIN-EMAIL (4 places)
-- with the email you log in with as admin. Keep the real value OUT of
-- GitHub. Run in Supabase -> SQL Editor. Safe to run again.
-- ============================================================

-- 1) Admin can read, mark-handled, and delete contact messages.
grant select, update, delete on table public.feedback to authenticated;

drop policy if exists "feedback_admin_read" on public.feedback;
create policy "feedback_admin_read" on public.feedback
  for select to authenticated
  using (lower(auth.jwt() ->> 'email') = lower('REPLACE-WITH-YOUR-ADMIN-EMAIL'));

drop policy if exists "feedback_admin_update" on public.feedback;
create policy "feedback_admin_update" on public.feedback
  for update to authenticated
  using      (lower(auth.jwt() ->> 'email') = lower('REPLACE-WITH-YOUR-ADMIN-EMAIL'))
  with check (lower(auth.jwt() ->> 'email') = lower('REPLACE-WITH-YOUR-ADMIN-EMAIL'));

drop policy if exists "feedback_admin_delete" on public.feedback;
create policy "feedback_admin_delete" on public.feedback
  for delete to authenticated
  using (lower(auth.jwt() ->> 'email') = lower('REPLACE-WITH-YOUR-ADMIN-EMAIL'));

-- 2) Lightweight signup log so the app can count new signups for the badge
--    (auth.users itself isn't readable from the app).
create table if not exists public.signup_log (
  id         uuid primary key default gen_random_uuid(),
  created_at timestamptz default now()
);
alter table public.signup_log enable row level security;
grant select on table public.signup_log to authenticated;

drop policy if exists "signup_log_admin_read" on public.signup_log;
create policy "signup_log_admin_read" on public.signup_log
  for select to authenticated
  using (lower(auth.jwt() ->> 'email') = lower('REPLACE-WITH-YOUR-ADMIN-EMAIL'));

create or replace function public.log_signup()
  returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.signup_log (created_at) values (now());
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_log on auth.users;
create trigger on_auth_user_created_log
  after insert on auth.users
  for each row execute function public.log_signup();
