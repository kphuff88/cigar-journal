-- ============================================================
-- Web Push: store admin push subscriptions + fire a push on new
-- signup / shop / contact message. Real-time banner + sound + badge,
-- no third-party service.
--
-- BEFORE YOU RUN IT: replace REPLACE-WITH-YOUR-PUSH-SECRET (3 places)
-- with a long random string. Use the SAME string for the push-send
-- function's PUSH_SECRET secret. Run in Supabase -> SQL Editor.
-- (Also deploy the push-send Edge Function + its VAPID/PUSH secrets.)
-- ============================================================

create extension if not exists pg_net;

-- 1) Where each admin device's push subscription lives.
create table if not exists public.push_subscriptions (
  endpoint   text primary key,
  p256dh     text not null,
  auth       text not null,
  user_id    uuid references auth.users(id) on delete cascade,
  updated_at timestamptz default now()
);
alter table public.push_subscriptions enable row level security;
grant select, insert, update, delete on table public.push_subscriptions to authenticated, service_role;

-- An admin may save / update / remove their own device's subscription.
drop policy if exists "push_sub_admin" on public.push_subscriptions;
create policy "push_sub_admin" on public.push_subscriptions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- 2) Triggers that call the push-send Edge Function (respecting the
--    existing Admin -> Notifications toggles).
create or replace function public.push_new_user()
  returns trigger language plpgsql security definer set search_path = public, net as $$
begin
  if public.flag_on('notify_signups') then
    perform net.http_post(
      url     := 'https://roemelqxveexgnylmfcm.supabase.co/functions/v1/push-send',
      headers := jsonb_build_object('Content-Type','application/json','x-push-secret','REPLACE-WITH-YOUR-PUSH-SECRET'),
      body    := jsonb_build_object('title','New Cigar Log signup','body', coalesce(new.email,'(no email)'), 'url','./')
    );
  end if;
  return new;
end; $$;
drop trigger if exists on_signup_push on auth.users;
create trigger on_signup_push after insert on auth.users
  for each row execute function public.push_new_user();

create or replace function public.push_new_shop()
  returns trigger language plpgsql security definer set search_path = public, net as $$
begin
  if public.flag_on('notify_shops') then
    perform net.http_post(
      url     := 'https://roemelqxveexgnylmfcm.supabase.co/functions/v1/push-send',
      headers := jsonb_build_object('Content-Type','application/json','x-push-secret','REPLACE-WITH-YOUR-PUSH-SECRET'),
      body    := jsonb_build_object('title','New cigar shop added','body', coalesce(new.name,'(unnamed shop)'), 'url','./')
    );
  end if;
  return new;
end; $$;
drop trigger if exists on_shop_push on public.shops;
create trigger on_shop_push after insert on public.shops
  for each row execute function public.push_new_shop();

create or replace function public.push_feedback()
  returns trigger language plpgsql security definer set search_path = public, net as $$
begin
  if public.flag_on('notify_feedback') then
    perform net.http_post(
      url     := 'https://roemelqxveexgnylmfcm.supabase.co/functions/v1/push-send',
      headers := jsonb_build_object('Content-Type','application/json','x-push-secret','REPLACE-WITH-YOUR-PUSH-SECRET'),
      body    := jsonb_build_object(
                   'title','New contact message',
                   'body', left(coalesce(new.message,''),120),
                   'url','./',
                   'count',(select count(*) from public.feedback where handled = false))
    );
  end if;
  return new;
end; $$;
drop trigger if exists on_feedback_push on public.feedback;
create trigger on_feedback_push after insert on public.feedback
  for each row execute function public.push_feedback();
