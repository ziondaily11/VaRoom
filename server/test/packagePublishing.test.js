'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { extendPlanListings } = require('../lib/listingLive');

// Publishing under an Agent or Enterprise package: the listing goes online as
// Silver for as long as the plan runs, and a plan takes on the host's listings
// whose Silver / Gold term is already over.

const MIGRATION = fs.readFileSync(path.join(__dirname, '..', 'migrations', '20261208_000119_publish_under_a_package.sql'), 'utf8');
const planPath = () => MIGRATION.slice(MIGRATION.indexOf('-- 2. An Agent or Enterprise package'), MIGRATION.indexOf("-- 3. The host's oldest unused"));

test('the plan path publishes the listing as Silver, online until the plan period ends', () => {
  const step = planPath();
  assert.match(step, /paid_listing_until = null, listing_tier = 'silver'/);
  assert.match(step, /live_until = coalesce\(v_subscription\.current_period_end, now\(\) \+ interval '30 days'\)/);
  assert.match(step, /'listing_tier', 'silver'/, 'the answer says what the listing is');
  assert.doesNotMatch(step, /listing_tier = null/, 'a plan listing is no longer tierless');
});

test('a package listing is not eligible for the landing page, which takes Gold or no tier', () => {
  const landing = fs.readFileSync(path.join(__dirname, '..', '..', 'client', 'lib', 'landing', 'featuredSpaces.ts'), 'utf8');
  assert.match(landing, /listing_tier\.is\.null,listing_tier\.eq\.gold/,
    'Silver is left out, so publishing as Silver is what keeps a package listing off the landing page');
});

test('the plan path still honours the cap, and its refusal names the plan', () => {
  const step = planPath();
  assert.match(step, /v_limit := coalesce\(v_subscription\.listing_allowance_limit, nullif\(v_subscription\.features->>'max_active_listings', ''\)::integer\)/);
  assert.match(step, /if v_active_count >= v_limit then/);
  assert.match(step, /'code', 'LISTING_LIMIT_REACHED'/);
  assert.match(step, /format\('Your %s plan includes %s listings online[^']*',\s*coalesce\(v_subscription\.display_name, 'current'\), v_limit\)/);
  assert.match(step, /bp\.display_name/, 'the plan name comes from the plan row');
});

test('a running Silver or Gold term still wins, and a credit still publishes at its own tier', () => {
  const firstStep = MIGRATION.slice(MIGRATION.indexOf('-- 1. A paid term still running'), MIGRATION.indexOf('v_niche :='));
  assert.match(firstStep, /if v_listing\.paid_listing_until is not null and v_listing\.paid_listing_until > now\(\) then/);
  assert.match(firstStep, /live_until = v_listing\.paid_listing_until/);
  const creditStep = MIGRATION.slice(MIGRATION.indexOf("-- 3. The host's oldest unused"));
  assert.match(creditStep, /listing_tier = v_credit\.listing_tier, paid_listing_until = now\(\) \+ interval '30 days'/);
  assert.match(creditStep, /'code', 'LISTING_PAYMENT_REQUIRED'/);
});

test('the backfill gives the listings already online under a plan the same tier, and leaves running terms alone', () => {
  const backfill = MIGRATION.slice(MIGRATION.indexOf("update public.listings l set listing_tier = 'silver'"));
  assert.match(backfill, /l\.category in \('property', 'shop', 'office'\)/, 'no other niche has a tier');
  assert.match(backfill, /l\.listing_tier is null and l\.paid_listing_until is null/, 'a running Silver / Gold term is untouched');
  assert.match(backfill, /exists \(\s*select 1 from public\.host_subscriptions hs/, 'only the listings online under a plan');
  assert.match(backfill, /hs\.host_id = l\.host_id and hs\.status = 'active'/);
});

/** A fake listings table that records the filters and the update it is given. */
function fakeListings() {
  const calls = { picks: [], updates: [] };
  const table = () => {
    const entry = { filters: {}, or: undefined, update: null };
    const query = {
      select() { calls.picks.push(entry); return query; },
      update(values) { entry.update = values; calls.updates.push(entry); return query; },
      eq(column, value) { entry.filters[column] = value; return query; },
      in(column, value) { entry.filters[column] = value; return query; },
      is(column, value) { entry.filters[column] = value; return query; },
      or(value) { entry.or = value; return query; },
      order() { return query; },
      limit() { return query; },
      then(resolve) { return resolve({ data: [{ id: 'listing-1' }], error: null }); },
    };
    return query;
  };
  return { calls, db: { from: table } };
}

const PAID_AT = '2026-12-08T09:00:00.000Z';
const UNTIL = '2027-01-08T09:00:00.000Z';

test('a package takes on the host\'s listings whose term is over, as Silver, and never a term still running', async () => {
  for (const niche of ['property', 'shops_offices']) {
    const { calls, db } = fakeListings();
    await extendPlanListings(db, { hostId: 'host-1', niche, until: UNTIL, since: PAID_AT, limit: null });
    assert.equal(calls.updates.length, 1, niche);
    const [update] = calls.updates;
    assert.deepEqual(update.update, { live_until: UNTIL, live_since: PAID_AT, paid_listing_until: null, listing_tier: 'silver' }, niche);
    assert.equal(update.or, `paid_listing_until.is.null,paid_listing_until.lte."${PAID_AT}"`, 'only a term already over');
    assert.equal(update.filters.paid_listing_until, undefined, 'not just the listings with no term');
    assert.deepEqual(update.filters.category, niche === 'property' ? ['property'] : ['shop', 'office'], niche);
    assert.equal(update.filters.publication_state, 'published');
  }
});

test('Airbnb, Hotel and Venue plans are unchanged: no tier is written and no term is touched', async () => {
  for (const niche of ['airbnb', 'hotel', 'venue', 'legacy']) {
    const { calls, db } = fakeListings();
    await extendPlanListings(db, { hostId: 'host-1', niche, until: UNTIL, since: PAID_AT, limit: null });
    const [update] = calls.updates;
    assert.deepEqual(update.update, { live_until: UNTIL, live_since: PAID_AT }, niche);
    assert.equal(update.or, undefined, niche);
    assert.equal(update.filters.paid_listing_until, null, 'a listing with any term is left out');
  }
});

test('a capped package keeps only that many listings online, picked the same way', async () => {
  const { calls, db } = fakeListings();
  await extendPlanListings(db, { hostId: 'host-1', niche: 'property', until: UNTIL, since: PAID_AT, limit: 10 });
  assert.equal(calls.picks.length, 1, 'the listings that keep their place are picked first');
  assert.equal(calls.picks[0].filters.availability_status, 'available', 'a paused listing never takes a place');
  assert.deepEqual(calls.updates[0].filters.id, ['listing-1'], 'only the picked listings are extended');
});

test('nothing is written without a host, a covered category or a period end', async () => {
  for (const options of [{ hostId: '' }, { niche: 'unknown' }, { until: null }]) {
    const { calls, db } = fakeListings();
    await extendPlanListings(db, { hostId: 'host-1', niche: 'property', until: UNTIL, since: PAID_AT, ...options });
    assert.equal(calls.updates.length, 0, JSON.stringify(options));
  }
});
