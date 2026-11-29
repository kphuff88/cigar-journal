-- Backfill the Filler dropdown list into the admin-managed options.
--
-- The original seed only ran when app_options was completely empty, so when
-- the Filler category was added later it never got inserted. This adds the
-- 13 default fillers, but only if no filler rows exist yet (safe to re-run).
--
-- Run once in Supabase -> SQL Editor.

insert into public.app_options (category, value, sort_order)
select v.category, v.value, v.sort_order from (values
  ('filler','Ligero',1),('filler','Viso',2),('filler','Seco',3),('filler','Volado',4),
  ('filler','Medio Tiempo',5),('filler','Nicaragua',6),('filler','Dominican',7),('filler','Honduras',8),
  ('filler','Mexican',9),('filler','Cuban',10),('filler','Colombian',11),('filler','Brazilian',12),
  ('filler','Pennsylvania',13)
) as v(category,value,sort_order)
where not exists (select 1 from public.app_options where category = 'filler');
