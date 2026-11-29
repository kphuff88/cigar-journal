-- ============================================================
-- Cigar Log — SHOP PHOTOS (one-time setup)
-- Lets people add a photo to a cigar shop in the shared directory.
-- Paste this whole file into Supabase -> SQL Editor -> New query -> Run.
-- Safe to run more than once.
-- ============================================================

-- 1. Column on the shops table that remembers each shop's photo
alter table public.shops add column if not exists photo_path text default '';

-- 2. A PUBLIC storage bucket for shop photos.
--    (Public because the shop directory is shared — everyone needs to see the photos.)
insert into storage.buckets (id, name, public)
values ('shop-photos', 'shop-photos', true)
on conflict (id) do update set public = true;

-- 3. Who can do what with shop photos:
--    - Anyone can VIEW them (the bucket is public, so no read policy is needed).
--    - A signed-in user can UPLOAD into their own folder (named after their user id).
--    - Only the person who uploaded a photo can change or delete it.
drop policy if exists "shopphotos_insert_auth" on storage.objects;
drop policy if exists "shopphotos_update_own" on storage.objects;
drop policy if exists "shopphotos_delete_own" on storage.objects;

create policy "shopphotos_insert_auth" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'shop-photos' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "shopphotos_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'shop-photos' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "shopphotos_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'shop-photos' and (storage.foldername(name))[1] = auth.uid()::text);

-- Done. You should see "Success. No rows returned".
