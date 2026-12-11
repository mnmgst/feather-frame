-- Real photo location and taken date. Coordinates are rounded to 2 decimals (~1 km) by the grade function;
-- precise coordinates are never stored.
create extension if not exists postgis with schema extensions;

alter table public.snaps
  add column taken_at timestamptz,
  add column lat double precision check (lat between -90 and 90),
  add column lng double precision check (lng between -180 and 180),
  add column location_source text check (location_source in ('photo_gps', 'device')),
  add column geog extensions.geography(Point, 4326) generated always as (
    case when lat is not null and lng is not null
      then extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography
    end
  ) stored;

create index snaps_geog_idx on public.snaps using gist (geog);

-- "N snaps near here": snaps within km of a point (optionally of one species)
create or replace function public.snaps_near(p_lat double precision, p_lng double precision, p_km double precision default 25, p_species text default null)
returns setof public.snaps
language sql stable security invoker set search_path = public, extensions
as $$
  select s.* from public.snaps s
  where s.geog is not null
    and extensions.st_dwithin(s.geog, extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography, least(p_km, 500) * 1000)
    and (p_species is null or s.species_common = p_species)
  order by s.created_at desc
  limit 200;
$$;
grant execute on function public.snaps_near(double precision, double precision, double precision, text) to anon, authenticated;
