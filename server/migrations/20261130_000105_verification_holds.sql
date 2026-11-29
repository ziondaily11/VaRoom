-- Host verification, step 3: a clean record (server/lib/verificationHolds.js).
-- A hold pauses a verified host's marks (profiles.verified goes false) while
-- it lasts: an upheld report (90 days), an upheld fraud or scam report (until
-- an admin lifts it), reviews averaging below 4.0 (until they recover), or a
-- suspended or disabled account (until it is restored). When the last hold
-- ends, the marks come back. Only the server reads or writes holds.
--
-- Also drops public.reports: a table made by hand (not in these migrations)
-- that Host Home's report button wrote to and no admin page read. Reports now
-- all go to listing_reports through /api/listing-reports.
--
-- Check first (must work): select to_regclass('public.verification_holds'), (select count(*) from public.reports);

create table if not exists public.verification_holds (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  cause text not null check (cause in ('report', 'scam_report', 'rating', 'account')),
  source_id uuid,
  reason text not null,
  until timestamptz,
  created_at timestamptz not null default now(),
  lifted_at timestamptz,
  lifted_by uuid references public.admins(id) on delete set null,
  lift_reason text
);
-- One active hold per host, cause and source (a report, or none).
create unique index if not exists verification_holds_one_active on public.verification_holds
  (host_id, cause, coalesce(source_id, '00000000-0000-0000-0000-000000000000'::uuid)) where lifted_at is null;
create index if not exists verification_holds_ending on public.verification_holds (until) where lifted_at is null and until is not null;
create index if not exists verification_holds_recent on public.verification_holds (created_at desc);
alter table public.verification_holds enable row level security;
revoke all on public.verification_holds from anon, authenticated;

drop table if exists public.reports;

-- Undo:
-- drop table if exists public.verification_holds;
-- create table public.reports (
--   id uuid primary key default gen_random_uuid(),
--   reporter_id uuid not null references public.profiles(id) on delete cascade,
--   host_id uuid not null references public.profiles(id) on delete cascade,
--   listing_id uuid references public.listings(id) on delete set null,
--   reason text not null check (reason in ('fraudulent', 'misleading_info', 'other')),
--   details text,
--   status text not null default 'open' check (status in ('open', 'reviewing', 'resolved')),
--   created_at timestamptz not null default now()
-- );
-- alter table public.reports enable row level security;
-- create policy "Logged-in users can submit a report" on public.reports for insert with check (auth.uid() = reporter_id);
-- create policy "Users can view their own submitted reports" on public.reports for select using (auth.uid() = reporter_id);
