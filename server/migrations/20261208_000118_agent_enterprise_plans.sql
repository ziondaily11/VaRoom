-- Agent and Enterprise packages for Property and Shops & Offices.
--
-- These two niches sell Silver (KES 1,000) and Gold (KES 2,000) per listing,
-- which cannot serve an agent with 20 listings or a company with 150. These
-- are monthly plans for them, priced the same in both niches (one row per
-- niche, as the retired property_* / shops_* plans were):
--
--   Agent Starter    6,000   10 listings,  3 Gold slots, video on 3
--   Agent           12,000   20 listings,  6 Gold slots, video on 8,  Elie
--   Agent Elite     32,000   60 listings, 20 Gold slots, video on 25, Elie
--   Enterprise      50,000  150 listings, 40 Gold slots, video on 150, Elie
--   Enterprise Max  90,000  400 listings (by agreement), 100 Gold slots, Elie
--
-- Listings stay online while the plan is paid, as they do for Airbnb, Hotel
-- and Venue: activate_listing_with_entitlement already honours a monthly plan
-- of the listing's own niche (its step 2), and features.max_active_listings
-- caps how many are online at once.
--
-- gold_listings is the Gold quota: a plan's listings publish as Silver and the
-- host assigns Gold to that many of them. Nothing reads gold_listings yet (the
-- assignment is a later stage); it is stored now so the plans carry one price
-- list. landing_page_promotion follows the niche-plan convention, but landing
-- eligibility itself comes from a listing being Gold (featuredSpaces.ts).
--
-- The two Enterprise plans are invoiced, not bought with a card: they have no
-- paystack_plan_env and /billing/checkout does not accept their ids. An admin
-- grants them once the invoice is paid (adminMoney.giveFreePlan, which only
-- offers active plans of the host's niche). The Agent plans check out through
-- Paystack with the plan codes in the env vars named below; until those are
-- set, their checkout answers 503 and nothing else changes.
--
-- Silver and Gold stay on sale, unchanged, and a host's unused credits stay
-- valid: activation prefers the plan and leaves the credits banked.
--
-- Check before running (read only; works before this migration):
--   1. The plans on sale now per niche (10 new rows appear after it):
--        select id, niche, display_name, monthly_amount_minor, active,
--               features->'max_active_listings' as listings, features->'gold_listings' as gold
--        from public.billing_plans order by niche, monthly_amount_minor;
--   2. The id check constraint this migration replaces:
--        select pg_get_constraintdef(oid) from pg_constraint where conname = 'billing_plans_id_check';
--   3. Property / Shops hosts on a plan right now (none expected; they pay per listing):
--        select hs.host_id, hs.plan_id, hs.status, hs.current_period_end
--        from public.host_subscriptions hs
--        where hs.niche in ('property', 'shops_offices') and hs.status in ('active', 'past_due', 'cancel_requested');
--
-- Safe to re-run.

alter table public.billing_plans drop constraint if exists billing_plans_id_check;
alter table public.billing_plans add constraint billing_plans_id_check check (
  id in ('basic', 'growth', 'pro', 'property_basic', 'property_pro', 'property_premium',
         'shops_basic', 'shops_pro', 'shops_premium',
         'airbnb_starter', 'airbnb_pro', 'airbnb_business',
         'hotel_dining', 'hotel_boutique', 'hotel_standard', 'hotel_plus',
         'venue_basic', 'venue_pro', 'venue_premium',
         'property_agent_starter', 'property_agent', 'property_agent_elite',
         'property_enterprise', 'property_enterprise_max',
         'shops_agent_starter', 'shops_agent', 'shops_agent_elite',
         'shops_enterprise', 'shops_enterprise_max')
);

insert into public.billing_plans
  (id, display_name, currency, monthly_amount_minor, billing_interval, paystack_plan_code, features, active, niche, paystack_plan_env)
values
  ('property_agent_starter', 'Agent Starter', 'KES', 600000, 'monthly', null,
    '{"max_active_listings":10,"gold_listings":3,"video_listings":true,"video_listing_limit":3,"analytics":true,"landing_page_promotion":false}'::jsonb,
    true, 'property', 'PAYSTACK_PLAN_PROPERTY_AGENT_STARTER'),
  ('property_agent', 'Agent', 'KES', 1200000, 'monthly', null,
    '{"max_active_listings":20,"gold_listings":6,"video_listings":true,"video_listing_limit":8,"analytics":true,"elie":true,"showcase":"niche","landing_page_promotion":false}'::jsonb,
    true, 'property', 'PAYSTACK_PLAN_PROPERTY_AGENT'),
  ('property_agent_elite', 'Agent Elite', 'KES', 3200000, 'monthly', null,
    '{"max_active_listings":60,"gold_listings":20,"video_listings":true,"video_listing_limit":25,"analytics":true,"elie":true,"showcase":"marketplace_and_discover","landing_page_promotion":true}'::jsonb,
    true, 'property', 'PAYSTACK_PLAN_PROPERTY_AGENT_ELITE'),
  ('property_enterprise', 'Enterprise', 'KES', 5000000, 'monthly', null,
    '{"max_active_listings":150,"gold_listings":40,"video_listings":true,"video_listing_limit":150,"analytics":true,"elie":true,"showcase":"marketplace_and_discover","landing_page_promotion":true,"invoiced":true}'::jsonb,
    true, 'property', null),
  ('property_enterprise_max', 'Enterprise Max', 'KES', 9000000, 'monthly', null,
    '{"max_active_listings":400,"gold_listings":100,"video_listings":true,"video_listing_limit":400,"analytics":true,"elie":true,"showcase":"marketplace_and_discover","landing_page_promotion":true,"invoiced":true,"quoted":true}'::jsonb,
    true, 'property', null),
  ('shops_agent_starter', 'Agent Starter', 'KES', 600000, 'monthly', null,
    '{"max_active_listings":10,"gold_listings":3,"video_listings":true,"video_listing_limit":3,"analytics":true,"landing_page_promotion":false}'::jsonb,
    true, 'shops_offices', 'PAYSTACK_PLAN_SHOPS_AGENT_STARTER'),
  ('shops_agent', 'Agent', 'KES', 1200000, 'monthly', null,
    '{"max_active_listings":20,"gold_listings":6,"video_listings":true,"video_listing_limit":8,"analytics":true,"elie":true,"showcase":"niche","landing_page_promotion":false}'::jsonb,
    true, 'shops_offices', 'PAYSTACK_PLAN_SHOPS_AGENT'),
  ('shops_agent_elite', 'Agent Elite', 'KES', 3200000, 'monthly', null,
    '{"max_active_listings":60,"gold_listings":20,"video_listings":true,"video_listing_limit":25,"analytics":true,"elie":true,"showcase":"marketplace_and_discover","landing_page_promotion":true}'::jsonb,
    true, 'shops_offices', 'PAYSTACK_PLAN_SHOPS_AGENT_ELITE'),
  ('shops_enterprise', 'Enterprise', 'KES', 5000000, 'monthly', null,
    '{"max_active_listings":150,"gold_listings":40,"video_listings":true,"video_listing_limit":150,"analytics":true,"elie":true,"showcase":"marketplace_and_discover","landing_page_promotion":true,"invoiced":true}'::jsonb,
    true, 'shops_offices', null),
  ('shops_enterprise_max', 'Enterprise Max', 'KES', 9000000, 'monthly', null,
    '{"max_active_listings":400,"gold_listings":100,"video_listings":true,"video_listing_limit":400,"analytics":true,"elie":true,"showcase":"marketplace_and_discover","landing_page_promotion":true,"invoiced":true,"quoted":true}'::jsonb,
    true, 'shops_offices', null)
on conflict (id) do update set
  display_name = excluded.display_name,
  currency = excluded.currency,
  monthly_amount_minor = excluded.monthly_amount_minor,
  billing_interval = excluded.billing_interval,
  features = excluded.features,
  active = excluded.active,
  niche = excluded.niche,
  paystack_plan_env = excluded.paystack_plan_env,
  updated_at = now();

-- Undo (the retired property_* / shops_* monthly plans and Silver / Gold are untouched by this migration):
--   delete from public.billing_plans
--   where id in ('property_agent_starter', 'property_agent', 'property_agent_elite', 'property_enterprise', 'property_enterprise_max',
--                'shops_agent_starter', 'shops_agent', 'shops_agent_elite', 'shops_enterprise', 'shops_enterprise_max');
--   -- then put back the earlier constraint:
--   alter table public.billing_plans drop constraint if exists billing_plans_id_check;
--   alter table public.billing_plans add constraint billing_plans_id_check check (
--     id in ('basic', 'growth', 'pro', 'property_basic', 'property_pro', 'property_premium',
--            'shops_basic', 'shops_pro', 'shops_premium',
--            'airbnb_starter', 'airbnb_pro', 'airbnb_business',
--            'hotel_dining', 'hotel_boutique', 'hotel_standard', 'hotel_plus',
--            'venue_basic', 'venue_pro', 'venue_premium')
--   );
--   -- A host already on one of these plans would block the delete (plan_id references billing_plans):
--   -- end that subscription first, or set the plans active = false instead of deleting them.
