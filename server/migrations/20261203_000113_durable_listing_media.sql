-- Listing media that survives a poor connection, a closed browser and a restart.
--
-- The schema for docs/listing-media/PLAN.md stage 2, applied once and used by
-- its three parts. Every column is nullable or defaulted, so applying this
-- before the code that reads it changes nothing.
--
-- 1. property_media.source_fingerprint — the host's picked file as
--    name|size|lastModified, as listing_photos already records it, unique per
--    listing among live rows. One picked file is one media row for ever, so a
--    reload, a retry or a reopened draft reuses its upload instead of starting
--    a second one and eating the listing's video places.
-- 2. The finalization columns — a video's transcode is claimed with a lease and
--    retried, instead of living in a promise chain that a deploy or a crash
--    loses (server/lib/videoFinalization.js). An error is recorded with a code,
--    so a host can be told why rather than "it could not be prepared".
-- 3. listings.publish_when_media_ready — a publication the host asked for while
--    the listing's only media was still being prepared. The finalizer completes
--    it when the video is ready, so no one waits on a page.
-- 4. claim_due_video_finalization — the queue: one due video at a time, leased,
--    skipping what another instance holds.
-- 5. activate_listing_with_entitlement stops waiting for media in flight. The
--    publish route decides what a listing needs before it goes online
--    (five photos or a ready video), and a video still being prepared joins the
--    listing when it is done instead of holding publication back.
--
-- Check before running (read only; the columns must not exist yet, and this
-- lists any file a listing holds twice, which the new index would refuse):
--   select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'property_media'
--     and column_name in ('source_fingerprint', 'processing_attempts', 'next_attempt_at');
--   select property_id, original_filename, file_size_bytes, count(*)
--   from public.property_media where deleted_at is null
--   group by 1, 2, 3 having count(*) > 1;

alter table public.property_media
  add column if not exists source_fingerprint text,
  add column if not exists processing_attempts integer not null default 0,
  add column if not exists processing_started_at timestamptz,
  add column if not exists processing_error_code text,
  add column if not exists processing_error_detail text,
  add column if not exists next_attempt_at timestamptz;

comment on column public.property_media.source_fingerprint is
  'The picked file as name|size|lastModified, set by the listing wizard; one per listing, so an upload begun again reuses this row.';
comment on column public.property_media.processing_started_at is
  'When the current finalization attempt claimed this row (its lease). Null when nothing holds it.';
comment on column public.property_media.processing_error_code is
  'Why finalization failed: too-long, no-video-stream, unreadable, or storage/transcode/database for a failure worth retrying.';

create unique index if not exists property_media_listing_fingerprint_key
  on public.property_media (property_id, source_fingerprint)
  where source_fingerprint is not null and deleted_at is null;

create index if not exists property_media_finalization_due_idx
  on public.property_media (next_attempt_at, created_at)
  where media_type = 'video' and status = 'processing' and deleted_at is null;

alter table public.listings
  add column if not exists publish_when_media_ready timestamptz;

comment on column public.listings.publish_when_media_ready is
  'When the host asked to publish while the listing had no media a guest could see yet. The video finalizer completes the publication; cleared when it does, when the media fails, or when the host changes the listing.';

-- The queue: the next video due for finalization, claimed with a lease so a
-- process that stops mid-transcode releases its work instead of losing it.
create or replace function public.claim_due_video_finalization(
  p_lease_seconds integer default 900,
  p_max_attempts integer default 3
)
returns setof public.property_media
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  return query
  update public.property_media m
  set processing_started_at = now(),
      processing_attempts = coalesce(m.processing_attempts, 0) + 1,
      updated_at = now()
  where m.id = (
    select candidate.id
    from public.property_media candidate
    join public.listings listing on listing.id = candidate.property_id
    where candidate.media_type = 'video'
      and candidate.deleted_at is null
      and candidate.status = 'processing'
      and coalesce(candidate.processing_attempts, 0) < p_max_attempts
      and (candidate.next_attempt_at is null or candidate.next_attempt_at <= now())
      and (candidate.processing_started_at is null
        or candidate.processing_started_at <= now() - make_interval(secs => p_lease_seconds))
      and listing.publication_state not in ('discarded', 'cleanup_pending', 'expired')
    order by candidate.next_attempt_at nulls first, candidate.created_at
    limit 1
    for update skip locked
  )
  returning m.*;
end;
$$;

