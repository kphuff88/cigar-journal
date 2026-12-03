-- ============================================================
-- Huffman's Cigar Log — Contact / Feedback table
--
-- Stores the messages people send from  ⋮ menu -> Contact. You read and
-- manage them in Admin -> Messages (supabase-admin-messages.sql), and get
-- a Web Push when one arrives (supabase-webpush.sql).
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.
-- ============================================================

-- Where messages are stored.
-- NOTE: user_id must ALLOW NULL. When someone deletes their account, their
-- login is removed and this column is set to NULL ("on delete set null") so
-- the message is kept but un-linked. If it were "not null", the delete would
-- fail with: null value in column "user_id" ... violates not-null constraint.
create table if not exists public.feedback (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users(id) on delete set null,
  message     text not null,
  reply_email text default '',
  handled     boolean default false,
  created_at  timestamptz default now()
);
create index if not exists feedback_created_idx on public.feedback(created_at desc);

-- Fix for an existing table that was created with "not null" (create table
-- if not exists won't change an existing table). Safe to run every time.
alter table public.feedback alter column user_id drop not null;

alter table public.feedback enable row level security;

-- Signed-in users may SEND a message (insert their own). The admin's
-- read / mark-done / delete access is granted in supabase-admin-messages.sql.
drop policy if exists "feedback_insert_own" on public.feedback;
create policy "feedback_insert_own" on public.feedback
  for insert to authenticated with check (auth.uid() = user_id);

grant insert on table public.feedback to authenticated;

-- Done. You should see "Success. No rows returned".
