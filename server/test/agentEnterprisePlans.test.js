'use strict';

process.env.VIDEO_UPLOADS_ENABLED = 'true';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createBillingRoutes, normalizeRequestedPlan } = require('../routes/billingRoutes');

// Agent and Enterprise packages: the monthly plans of Property and Shops &
// Offices, alongside Silver and Gold. The prices, caps and Gold quotas live in
// the migration; the server decides which plans a host is shown and may buy.

const MIGRATION = fs.readFileSync(path.join(__dirname, '..', 'migrations', '20261208_000118_agent_enterprise_plans.sql'), 'utf8');

/** The plan rows the migration inserts: id, name, price, features, niche and the Paystack env var (null when invoiced). */
function migrationPlans() {
  const rows = [...MIGRATION.matchAll(/\('((?:property|shops)_[a-z_]+)', '([^']+)', 'KES', (\d+), 'monthly', null,\s*'(\{[^']+\})'::jsonb,\s*(true|false), '([a-z_]+)', (null|'[A-Z_]+')\)/g)];
  return rows.map(([, id, name, amount, features, active, niche, env]) => ({
    id, name, amount: Number(amount), features: JSON.parse(features), active: active === 'true', niche, env: env === 'null' ? null : env.replace(/'/g, ''),
  }));
}

test('the migration sells five packages in each of the two niches, at the agreed prices', () => {
  const plans = migrationPlans();
  assert.equal(plans.length, 10);
  const money = (niche) => plans.filter((plan) => plan.niche === niche).map((plan) => [plan.id, plan.name, plan.amount, plan.features.max_active_listings]);
  assert.deepEqual(money('property'), [
    ['property_agent_starter', 'Agent Starter', 600000, 10],
    ['property_agent', 'Agent', 1200000, 20],
    ['property_agent_elite', 'Agent Elite', 3200000, 60],
    ['property_enterprise', 'Enterprise', 5000000, 150],
    ['property_enterprise_max', 'Enterprise Max', 9000000, 400],
  ]);
  assert.deepEqual(money('shops_offices'), [
    ['shops_agent_starter', 'Agent Starter', 600000, 10],
    ['shops_agent', 'Agent', 1200000, 20],
    ['shops_agent_elite', 'Agent Elite', 3200000, 60],
    ['shops_enterprise', 'Enterprise', 5000000, 150],
    ['shops_enterprise_max', 'Enterprise Max', 9000000, 400],
  ], 'the same packages and prices in both niches');
  assert.ok(plans.every((plan) => plan.active), 'every package is on sale');
});

test('every package is cheaper per listing than Silver, and its Gold quota is at most a third of its listings', () => {
  for (const plan of migrationPlans()) {
    const perListing = plan.amount / plan.features.max_active_listings;
    assert.ok(perListing < 100000, `${plan.id} must beat Silver's KES 1,000 a listing, is ${perListing / 100}`);
    assert.ok(plan.features.gold_listings >= 1, `${plan.id} has no Gold slots`);
    assert.ok(plan.features.gold_listings <= plan.features.max_active_listings / 3,
      `${plan.id} would let ${plan.features.gold_listings} of ${plan.features.max_active_listings} listings be Gold`);
  }
});

test('every package includes video on some of its listings, and Elie above the entry tier', () => {
  for (const plan of migrationPlans()) {
    assert.equal(plan.features.video_listings, true, plan.id);
    assert.ok(plan.features.video_listing_limit > 0, plan.id);
    assert.ok(plan.features.video_listing_limit <= plan.features.max_active_listings, `${plan.id} allows video on more listings than it allows online`);
    assert.equal(plan.features.elie === true, !plan.id.endsWith('agent_starter'), `${plan.id} Elie`);
  }
});

test('the id check constraint accepts the new ids and keeps every older plan', () => {
  const constraint = MIGRATION.slice(MIGRATION.indexOf('billing_plans_id_check check'), MIGRATION.indexOf('insert into public.billing_plans'));
  for (const id of [
    'basic', 'growth', 'pro', 'property_basic', 'property_pro', 'property_premium', 'shops_basic', 'shops_pro', 'shops_premium',
    'airbnb_starter', 'airbnb_pro', 'airbnb_business', 'hotel_dining', 'hotel_boutique', 'hotel_standard', 'hotel_plus',
    'venue_basic', 'venue_pro', 'venue_premium',
  ]) assert.ok(constraint.includes(`'${id}'`), `${id} must stay allowed`);
  for (const plan of migrationPlans()) assert.ok(constraint.includes(`'${plan.id}'`), `${plan.id} must be allowed`);
});

test('the Enterprise packages are invoiced: no Paystack plan code, and checkout does not know them', () => {
  for (const plan of migrationPlans()) {
    const invoiced = plan.id.includes('enterprise');
    assert.equal(plan.env === null, invoiced, `${plan.id} Paystack env var`);
    assert.equal(plan.features.invoiced === true, invoiced, `${plan.id} invoiced flag`);
    if (invoiced) assert.throws(() => normalizeRequestedPlan(plan.id), /Unknown plan/, plan.id);
    else assert.equal(normalizeRequestedPlan(plan.id), plan.id);
  }
});

// A Supabase stand-in for the billing routes: the host's niche, the plans on
// sale, their subscription, their listings and which of those have a video.
function fakeDb({ hostNiche = 'property', plans = [], subscription = null, onlineListings = 0, listings = [], withVideo = [] } = {}) {
  const asked = [];
  return {
    asked,
    auth: { getUser: async () => ({ data: { user: { id: 'host-1', email: 'host@example.test' } }, error: null }) },
    from(table) {
      const entry = { table, selected: null };
      asked.push(entry);
      const answer = () => {
        if (table === 'profiles') return { data: entry.selected === 'role' ? { role: 'host' } : { listing_categories: [hostNiche] }, error: null };
        if (table === 'billing_plans') return { data: plans, error: null };
        if (table === 'host_subscriptions') return { data: subscription, error: null };
        if (table === 'billing_payments') return { data: [], error: null };
        if (table === 'listings') return entry.selected === 'id' ? { count: onlineListings, error: null } : { data: listings, error: null };
        if (table === 'property_media') return { data: withVideo.map((id) => ({ property_id: id })), error: null };
        return { data: null, error: null };
      };
      const query = {
        select(columns) { entry.selected = columns; return query; },
        eq() { return query; }, in() { return query; }, is() { return query; }, not() { return query; },
        gt() { return query; }, neq() { return query; }, order() { return query; }, limit() { return query; },
        maybeSingle: async () => answer(),
        then(resolve, reject) { return Promise.resolve(answer()).then(resolve, reject); },
      };
      return query;
    },
  };
}

function call(db, path) {
  const router = createBillingRoutes({ supabaseAdmin: db, paystack: {}, baseUrl: 'https://varoom.co.ke', nodeEnv: 'production' });
  const layer = router.stack.find((item) => item.route && item.route.path === path && item.route.methods.get);
  return async () => {
    const res = { code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await layer.route.stack[0].handle({ headers: { authorization: 'Bearer host-token' }, body: {} }, res);
    return res;
  };
}

const plan = (id, amount, features, niche = 'property') => ({ id, display_name: id, currency: 'KES', monthly_amount_minor: amount, billing_interval: 'monthly', features, niche });

test('a Property host is shown Silver and Gold first, then the packages of their niche', async () => {
  const db = fakeDb({ hostNiche: 'property', plans: [plan('property_agent_starter', 600000, { max_active_listings: 10 }), plan('property_agent', 1200000, { max_active_listings: 20 })] });
  const res = await call(db, '/billing/plans')();
  assert.equal(res.code, 200);
  assert.deepEqual(res.body.plans.map((p) => [p.id, p.monthly_amount_minor, p.billing_interval]), [
    ['silver', 100000, 'one_time'],
    ['gold', 200000, 'one_time'],
    ['property_agent_starter', 600000, 'monthly'],
    ['property_agent', 1200000, 'monthly'],
  ]);
  assert.ok(res.body.plans.every((p) => p.niche === 'property'));
});

test('a Shops & Offices host is shown their own niche\'s packages; an Airbnb host still sees only plans', async () => {
  const shops = await call(fakeDb({ hostNiche: 'shop', plans: [plan('shops_agent', 1200000, { max_active_listings: 20 }, 'shops_offices')] }), '/billing/plans')();
  assert.deepEqual(shops.body.plans.map((p) => p.id), ['silver', 'gold', 'shops_agent']);
  assert.equal(shops.body.plans[0].niche, 'shops_offices');
  const airbnb = await call(fakeDb({ hostNiche: 'airbnb', plans: [plan('airbnb_pro', 350000, {}, 'airbnb')] }), '/billing/plans')();
  assert.deepEqual(airbnb.body.plans.map((p) => p.id), ['airbnb_pro'], 'no Silver or Gold outside the two niches');
});

const packageSubscription = (overrides = {}) => ({
  id: 'sub-1', host_id: 'host-1', plan_id: 'property_agent', status: 'active', niche: 'property',
  current_period_end: '2099-01-01T00:00:00Z', listing_allowance_limit: null,
  billing_plans: { id: 'property_agent', display_name: 'Agent', features: { max_active_listings: 20, gold_listings: 6, video_listings: true, video_listing_limit: 8 } },
  ...overrides,
});

test('a host on a package gets its cap, the plan id and its video allowance', async () => {
  const db = fakeDb({ subscription: packageSubscription(), onlineListings: 4, listings: [{ id: 'l1', publication_state: 'published', availability_status: 'available', live_until: '2099-01-01T00:00:00Z' }], withVideo: ['l1'] });
  const res = await call(db, '/billing/entitlements')();
  assert.equal(res.code, 200);
  const { canCreateAnotherListing, videoListings } = res.body.entitlements;
  assert.deepEqual(canCreateAnotherListing, { allowed: true, limit: 20, activeCount: 4, planId: 'property_agent', reason: null });
  assert.deepEqual(videoListings, { limit: 8, used: 1 }, 'a package includes video, unlike Silver and Gold');
});

test('at the cap the host is told which plan to upgrade from, so the wizard can offer the ones above it', async () => {
  const db = fakeDb({ subscription: packageSubscription(), onlineListings: 20 });
  const { body } = await call(db, '/billing/entitlements')();
  assert.equal(body.entitlements.canCreateAnotherListing.allowed, false);
  assert.equal(body.entitlements.canCreateAnotherListing.planId, 'property_agent', 'without this the wizard has no upgrade to offer');
  assert.match(body.entitlements.canCreateAnotherListing.reason, /Agent plan includes 20 listings online/);
});

test('a host paying per listing still has no plan cap and no video', async () => {
  const db = fakeDb({ subscription: null });
  const { body } = await call(db, '/billing/entitlements')();
  assert.equal(body.entitlements.listingTiers, true, 'Property and Shops & Offices still sell per listing');
  assert.deepEqual(body.entitlements.videoListings, { limit: 0, used: 0 });
  assert.equal(body.entitlements.canCreateAnotherListing.allowed, false);
  assert.deepEqual(body.entitlements.listingCredits, { silver: 0, gold: 0 });
});
