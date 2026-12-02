-- ============================================================
-- Cigar Log — security "lock down" tables
--
-- Run this ONCE in the Supabase SQL Editor (Dashboard → SQL Editor).
-- Both tables are service-role only (RLS on, no policies), so only the
-- Edge Functions can read/write them — never the app or a logged-in user.
-- ============================================================

-- 1) Per-user daily cap for the AI band-scan, so nobody can run up the
--    Gemini bill by scripting thousands of scans.
create table if not exists public.scan_usage (
  user_id uuid not null,
  day     date not null,
  count   int  not null default 0,
  primary key (user_id, day)
);
alter table public.scan_usage enable row level security;

-- 2) Durable record of each subscriber's auto-renewal consent (California's
--    Automatic Renewal Law now says keep ~3 years). Written by create-checkout
--    the moment a user proceeds to pay (which requires ticking the consent box).
create table if not exists public.consent_log (
  id              bigint generated always as identity primary key,
  user_id         uuid not null,
  email           text,
  consent_version text not null,
  consent_text    text,
  created_at      timestamptz not null default now()
);
create index if not exists consent_log_user_idx on public.consent_log (user_id);
alter table public.consent_log enable row level security;
