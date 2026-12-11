-- Fielddex encyclopedia entries, written once per species by Claude and cached
create table public.species_info (
  species_common text primary key,
  species_scientific text,
  family text,
  size text,
  habitat text,
  range text,
  diet text,
  voice text,
  conservation text,
  fun_facts text[] not null default '{}',
  photo_tip text,
  created_at timestamptz not null default now()
);
alter table public.species_info enable row level security;
create policy "species info is public" on public.species_info for select using (true);

-- Add discovery order (Fielddex number) and discoverer to the species summary
create or replace view public.species_summary with (security_invoker = on) as
select species_common,
       max(species_scientific) as species_scientific,
       (array_agg(rarity order by created_at desc))[1] as rarity,
       count(*)::int as snap_count,
       max(total)::int as top_score,
       (array_agg(player order by total desc))[1] as top_player,
       (array_agg(image_path order by total desc))[1] as top_image,
       min(created_at) as first_seen,
       (array_agg(player order by created_at))[1] as first_player,
       (row_number() over (order by min(created_at)))::int as dex_no
from public.snaps
where is_bird and species_common is not null
group by species_common;
