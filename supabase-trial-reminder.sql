-- ============================================================
-- Huffman's Cigar Log — trial-reminder schedule + dedupe table
--
-- Pairs with the "trial-reminder" Edge Function. It emails people ~2 days
-- before their 15-day free trial ends (nudging them to subscribe), unless
-- they've already subscribed.
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.
--
-- BEFORE YOU RUN IT: replace REPLACE-WITH-YOUR-PUSH-SECRET (1 place) with
-- your real PUSH_SECRET value (the same secret the function checks). Keep
-- real secrets OUT of GitHub.
-- ============================================================

-- 1) Remember who's already been reminded, so nobody is emailed twice.
create table if not exists public.trial_reminders (
  user_id text primary key,
  email   text,
  sent_at timestamptz default now()
);
alter table public.trial_reminders enable row level security;
-- No policies on purpose: only the Edge Function (service role) touches it.

-- 2) Make sure the scheduling extensions are enabled.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 3) Run the reminder once a day at 15:00 UTC (an hour after the renewal one,
--    so they don't collide). Re-running this file cleanly replaces the schedule.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'trial-reminder-daily') then
    perform cron.unschedule('trial-reminder-daily');
  end if;
end $$;

select cron.schedule(
  'trial-reminder-daily',
  '0 15 * * *',
  $$
  select net.http_post(
    url     := 'https://roemelqxveexgnylmfcm.supabase.co/functions/v1/trial-reminder',
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'x-push-secret', 'REPLACE-WITH-YOUR-PUSH-SECRET'
               ),
    body    := '{}'::jsonb
  );
  $$
);

-- Done — you should see "trial-reminder-daily" in your scheduled jobs.
--
-- To TEST it safely against one account (ignores the day window; set
-- "force":true to also ignore the "already sent" table), run this with your
-- real secret swapped in:
--
--   select net.http_post(
--     url     := 'https://roemelqxveexgnylmfcm.supabase.co/functions/v1/trial-reminder',
--     headers := jsonb_build_object('Content-Type','application/json','x-push-secret','YOUR-REAL-PUSH-SECRET'),
--     body    := '{"testEmail":"kphuff88+test@gmail.com","force":true}'::jsonb
--   );
