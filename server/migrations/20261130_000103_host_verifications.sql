-- Host verification, step 1: who the host or business is
-- (docs/host-verification/PLAN.md). A host sends their ID, a selfie with it
-- and, for a business, its registration and KRA PIN certificates; an admin
-- approves (profiles.verified, the seal) or rejects with a reason. Only the
-- server reads or writes these tables. Files are private R2 objects, deleted
-- 90 days after the decision (server job "Verification files").
--
-- Check first (must work; both null before):
--   select to_regclass('public.host_verifications'), to_regclass('public.host_verification_files');

create table public.host_verifications (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  subject text not null check (subject in ('person', 'business')),
  legal_name text not null check (char_length(legal_name) between 2 and 120),
  business_name text check (char_length(business_name) between 2 and 160),
  id_type text not null check (id_type in ('national_id', 'passport', 'alien_id')),
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected')),
  reason text,
  reviewed_by uuid references public.admins(id) on delete set null,
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  files_deleted_at timestamptz,
  check (subject = 'person' or business_name is not null)
);
-- One application waiting at a time per host.
create unique index host_verifications_one_open on public.host_verifications (host_id) where status = 'submitted';
create index host_verifications_queue on public.host_verifications (status, submitted_at);
create index host_verifications_host on public.host_verifications (host_id, submitted_at desc);

create table public.host_verification_files (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  -- Null until the application is sent; unsent files are deleted after a day.
  verification_id uuid references public.host_verifications(id) on delete cascade,
  kind text not null check (kind in ('id_front', 'id_back', 'selfie', 'registration_certificate', 'kra_pin')),
  storage_key text not null unique,
  mime_type text not null,
  file_size_bytes bigint not null check (file_size_bytes > 0),
  status text not null default 'pending' check (status in ('pending', 'ready')),
  created_at timestamptz not null default now()
);
create index host_verification_files_verification on public.host_verification_files (verification_id);
create index host_verification_files_unsent on public.host_verification_files (created_at) where verification_id is null;

alter table public.host_verifications enable row level security;
alter table public.host_verification_files enable row level security;
revoke all on public.host_verifications, public.host_verification_files from anon, authenticated;

-- The seal is set only by the server (admin approval). Signed-in users could
-- update profiles.verified on their own row; their writes to it are now ignored.
create or replace function public.profiles_guard_verified() returns trigger
language plpgsql set search_path = public as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') then
    if tg_op = 'INSERT' then
      new.verified := false;
    else
      new.verified := old.verified;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_guard_verified on public.profiles;
create trigger profiles_guard_verified before insert or update of verified on public.profiles
  for each row execute function public.profiles_guard_verified();

-- Undo (deletes every application; remove the R2 prefix host-verifications/ by hand):
-- drop trigger if exists profiles_guard_verified on public.profiles;
-- drop function if exists public.profiles_guard_verified();
-- drop table if exists public.host_verification_files;
-- drop table if exists public.host_verifications;
