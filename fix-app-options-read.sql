-- ============================================================
-- Cigar Log — FIX: Add-cigar dropdowns reverted to the built-in defaults
--
-- Symptom: options added in Admin (e.g. "Varies" for Shape/Band/Length)
-- show on the Admin screen but NOT in the Add-cigar dropdowns.
--
-- Cause: the Admin screen reads the lists through the admin Edge Function
-- (service role, always allowed), but the app's own dropdowns read the
-- app_options table directly as the signed-in user. That read was being
-- denied, so the app fell back to its hardcoded default lists.
--
-- Fix: give app_options a reliable public read. It only holds shared
-- dropdown lists (nothing sensitive); adds/removes still go only through
-- the admin Edge Function (service role), so regular users still can't
-- change the lists.
--
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.
-- ============================================================

alter table public.app_options enable row level security;

drop policy if exists "app_options_read" on public.app_options;
create policy "app_options_read" on public.app_options
  for select using (true);

grant select on table public.app_options to anon, authenticated;
grant select, insert, update, delete on table public.app_options to service_role;
