-- Removes the browser-readable coordinate columns from public.listings, now
-- that the exact point lives in public.listing_locations (migration 000108)
-- and no code writes or reads these four columns any more.
--
-- Run this one AFTER the server deploy that ships migration 000108, not with
-- it: the running server reads listings.latitude until that deploy lands.
-- Dropping them is the point of the change — while they exist, any future code
-- path (or a hand-written query) can put a real address back somewhere anon
-- can read it.
--
-- Two database objects referenced them. varoom_snapshot_booking_location()
-- was rewritten by migration 000108 to read listing_locations. The other is
-- listings_guard_rights_verified (migration 000104), which clears the roof
-- mark when a listing's address changes; it is recreated below watching
-- location_text alone, because the pin now lives in listing_locations and
-- varoom_listing_location_sync() clears the mark when the pin moves.
--
-- Check first (must work, all three must be 0):
--   select count(latitude) as pinned, count(place_id) as places, count(formatted_address) as addresses from public.listings;

create or replace function public.listings_guard_rights_verified() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(auth.role(), '') in ('anon', 'authenticated') then new.rights_verified := false; end if;
    return new;
  end if;
  if new.location_text is distinct from old.location_text then
    new.rights_verified := false;
  elsif coalesce(auth.role(), '') in ('anon', 'authenticated') then
    new.rights_verified := old.rights_verified;
  end if;
  return new;
end;
$$;
drop trigger if exists listings_guard_rights_verified on public.listings;
create trigger listings_guard_rights_verified before insert or update of rights_verified, location_text on public.listings
  for each row execute function public.listings_guard_rights_verified();

drop index if exists public.listings_lat_lng_idx;

alter table public.listings
  drop column if exists latitude,
  drop column if exists longitude,
  drop column if exists place_id,
  drop column if exists formatted_address;

-- Undo (restore listings_guard_rights_verified() and its trigger from
-- server/migrations/20261130_000104_listing_rights_checks.sql, then):
-- alter table public.listings
--   add column if not exists latitude double precision,
--   add column if not exists longitude double precision,
--   add column if not exists place_id text,
--   add column if not exists formatted_address text;
-- create index if not exists listings_lat_lng_idx on public.listings (latitude, longitude) where latitude is not null and longitude is not null;
-- (the values are gone; they were all null when this ran)
