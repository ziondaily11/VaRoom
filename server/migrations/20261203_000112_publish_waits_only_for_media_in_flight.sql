-- Publishing waits for media that is still being finished, not for media that failed.
--
-- activate_listing_with_entitlement refused to publish while any property_media
-- row was not 'ready' or 'deleted', and said "Listing media is still processing".
-- 'failed' is neither: an upload whose transcode failed therefore blocked its
-- listing from ever going online, with a message saying it was still working.
-- Only 'pending', 'uploading' and 'processing' are still in flight; a failed row
-- is dead weight, which the publish route now clears out of the way
-- (server/routes/listingRoutes.js).
--
-- Nothing else in the function changes.
--
-- Check before running (read only; lists the listings this unblocks):
--   select l.id, l.title, l.category, m.status, count(*)
--   from public.listings l join public.property_media m on m.property_id = l.id
--   where m.deleted_at is null and m.status = 'failed' and l.publication_state <> 'published'
--   group by 1, 2, 3, 4;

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
  -- Still being uploaded or transcoded. A failed upload is not waited for.
  if exists (
    select 1 from public.property_media
    where property_id = p_listing_id and deleted_at is null
      and status in ('pending', 'uploading', 'processing')
  ) then
    return jsonb_build_object('code', 'LISTING_MEDIA_NOT_READY', 'error', 'Listing media is still processing');
  end if;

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

-- Undo: re-run the function as migration 20261126_000082_listing_live_until.sql
-- defines it, where the gate reads:
--   and status not in ('ready', 'deleted')
