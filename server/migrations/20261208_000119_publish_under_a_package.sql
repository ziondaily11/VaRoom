-- Publishing a listing under an Agent or Enterprise package.
--
-- activate_listing_with_entitlement's plan path (its step 2) published the
-- listing with listing_tier null. Null ranks with Silver in Marketplace
-- (listings.tier_rank) but counts as eligible for the landing page
-- (client/lib/landing/featuredSpaces.ts reads "listing_tier is null or gold"),
-- so a plan listing outranked the Silver it ranks with. It now publishes as
-- Silver, which is what a package includes: Gold is the plan's own quota
-- (billing_plans.features.gold_listings), given to a listing once it is online.
--
-- The cap refusal also names the plan and says what to do, as the other niches'
-- refusals do, so the wizard can offer the plans above this one.
--
-- Everything else in the function is migration 20261203_000113 as it stands.
--
-- Check before running (read only; works before this migration):
--   1. The definition this migration replaces:
--        select pg_get_functiondef('public.activate_listing_with_entitlement(uuid, uuid)'::regprocedure);
--   2. The listings the backfill below will set to Silver (expected: none today,
--      since no Property or Shops host has a running plan):
--        select count(*) from public.listings l
--        where l.category in ('property', 'shop', 'office') and l.publication_state = 'published'
--          and l.listing_tier is null and l.paid_listing_until is null
--          and exists (
--            select 1 from public.host_subscriptions hs
--            join public.billing_plans bp on bp.id = hs.plan_id
--            where hs.host_id = l.host_id and hs.status = 'active'
--              and bp.niche = case when l.category = 'property' then 'property' else 'shops_offices' end);
--
-- Safe to re-run.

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

  -- 2. An Agent or Enterprise package of this niche (or a monthly plan bought
  --    before Silver and Gold), until its period ends. The listing publishes as
  --    Silver; Gold is the plan's own quota (features.gold_listings), given to a
  --    listing once it is online.
  select hs.id, hs.current_period_end, hs.listing_allowance_limit, bp.display_name, bp.features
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
          'error', format('Your %s plan includes %s listings online, and all are in use. Upgrade your plan, or pause a listing first.',
          coalesce(v_subscription.display_name, 'current'), v_limit)
        );
      end if;
    end if;
    update public.property_media set visibility = 'public'
    where property_id = p_listing_id and status = 'ready' and deleted_at is null;
    update public.listings
    set availability_status = 'available', publication_state = 'published', paid_listing_until = null, listing_tier = 'silver',
        live_until = coalesce(v_subscription.current_period_end, now() + interval '30 days'), live_since = case when v_listing.live_until > now() then coalesce(v_listing.live_since, now()) else now() end
    where id = v_listing.id;
    return jsonb_build_object('listing', jsonb_build_object(
      'id', v_listing.id, 'availability_status', 'available', 'publication_state', 'published', 'listing_tier', 'silver'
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

-- Listings already online under a plan: Silver, like the ones published from
-- now on. A running Silver / Gold term (paid_listing_until) is left alone, no
-- other niche has a tier, and a listing online without a plan or a term (an
-- older free or comped one) keeps the tier it has.
update public.listings l set listing_tier = 'silver'
where l.category in ('property', 'shop', 'office') and l.publication_state = 'published'
  and l.listing_tier is null and l.paid_listing_until is null
  and exists (
    select 1 from public.host_subscriptions hs
    join public.billing_plans bp on bp.id = hs.plan_id
    where hs.host_id = l.host_id and hs.status = 'active'
      and bp.niche = case when l.category = 'property' then 'property' else 'shops_offices' end
  );

-- Undo:
--   1. Put the tier back on the listings online under a plan:
--        update public.listings l set listing_tier = null
--        where l.category in ('property', 'shop', 'office') and l.listing_tier = 'silver'
--          and l.paid_listing_until is null
--          and exists (
--            select 1 from public.host_subscriptions hs
--            join public.billing_plans bp on bp.id = hs.plan_id
--            where hs.host_id = l.host_id and hs.status = 'active'
--              and bp.niche = case when l.category = 'property' then 'property' else 'shops_offices' end);
--   2. Re-run the activate_listing_with_entitlement block of
--      server/migrations/20261203_000113_durable_listing_media.sql as it stands,
--      then its revoke and grant lines below.
