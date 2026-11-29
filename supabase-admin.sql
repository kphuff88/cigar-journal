-- ============================================================
-- Cigar Log — Admin setup (dropdown lists + free-access flags)
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run more than once.
-- ============================================================

-- 1. Dropdown option lists (shared; the Admin screen edits these)
create table if not exists public.app_options (
  id         uuid primary key default gen_random_uuid(),
  category   text not null check (category in ('shape','size','length','origin','wrapper','binder','filler')),
  value      text not null,
  sort_order int2 default 0,
  created_at timestamptz default now()
);
create index if not exists app_options_cat_idx on public.app_options(category, sort_order);

-- Keep the allowed categories current even on an existing table
-- (create table if not exists won't update a pre-existing constraint).
alter table public.app_options drop constraint if exists app_options_category_check;
alter table public.app_options
  add constraint app_options_category_check
  check (category in ('shape','size','length','origin','wrapper','binder','filler'));

alter table public.app_options enable row level security;
drop policy if exists "app_options_read" on public.app_options;
create policy "app_options_read" on public.app_options
  for select using (auth.role() = 'authenticated');
grant select on table public.app_options to authenticated;
grant select, insert, update, delete on table public.app_options to service_role;
-- (Adds/removes happen only through the admin Edge Function, using the
--  service role — so regular users can read the lists but never change them.)

-- 2. Free / comped access, granted by the admin
create table if not exists public.comps (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  comped     boolean default true,
  note       text default '',
  updated_at timestamptz default now()
);
alter table public.comps enable row level security;
drop policy if exists "comps_read_own" on public.comps;
create policy "comps_read_own" on public.comps
  for select using (auth.uid() = user_id);
grant select on table public.comps to authenticated;
grant select, insert, update, delete on table public.comps to service_role;
-- (Only the admin Edge Function writes here.)

-- The admin Edge Function (service_role) also reads these existing tables:
grant select, insert, update, delete on table public.shops  to service_role;
grant select, insert, update, delete on table public.cigars to service_role;

-- 3. Seed the dropdown lists with the current defaults (only if empty)
insert into public.app_options (category, value, sort_order)
select v.category, v.value, v.sort_order from (values
  ('shape','Petit Corona',1),('shape','Corona',2),('shape','Robusto',3),('shape','Toro',4),
  ('shape','Churchill',5),('shape','Double Corona',6),('shape','Lonsdale',7),('shape','Lancero',8),
  ('shape','Panatela',9),('shape','Gordo',10),('shape','Torpedo',11),('shape','Belicoso',12),
  ('shape','Perfecto',13),('shape','Figurado',14),('shape','Rothschild',15),
  ('size','38',1),('size','40',2),('size','42',3),('size','44',4),('size','46',5),('size','48',6),
  ('size','50',7),('size','52',8),('size','54',9),('size','56',10),('size','58',11),('size','60',12),
  ('length','4',1),('length','4.5',2),('length','5',3),('length','5.5',4),('length','6',5),
  ('length','6.5',6),('length','7',7),('length','7.5',8),('length','8',9),
  ('origin','Brazil',1),('origin','Cameroon',2),('origin','Colombia',3),('origin','Costa Rica',4),
  ('origin','Cuba',5),('origin','Dominican',6),('origin','Ecuador',7),('origin','Honduras',8),
  ('origin','Indonesia',9),('origin','Mexico',10),('origin','Nicaragua',11),('origin','Panama',12),
  ('origin','Peru',13),('origin','US',14),
  ('wrapper','Connecticut Shade',1),('wrapper','Connecticut Broadleaf',2),('wrapper','Habano',3),('wrapper','Corojo',4),
  ('wrapper','Criollo',5),('wrapper','Sumatra',6),('wrapper','San Andrés',7),('wrapper','Cameroon',8),
  ('wrapper','Brazilian',9),('wrapper','Nicaraguan',10),('wrapper','Ecuadorian',11),('wrapper','Maduro',12),
  ('wrapper','Oscuro',13),('wrapper','Candela',14),('wrapper','PA Broadleaf',15),
  ('binder','Connecticut Shade',1),('binder','Connecticut Broadleaf',2),('binder','Habano',3),('binder','Corojo',4),
  ('binder','Criollo',5),('binder','Sumatra',6),('binder','San Andrés',7),('binder','Cameroon',8),
  ('binder','Brazilian',9),('binder','Indonesian',10),('binder','Nicaraguan',11),('binder','Dominican',12),
  ('binder','Honduran',13),('binder','PA Broadleaf',14),
  ('filler','Ligero',1),('filler','Viso',2),('filler','Seco',3),('filler','Volado',4),
  ('filler','Medio Tiempo',5),('filler','Nicaragua',6),('filler','Dominican',7),('filler','Honduras',8),
  ('filler','Mexican',9),('filler','Cuban',10),('filler','Colombian',11),('filler','Brazilian',12),
  ('filler','Pennsylvania',13)
) as v(category,value,sort_order)
where not exists (
  select 1 from public.app_options a
  where a.category = v.category and a.value = v.value
);

-- Done. You should see "Success. No rows returned" (or a count on first run).
