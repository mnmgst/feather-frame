-- Rename your birder name: updates the profile and the denormalized player name on your snaps, atomically
create function public.change_username(new_username text)
returns text
language plpgsql
security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  name text := btrim(new_username);
begin
  if uid is null then
    raise exception 'You need to be logged in to change your birder name.' using errcode = '28000';
  end if;
  if name is null or name !~ '^[A-Za-z0-9_.-]{2,24}$' then
    raise exception 'Birder names are 2–24 characters: letters, numbers, _ . or -' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where lower(username) = lower(name) and id <> uid) then
    raise exception '"%" is already taken. Try another birder name.', name using errcode = '23505';
  end if;

  update public.profiles set username = name where id = uid;
  if not found then
    raise exception 'No profile found for this account.' using errcode = 'P0002';
  end if;
  update public.snaps set player = name where user_id = uid;
  update auth.users
     set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('username', name)
   where id = uid;
  return name;
exception
  when unique_violation then
    raise exception '"%" is already taken. Try another birder name.', name using errcode = '23505';
end;
$$;

revoke execute on function public.change_username(text) from public, anon;
grant execute on function public.change_username(text) to authenticated;
