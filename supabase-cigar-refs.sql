-- ============================================================
-- Shared cigar reference database (option 1: autocomplete auto-fill)
--
-- Holds OBJECTIVE specs only (brand, name, blend make-up, strength),
-- contributed by every user as they log cigars. Never anyone's personal
-- notes, ratings, price or favorites. Any signed-in user can read it and
-- add to it; when someone logs a cigar the app upserts its specs here,
-- so the next person who types the same brand + name gets the blanks
-- pre-filled. The band scan writes here too.
--
-- Run this once in Supabase -> SQL Editor.
-- ============================================================

create table if not exists public.cigar_refs (
  key        text primary key,          -- lower(brand) || '|' || lower(name)
  brand      text not null,
  name       text not null,
  shape      text default '',
  size       text default '',           -- ring gauge
  length     text default '',           -- inches
  origin     text default '',
  wrapper    text default '',
  binder     text default '',
  filler     text default '',
  strength   int,                        -- 1..7 profile (null = unknown)
  uses       int  default 1,
  updated_at timestamptz default now()
);

-- Table-level privileges. A table made with raw SQL does NOT get these
-- automatically (unlike one made in the Table Editor), so grant them
-- explicitly or the policies below can never take effect.
grant select, insert, update on public.cigar_refs to authenticated;

alter table public.cigar_refs enable row level security;

-- Anyone signed in may read the shared specs.
drop policy if exists "cigar_refs read" on public.cigar_refs;
create policy "cigar_refs read" on public.cigar_refs
  for select to authenticated using (true);

-- Anyone signed in may contribute / update specs.
drop policy if exists "cigar_refs insert" on public.cigar_refs;
create policy "cigar_refs insert" on public.cigar_refs
  for insert to authenticated with check (true);

drop policy if exists "cigar_refs update" on public.cigar_refs;
create policy "cigar_refs update" on public.cigar_refs
  for update to authenticated using (true) with check (true);

-- One-time backfill: seed the reference table from cigars already logged.
-- Takes the most recently updated entry for each distinct brand + name.
insert into public.cigar_refs
  (key, brand, name, shape, size, length, origin, wrapper, binder, filler, strength, uses, updated_at)
select distinct on (lower(trim(brand)) || '|' || lower(trim(name)))
  lower(trim(brand)) || '|' || lower(trim(name)),
  trim(brand), trim(name),
  coalesce(shape,''), coalesce(size,''), coalesce(length,''),
  coalesce(origin,''), coalesce(wrapper,''), coalesce(binder,''), coalesce(filler,''),
  profile, 1, now()
from public.cigars
where coalesce(trim(brand),'') <> '' and coalesce(trim(name),'') <> ''
order by lower(trim(brand)) || '|' || lower(trim(name)), updated_at desc
on conflict (key) do nothing;
