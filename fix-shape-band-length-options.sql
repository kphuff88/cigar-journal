-- Make Shape, Band (ring gauge) and Length admin-editable dropdown lists.
--
-- These three were hardcoded in the app and never stored in app_options,
-- so they didn't appear on the admin Dropdown lists page. This adds the
-- categories to the constraint and seeds their default values.
--
-- Run once in Supabase -> SQL Editor. Safe to re-run.
-- NOTE: also redeploy the "admin" Edge Function (it now accepts these
--       categories) or adds/removes for them will be rejected.

-- 1) Allow the new categories.
alter table public.app_options drop constraint if exists app_options_category_check;
alter table public.app_options
  add constraint app_options_category_check
  check (category in ('shape','size','length','origin','wrapper','binder','filler'));

-- 2) Seed the defaults (each value only if it isn't already there).
insert into public.app_options (category, value, sort_order)
select v.category, v.value, v.sort_order from (values
  ('shape','Petit Corona',1),('shape','Corona',2),('shape','Robusto',3),('shape','Toro',4),
  ('shape','Churchill',5),('shape','Double Corona',6),('shape','Lonsdale',7),('shape','Lancero',8),
  ('shape','Panatela',9),('shape','Gordo',10),('shape','Torpedo',11),('shape','Belicoso',12),
  ('shape','Perfecto',13),('shape','Figurado',14),('shape','Rothschild',15),
  ('size','38',1),('size','40',2),('size','42',3),('size','44',4),('size','46',5),('size','48',6),
  ('size','50',7),('size','52',8),('size','54',9),('size','56',10),('size','58',11),('size','60',12),
  ('length','4',1),('length','4.5',2),('length','5',3),('length','5.5',4),('length','6',5),
  ('length','6.5',6),('length','7',7),('length','7.5',8),('length','8',9)
) as v(category,value,sort_order)
where not exists (
  select 1 from public.app_options a
  where a.category = v.category and a.value = v.value
);
