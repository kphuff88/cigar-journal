-- ============================================================
-- Huffman's Cigar Log — phone alerts (ntfy) with on/off toggles in Admin
-- Paste into Supabase -> SQL Editor -> New query -> Run. Safe to run again.
--
-- BEFORE YOU RUN IT, replace:
--   REPLACE-WITH-YOUR-NTFY-CODE    (3 places) with your secret ntfy code
--   REPLACE-WITH-YOUR-ADMIN-EMAIL  (2 places) with the email you log in /
--                                  set as ADMIN_EMAIL (lets only you flip the
--                                  toggles in the Admin screen)
-- Keep the real values OUT of GitHub — leave the placeholders in this file.
-- ============================================================

create extension if not exists pg_net;

-- 1) On/off switches, controlled from the Admin > Notifications screen
create table if not exists public.app_flags (
  key     text primary key,
  enabled boolean not null default true
);
insert into public.app_flags (key, enabled) values
  ('notify_signups', true), ('notify_shops', true), ('notify_feedback', true)
on conflict (key) do nothing;

alter table public.app_flags enable row level security;
grant select, insert, update on table public.app_flags to authenticated;

-- Only the admin can read/flip the switches from the app
drop policy if exists "flags_admin_all" on public.app_flags;
create policy "flags_admin_all" on public.app_flags
  for all to authenticated
  using      ((auth.jwt() ->> 'email') = 'REPLACE-WITH-YOUR-ADMIN-EMAIL')
  with check ((auth.jwt() ->> 'email') = 'REPLACE-WITH-YOUR-ADMIN-EMAIL');

-- Helper the alerts use to check if a switch is on (defaults on if missing)
create or replace function public.flag_on(k text) returns boolean
  language sql stable security definer set search_path = public as $$
  select coalesce((select enabled from public.app_flags where key = k), true);
$$;

-- 2) Alert on a NEW SIGNUP (respects the notify_signups switch)
create or replace function public.notify_new_user()
  returns trigger language plpgsql security definer set search_path = public, net
as $$
begin
  if public.flag_on('notify_signups') then
    perform net.http_post(
      url := 'https://ntfy.sh',
      body := jsonb_build_object(
        'topic','REPLACE-WITH-YOUR-NTFY-CODE',
        'title','New Huffman''s Cigar Log signup',
        'message', coalesce(new.email,'(no email)'),
        'priority',5,'tags',jsonb_build_array('tada')),
      headers := '{"Content-Type":"application/json"}'::jsonb
    );
  end if;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created_notify on auth.users;
create trigger on_auth_user_created_notify
  after insert on auth.users
  for each row execute function public.notify_new_user();

-- 3) Alert on a NEW CIGAR SHOP (respects the notify_shops switch)
create or replace function public.notify_new_shop()
  returns trigger language plpgsql security definer set search_path = public, net
as $$
begin
  if public.flag_on('notify_shops') then
    perform net.http_post(
      url := 'https://ntfy.sh',
      body := jsonb_build_object(
        'topic','REPLACE-WITH-YOUR-NTFY-CODE',
        'title','New cigar shop added',
        'message', coalesce(new.name,'(no name)')
          || case when coalesce(new.city,'')    <> '' then ' — ' || new.city else '' end
          || case when coalesce(new.address,'') <> '' then E'\n' || new.address else '' end,
        'priority',5,'tags',jsonb_build_array('round_pushpin')),
      headers := '{"Content-Type":"application/json"}'::jsonb
    );
  end if;
  return new;
end;
$$;
drop trigger if exists shops_notify on public.shops;
create trigger shops_notify
  after insert on public.shops
  for each row execute function public.notify_new_shop();

-- 4) Alert on a CONTACT message (respects the notify_feedback switch)
create or replace function public.notify_feedback()
  returns trigger language plpgsql security definer set search_path = public, net
as $$
begin
  if public.flag_on('notify_feedback') then
    perform net.http_post(
      url := 'https://ntfy.sh',
      body := jsonb_build_object(
        'topic','REPLACE-WITH-YOUR-NTFY-CODE',
        'title','New Huffman''s Cigar Log message',
        'message', coalesce(new.message,'')
          || case when coalesce(new.reply_email,'') <> '' then E'\n\nReply to: ' || new.reply_email else '' end,
        'priority',5,'tags',jsonb_build_array('envelope')),
      headers := '{"Content-Type":"application/json"}'::jsonb
    );
  end if;
  return new;
end;
$$;
drop trigger if exists feedback_notify on public.feedback;
create trigger feedback_notify
  after insert on public.feedback
  for each row execute function public.notify_feedback();

-- Done. You should see "Success. No rows returned".
