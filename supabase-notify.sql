-- ============================================================
-- Huffman's Cigar Log — phone alerts for new signups & new cigar shops
-- Paste into Supabase -> SQL Editor -> New query -> Run. Safe to run again.
--
-- BEFORE YOU RUN IT: replace  REPLACE-WITH-YOUR-NTFY-CODE  (in BOTH places)
-- with the SAME secret ntfy code you used for the Contact form, so these
-- alerts arrive in your existing ntfy app. Keep it secret; don't commit the
-- real code — leave the placeholder in this file.
-- ============================================================

create extension if not exists pg_net;

-- 1) Alert when a NEW USER signs up (fires on the auth users table)
create or replace function public.notify_new_user()
  returns trigger language plpgsql security definer set search_path = public, net
as $$
begin
  perform net.http_post(
    url := 'https://ntfy.sh',
    body := jsonb_build_object(
      'topic',    'REPLACE-WITH-YOUR-NTFY-CODE',
      'title',    'New Huffman''s Cigar Log signup',
      'message',  coalesce(new.email, '(no email)'),
      'priority', 4,
      'tags',     jsonb_build_array('tada')
    ),
    headers := '{"Content-Type":"application/json"}'::jsonb
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_notify on auth.users;
create trigger on_auth_user_created_notify
  after insert on auth.users
  for each row execute function public.notify_new_user();

-- 2) Alert when a NEW CIGAR SHOP is added to the shared directory
create or replace function public.notify_new_shop()
  returns trigger language plpgsql security definer set search_path = public, net
as $$
begin
  perform net.http_post(
    url := 'https://ntfy.sh',
    body := jsonb_build_object(
      'topic',    'REPLACE-WITH-YOUR-NTFY-CODE',
      'title',    'New cigar shop added',
      'message',  coalesce(new.name, '(no name)')
                  || case when coalesce(new.city,'')    <> '' then ' — ' || new.city else '' end
                  || case when coalesce(new.address,'') <> '' then E'\n' || new.address else '' end,
      'priority', 4,
      'tags',     jsonb_build_array('round_pushpin')
    ),
    headers := '{"Content-Type":"application/json"}'::jsonb
  );
  return new;
end;
$$;

drop trigger if exists shops_notify on public.shops;
create trigger shops_notify
  after insert on public.shops
  for each row execute function public.notify_new_shop();

-- Done. You should see "Success. No rows returned".
