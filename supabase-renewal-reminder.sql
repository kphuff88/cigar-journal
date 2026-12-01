-- ============================================================
-- Huffman's Cigar Log — renewal-reminder schedule + dedupe table
--
-- Pairs with the "renewal-reminder" Edge Function. It emails subscribers
-- about a month before their yearly renewal (California's auto-renewal law).
-- Paste into Supabase -> SQL Editor -> Run. Safe to run more than once.
--
-- BEFORE YOU RUN IT: replace REPLACE-WITH-YOUR-PUSH-SECRET (1 place) with
-- your real PUSH_SECRET value (the same secret the function checks). Keep
-- real secrets OUT of GitHub.
-- ============================================================

-- 1) Remember who's already been reminded, so nobody is emailed twice for
--    the same renewal.
create table if not exists public.renewal_reminders (
  subscription_id text   not null,
  period_end      bigint not null,
  sent_at         timestamptz default now(),
  primary key (subscription_id, period_end)
);
alter table public.renewal_reminders enable row level security;
-- No policies on purpose: only the Edge Function (service role) touches it.

-- 2) Make sure the scheduling extensions are enabled.
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 3) Run the reminder once a day at 14:00 UTC. (Re-running this file cleanly
--    replaces the schedule.)
do $$
begin
  if exists (select 1 from cron.job where jobname = 'renewal-reminder-daily') then
    perform cron.unschedule('renewal-reminder-daily');
  end if;
end $$;

select cron.schedule(
  'renewal-reminder-daily',
  '0 14 * * *',
  $$
  select net.http_post(
    url     := 'https://roemelqxveexgnylmfcm.supabase.co/functions/v1/renewal-reminder',
    headers := jsonb_build_object(
                 'Content-Type',  'application/json',
                 'x-push-secret', 'REPLACE-WITH-YOUR-PUSH-SECRET'
               ),
    body    := '{}'::jsonb
  );
  $$
);

-- Done — you should see "renewal-reminder-daily" in your scheduled jobs.
--
-- To test it right now (sends real reminders to anyone renewing within ~31
-- days), run just this, with your real secret swapped in:
--
--   select net.http_post(
--     url     := 'https://roemelqxveexgnylmfcm.supabase.co/functions/v1/renewal-reminder',
--     headers := jsonb_build_object('Content-Type','application/json','x-push-secret','YOUR-REAL-PUSH-SECRET'),
--     body    := '{}'::jsonb
--   );