revoke all on function public.claim_due_video_finalization(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_due_video_finalization(integer, integer) to service_role;

-- Publication no longer waits for media that is still being prepared: the only
-- line that changes is the media gate, which is removed. Everything else is
-- migration 20261203_000112 as it stands.
CREATE OR REPLACE FUNCTION public.activate_listing_with_entitlement(p_listing_id uuid, p_host_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_listing public.listings%rowtype;
  v_subscription record;
  v_credit record;
  v_limit integer;
  v_active_count integer;
  v_niche text;
begin
  select * into v_listing
  from public.listings
  where id = p_listing_id and host_id = p_host_id
  for update;
  if not found then
    return jsonb_build_object('code', 'LISTING_NOT_FOUND', 'error', 'Listing not found');
  end if;
  if v_listing.publication_state in ('discarded', 'cleanup_pending', 'expired')
    or (v_listing.publication_state in ('draft', 'payment_pending', 'failed')
      and v_listing.created_at <= now() - interval '7 days') then
    return jsonb_build_object('code', 'LISTING_NOT_FOUND', 'error', 'Listing is no longer publishable');
  end if;
  if v_listing.category not in ('property', 'shop', 'office') then
    return jsonb_build_object('code', 'INVALID_LISTING_NICHE', 'error', 'This listing is outside paid listing entitlements');
  end if;
  if nullif(trim(v_listing.title), '') is null
    or nullif(trim(v_listing.description), '') is null
    or nullif(trim(v_listing.location_text), '') is null then
    return jsonb_build_object('code', 'LISTING_INVALID', 'error', 'Required listing details are missing');
  end if;
  -- Media still being prepared does not hold publication back: the publish
  -- route requires media a guest can see, and a video joins the listing when
  -- its transcode finishes (server/lib/videoFinalization.js).

  -- 1. A paid term still running (a Silver / Gold credit or an older pay-as-you-list payment).
  if v_listing.paid_listing_until is not null and v_listing.paid_listing_until > now() then
    update public.property_media set visibility = 'public'
    where property_id = p_listing_id and status = 'ready' and deleted_at is null;
    update public.listings
    set availability_status = 'available', publication_state = 'published',
        live_until = v_listing.paid_listing_until, live_since = case when v_listing.live_until > now() then coalesce(v_listing.live_since, now()) else now() end
    where id = v_listing.id;
    return jsonb_build_object('listing', jsonb_build_object(
      'id', v_listing.id, 'availability_status', 'available', 'publication_state', 'published'
    ));
  end if;

  v_niche := case when v_listing.category = 'property' then 'property' else 'shops_offices' end;
  perform pg_advisory_xact_lock(hashtextextended(p_host_id::text || ':' || v_niche, 0));

  -- 2. A monthly plan bought before Silver and Gold, until its period ends.
  select hs.id, hs.current_period_end, hs.listing_allowance_limit, bp.features
  into v_subscription
  from public.host_subscriptions hs
  join public.billing_plans bp on bp.id = hs.plan_id
  where hs.host_id = p_host_id and hs.status = 'active' and bp.niche = v_niche
    and (hs.current_period_end is null or hs.current_period_end > now())
  order by hs.updated_at desc limit 1;
  if found then
    v_limit := coalesce(v_subscription.listing_allowance_limit, nullif(v_subscription.features->>'max_active_listings', '')::integer);
    if v_limit is not null and v_limit > 0 then
      select count(*) into v_active_count
      from public.listings
      where host_id = p_host_id
        and (case when v_listing.category = 'property' then category = 'property' else category in ('shop', 'office') end)
        and availability_status = 'available'
        and paid_listing_until is null
        and publication_state = 'published'
        and id <> v_listing.id;
      if v_active_count >= v_limit then
        return jsonb_build_object(
          'code', 'LISTING_LIMIT_REACHED',
          'error', format('Your plan allows up to %s active listings. Deactivate a listing first.', v_limit)
        );
      end if;
    end if;
    update public.property_media set visibility = 'public'
    where property_id = p_listing_id and status = 'ready' and deleted_at is null;
    update public.listings
    set availability_status = 'available', publication_state = 'published', paid_listing_until = null, listing_tier = null,
        live_until = coalesce(v_subscription.current_period_end, now() + interval '30 days'), live_since = case when v_listing.live_until > now() then coalesce(v_listing.live_since, now()) else now() end
    where id = v_listing.id;
    return jsonb_build_object('listing', jsonb_build_object(
      'id', v_listing.id, 'availability_status', 'available', 'publication_state', 'published'
    ));
  end if;

  -- 3. The host's oldest unused Silver / Gold credit: 30 days live from now.
  select bp.id, bp.listing_tier into v_credit
  from public.billing_payments bp
  where bp.host_id = p_host_id and bp.payment_kind = 'listing' and bp.listing_tier is not null
    and bp.status = 'succeeded' and bp.consumed_at is null and bp.listing_id is null and bp.niche = v_niche
  order by bp.paid_at nulls last, bp.created_at
  limit 1
  for update skip locked;
  if not found then
    return jsonb_build_object(
      'code', 'LISTING_PAYMENT_REQUIRED',
      'error', 'Choose Silver or Gold before publishing this listing'
    );
  end if;

  update public.billing_payments set listing_id = v_listing.id, consumed_at = now(), updated_at = now()
  where id = v_credit.id;
  update public.property_media set visibility = 'public'
  where property_id = p_listing_id and status = 'ready' and deleted_at is null;
  update public.listings
  set availability_status = 'available', publication_state = 'published',
      listing_tier = v_credit.listing_tier, paid_listing_until = now() + interval '30 days',
      live_until = now() + interval '30 days', live_since = now()
  where id = v_listing.id;
  return jsonb_build_object('listing', jsonb_build_object(
    'id', v_listing.id, 'availability_status', 'available', 'publication_state', 'published',
    'listing_tier', v_credit.listing_tier
  ));
end;
$function$;

revoke all on function public.activate_listing_with_entitlement(uuid, uuid) from public, anon, authenticated;
grant execute on function public.activate_listing_with_entitlement(uuid, uuid) to service_role;

-- Undo:
--   drop function if exists public.claim_due_video_finalization(integer, integer);
--   drop index if exists public.property_media_finalization_due_idx;
--   drop index if exists public.property_media_listing_fingerprint_key;
--   alter table public.listings drop column if exists publish_when_media_ready;
--   alter table public.property_media
--     drop column if exists source_fingerprint, drop column if exists processing_attempts,
--     drop column if exists processing_started_at, drop column if exists processing_error_code,
--     drop column if exists processing_error_detail, drop column if exists next_attempt_at;
--   and re-run migration 20261203_000112 to restore the media gate in
--   activate_listing_with_entitlement.
