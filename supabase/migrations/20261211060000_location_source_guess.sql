-- Allow approximate locations backfilled from the grader's place guess (shown dashed on the map)
alter table public.snaps drop constraint if exists snaps_location_source_check;
alter table public.snaps add constraint snaps_location_source_check
  check (location_source in ('photo_gps', 'device', 'visual_guess'));
