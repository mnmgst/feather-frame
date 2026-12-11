-- Bird "types": one group (raptor, songbird, ...) and 1-3 habitats per species
alter table public.species_info add column bird_group text;
alter table public.species_info add column habitats text[] not null default '{}';
