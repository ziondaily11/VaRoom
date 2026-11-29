-- Host verification, step 2: the right to list (docs/host-verification/PLAN.md).
-- A verified host proves, per Airbnb or Event Venue listing, that they may
-- offer it: as owner (title document and a utility bill at the address) or as
-- tenant / manager (lease or management agreement and the owner's consent),
-- and for a venue the county business permit. An admin approves
-- (listings.rights_verified: the roof mark on that listing) or sends it back.
-- Files reuse host_verification_files (private R2, deleted 90 days after the
-- decision). Only the server reads or writes these tables.
--
-- Check first (must work; null and 0 before):
--   select to_regclass('public.listing_rights_checks'),
--          (select count(*) from information_schema.columns where table_name = 'listings' and column_name = 'rights_verified');

create table public.listing_rights_checks (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings(id) on delete cascade,
  host_id uuid not null references public.profiles(id) on delete cascade,
  holding text not null check (holding in ('owner', 'tenant')),
  -- The address the proof was sent for: approval is refused if it changed.
  location_text text,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected')),
  reason text,
  reviewed_by uuid references public.admins(id) on delete set null,
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  files_deleted_at timestamptz
);
-- One check waiting at a time per listing.
create unique index listing_rights_checks_one_open on public.listing_rights_checks (listing_id) where status = 'submitted';
create index listing_rights_checks_queue on public.listing_rights_checks (status, submitted_at);
create index listing_rights_checks_host on public.listing_rights_checks (host_id, submitted_at desc);
alter table public.listing_rights_checks enable row level security;
revoke all on public.listing_rights_checks from anon, authenticated;

alter table public.host_verification_files
  add column rights_check_id uuid references public.listing_rights_checks(id) on delete cascade,
  drop constraint host_verification_files_kind_check,
  add constraint host_verification_files_kind_check check (kind in (
    'id_front', 'id_back', 'selfie', 'registration_certificate', 'kra_pin',
    'title_document', 'utility_bill', 'lease_agreement', 'owner_consent', 'business_permit')),
  add constraint host_verification_files_one_parent check (verification_id is null or rights_check_id is null);
create index host_verification_files_rights_check on public.host_verification_files (rights_check_id);

-- The roof mark: set only by the server (admin approval); cleared when the
-- listing's address changes, since the proof was for the old one.
alter table public.listings add column rights_verified boolean not null default false;

create or replace function public.listings_guard_rights_verified() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(auth.role(), '') in ('anon', 'authenticated') then new.rights_verified := false; end if;
    return new;
  end if;
  if (new.location_text, new.formatted_address, new.place_id) is distinct from (old.location_text, old.formatted_address, old.place_id) then
    new.rights_verified := false;
  elsif coalesce(auth.role(), '') in ('anon', 'authenticated') then
    new.rights_verified := old.rights_verified;
  end if;
  return new;
end;
$$;
drop trigger if exists listings_guard_rights_verified on public.listings;
create trigger listings_guard_rights_verified before insert or update of rights_verified, location_text, formatted_address, place_id on public.listings
  for each row execute function public.listings_guard_rights_verified();

-- Undo (deletes every right-to-list check and its file rows; remove their R2
-- objects under host-verifications/ by hand):
-- drop trigger if exists listings_guard_rights_verified on public.listings;
-- drop function if exists public.listings_guard_rights_verified();
-- alter table public.listings drop column if exists rights_verified;
-- delete from public.host_verification_files where rights_check_id is not null;
-- alter table public.host_verification_files drop constraint host_verification_files_one_parent,
--   drop constraint host_verification_files_kind_check,
--   add constraint host_verification_files_kind_check check (kind in ('id_front', 'id_back', 'selfie', 'registration_certificate', 'kra_pin')),
--   drop column rights_check_id;
-- drop table if exists public.listing_rights_checks;
