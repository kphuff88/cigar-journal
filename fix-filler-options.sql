-- Fix the Filler dropdown list in the admin-managed options.
--
-- Two problems on the live table:
--   1. Its category check constraint was created before "filler" existed,
--      so it only allowed origin/wrapper/binder (any filler insert fails
--      with "violates check constraint app_options_category_check").
--   2. The original seed only ran when the table was empty, so filler was
--      never inserted.
--
-- This migrates the constraint, then backfills the 13 default fillers.
-- Safe to re-run. Run once in Supabase -> SQL Editor.

-- 1) Allow the 'filler' category.
alter table public.app_options drop constraint if exists app_options_category_check;
alter table public.app_options
  add constraint app_options_category_check
  check (category in ('origin','wrapper','binder','filler'));

-- 2) Backfill the default fillers (only if none exist yet).
insert into public.app_options (category, value, sort_order)
select v.category, v.value, v.sort_order from (values
  ('filler','Ligero',1),('filler','Viso',2),('filler','Seco',3),('filler','Volado',4),
  ('filler','Medio Tiempo',5),('filler','Nicaragua',6),('filler','Dominican',7),('filler','Honduras',8),
  ('filler','Mexican',9),('filler','Cuban',10),('filler','Colombian',11),('filler','Brazilian',12),
  ('filler','Pennsylvania',13)
) as v(category,value,sort_order)
where not exists (select 1 from public.app_options where category = 'filler');
