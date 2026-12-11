-- Feather Frame: snaps, leaderboards, photo storage

create table public.snaps (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  player text not null check (char_length(player) between 1 and 24),
  image_path text not null,
  region text not null default 'Central Texas',

  -- what the grader saw
  is_bird boolean not null default false,
  species_common text,
  species_scientific text,
  id_confidence text,
  bird_count int not null default 0,
  behavior text,
  cameo_animals text[] not null default '{}',
  cameo_interaction boolean not null default false,
  rarity text,
  flags text[] not null default '{}',
  critique text,

  -- score breakdown
  framing int not null default 0,
  clarity int not null default 0,
  pose int not null default 0,
  flock int not null default 0,
  cameo int not null default 0,
  style int not null default 0,
  base_score int not null default 0,
  rarity_multiplier numeric not null default 1,
  penalty_multiplier numeric not null default 1,
  total int not null default 0,
  golden boolean generated always as (total >= 150) stored
);

create index snaps_species_total_idx on public.snaps (species_common, total desc);
create index snaps_player_idx on public.snaps (player);
create index snaps_created_idx on public.snaps (created_at desc);

alter table public.snaps enable row level security;

-- Anyone can read the leaderboard. Writes only happen in the grade Edge Function (service role).
create policy "snaps are public" on public.snaps for select using (true);

-- Player score = sum of each player's best snap per species (collecting beats spamming one pigeon)
create view public.player_scores with (security_invoker = on) as
select player,
       sum(best)::int as score,
       count(*)::int as species_count,
       max(best)::int as top_snap
from (
  select player, species_common, max(total) as best
  from public.snaps
  where is_bird and species_common is not null
  group by player, species_common
) t
group by player;

-- One row per species seen by anyone
create view public.species_summary with (security_invoker = on) as
select species_common,
       max(species_scientific) as species_scientific,
       (array_agg(rarity order by created_at desc))[1] as rarity,
       count(*)::int as snap_count,
       max(total)::int as top_score,
       (array_agg(player order by total desc))[1] as top_player,
       (array_agg(image_path order by total desc))[1] as top_image
from public.snaps
where is_bird and species_common is not null
group by species_common;

-- Public bucket for photos (served via public URLs; uploads via service role only)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('snaps', 'snaps', true, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
