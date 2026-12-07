-- ============================================================
-- Cigar Log — SHOP PHONE & HOURS (one-time setup)
-- Adds two optional fields — phone number and hours — to the shared
-- cigar shops directory, so shops can show when they're open and a
-- tap-to-call number.
-- Paste this whole file into Supabase -> SQL Editor -> New query -> Run.
-- Safe to run more than once.
-- ============================================================

alter table public.shops add column if not exists phone text default '';
alter table public.shops add column if not exists hours text default '';

-- Done. You should see "Success. No rows returned".
