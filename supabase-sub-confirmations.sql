-- ============================================================
-- Cigar Log — subscription confirmation dedupe table
--
-- Used by the "stripe-webhook" Edge Function so a subscriber is emailed
-- the "you're all set" confirmation only once, even if Stripe redelivers
-- the same checkout.session.completed event.
--
-- Run this ONCE in the Supabase SQL Editor (Dashboard → SQL Editor).
-- ============================================================

create table if not exists public.sub_confirmations (
  event_id   text primary key,          -- Stripe event id (evt_...)
  email      text,
  created_at timestamptz not null default now()
);

-- Lock the table down: only the service role (used by the Edge Function)
-- may read or write it. RLS on + no policies = no access for anon/auth users.
alter table public.sub_confirmations enable row level security;
