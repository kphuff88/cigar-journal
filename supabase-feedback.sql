-- ============================================================
-- Huffman's Cigar Log — Contact / Feedback + phone push (ntfy)
-- Paste this whole file into Supabase -> SQL Editor -> New query -> Run.
-- Safe to run more than once.
--
-- BEFORE YOU RUN IT: replace  REPLACE-WITH-YOUR-SECRET-CODE  (further down)
-- with your own private ntfy code — any long, random, hard-to-guess string,
-- e.g.  huffman-cigars-9f3k2mx7qp . Keep it secret: anyone who knows it can
-- read your messages. Do NOT commit the real code to GitHub — leave the copy
-- in this file as the placeholder.
-- ============================================================

-- 1. Where messages are stored
create table if not exists public.feedback (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete set null,
  message     text not null,
  reply_email text default '',
  handled     boolean default false,
  created_at  timestamptz default now()
);
create index if not exists feedback_created_idx on public.feedback(created_at desc);

alter table public.feedback enable row level security;

-- Signed-in users may SEND a message (insert their own); nobody can read
-- other people's messages. You read them in the Supabase Table Editor.
drop policy if exists "feedback_insert_own" on public.feedback;
create policy "feedback_insert_own" on public.feedback
  for insert to authenticated with check (auth.uid() = user_id);

grant insert on table public.feedback to authenticated;

-- 2. Push your phone when a new message arrives (via ntfy.sh, free, no email)
create extension if not exists pg_net;

create or replace function public.notify_feedback()
  returns trigger language plpgsql security definer set search_path = public, net
as $$
begin
  perform net.http_post(
    url := 'https://ntfy.sh',
    body := jsonb_build_object(
      'topic',    'REPLACE-WITH-YOUR-SECRET-CODE',
      'title',    'New Huffman''s Cigar Log message',
      'message',  coalesce(new.message,'')
                  || case when coalesce(new.reply_email,'') <> ''
                          then E'\n\nReply to: ' || new.reply_email else '' end,
      'priority', 4,
      'tags',     jsonb_build_array('envelope')
    ),
    headers := '{"Content-Type":"application/json"}'::jsonb
  );
  return new;
end;
$$;

drop trigger if exists feedback_notify on public.feedback;
create trigger feedback_notify
  after insert on public.feedback
  for each row execute function public.notify_feedback();

-- Done. You should see "Success. No rows returned".
