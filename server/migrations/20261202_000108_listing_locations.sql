-- Exact property locations get their own table, readable only by the owning host.
--
-- Until now latitude, longitude, place_id and formatted_address sat on
-- public.listings. The policy listings_published_public_select lets anon read
-- every published, active, online listing row, and anon and authenticated hold
-- table-wide SELECT on those columns, so the first host to pin a real address
-- would have published it to anyone holding the public key. A column-level
-- revoke cannot fix that (Postgres ignores a column revoke while a table-level
-- grant stands), so the exact point moves out of reach instead. No listing has
-- ever been pinned, so nothing is copied and nothing is lost.
--
-- What stays public on listings: neighborhood, city, country, location_status
-- and the new approx_lat / approx_lng — the pin snapped to the centre of a
-- ~1.1 km grid cell. That is the same general area VaRoom already draws as a
-- 1,200 m circle: no address, no exact point, and precise enough for the
-- Marketplace to sort by distance without asking the server.
--
-- Exact coordinates reach a guest only through server/lib/locationAccess.js
-- (level 3: an approved booking, from the booking's own snapshot; level 4: the
-- listing's host).
--
-- Check first (must work):
--   select count(*) as total, count(latitude) as pinned from public.listings;  -- pinned must be 0

-- 1. The exact location ------------------------------------------------------

create table if not exists public.listing_locations (
  listing_id uuid primary key references public.listings(id) on delete cascade,
  latitude double precision not null,
  longitude double precision not null,
  place_id text,
  formatted_address text,
  updated_at timestamptz not null default now()
);

comment on table public.listing_locations is
  'The exact point a host pinned, one row per listing. Read by the owning host and by the server (service role) through server/lib/locationAccess.js; never readable by anyone else. Written only by the server.';

alter table public.listing_locations enable row level security;

-- Only the listing's host reads their own pin. Everyone else goes through the
-- server, which decides between the general area and the exact location.
drop policy if exists listing_locations_owner_select on public.listing_locations;
create policy listing_locations_owner_select on public.listing_locations
  for select to authenticated
  using (exists (
    select 1 from public.listings l
    where l.id = listing_locations.listing_id and l.host_id = auth.uid()
  ));

-- Supabase grants new public tables to anon and authenticated by default.
revoke all on public.listing_locations from anon, authenticated;
grant select on public.listing_locations to authenticated;
grant select, insert, update, delete on public.listing_locations to service_role;

-- 2. The public general area -------------------------------------------------

alter table public.listings
  add column if not exists approx_lat double precision,
  add column if not exists approx_lng double precision;

comment on column public.listings.approx_lat is
  'The pinned point snapped to the centre of a ~1.1 km grid cell (0.01 degrees): the general-area circle, distance labels and nearest-first sorting. Public, like city. Never the exact point. Maintained by varoom_listing_location_sync().';
comment on column public.listings.approx_lng is
  'See approx_lat.';

create index if not exists listings_approx_point_idx
  on public.listings (approx_lat, approx_lng)
  where approx_lat is not null;

-- 3. Keep the public columns in step with the pin ----------------------------
-- A pin saved, moved or removed updates the listing's approximate point and
-- its location_status, so no code path can leave the two disagreeing.
--
-- It also clears the roof mark (listings.rights_verified) when the point
-- changes, which is the rule listings_guard_rights_verified already applies to
-- an address change (migration 000104): the host proved their right to list a
-- particular property, so moving the property undoes the proof. Without this,
-- moving the pin would have been the one address change that kept the mark.

create or replace function public.varoom_listing_location_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    update public.listings
       set approx_lat = null,
           approx_lng = null,
           location_status = case when location_status = 'confirmed' then 'unset' else location_status end,
           rights_verified = false
     where id = old.listing_id;
    return old;
  end if;
  update public.listings
     set approx_lat = floor(new.latitude * 100) / 100 + 0.005,
         approx_lng = floor(new.longitude * 100) / 100 + 0.005,
         location_status = 'confirmed',
         rights_verified = case
           when tg_op = 'UPDATE'
             and (new.latitude, new.longitude) is not distinct from (old.latitude, old.longitude)
           then rights_verified
           else false
         end
   where id = new.listing_id;
  return new;
end;
$$;

drop trigger if exists varoom_listing_location_sync_trigger on public.listing_locations;
create trigger varoom_listing_location_sync_trigger
  after insert or update or delete on public.listing_locations
  for each row execute function public.varoom_listing_location_sync();

-- 4. The booking snapshot now reads the pin -----------------------------------
-- Unchanged in behaviour (one snapshot, taken at approval, never moved by a
-- later host edit); it reads listing_locations instead of the columns on
-- listings, which migration 000109 drops. A listing with no pin snapshots
-- nothing, exactly as an unconfirmed location did before.

create or replace function public.varoom_snapshot_booking_location()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  loc record;
begin
  if new.status = 'approved'
     and old.status is distinct from 'approved'
     and new.location_snapshot is null then
    select ll.latitude, ll.longitude, ll.place_id, ll.formatted_address,
           l.neighborhood, l.city, l.country
      into loc
      from public.listings l
      join public.listing_locations ll on ll.listing_id = l.id
      where l.id = new.listing_id;

    if found then
      new.location_snapshot := jsonb_build_object(
        'latitude', loc.latitude,
        'longitude', loc.longitude,
        'place_id', loc.place_id,
        'formatted_address', loc.formatted_address,
        'neighborhood', loc.neighborhood,
        'city', loc.city,
        'country', loc.country,
        'snapshotted_at', now()
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists varoom_snapshot_booking_location_trigger on public.bookings;
create trigger varoom_snapshot_booking_location_trigger
  before update on public.bookings
  for each row execute function public.varoom_snapshot_booking_location();

-- Undo:
-- drop trigger if exists varoom_listing_location_sync_trigger on public.listing_locations;
-- drop function if exists public.varoom_listing_location_sync();
-- drop table if exists public.listing_locations;
-- alter table public.listings drop column if exists approx_lat, drop column if exists approx_lng;
-- (and restore varoom_snapshot_booking_location() from server/migrations/20261021_000042_restore_listing_location_schema.sql)
