const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// The Agent and Enterprise packages on /pricing, in Settings and in the
// listing wizard: Property and Shops & Offices hosts can switch from paying
// per listing to a monthly package, and Enterprise is invoiced.

const root = path.join(__dirname, '..');
const pricing = loadTs(path.join(root, 'lib', 'billing', 'pricing.ts'));
const hostBilling = () => loadTs(path.join(root, 'lib', 'billing', 'hostBilling.ts'));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
/** The plans the server sends a Property or Shops host: Silver and Gold, then the packages cheapest first. */
const serverPlans = (niche, prefix) => [
  { id: 'silver', display_name: 'Silver', monthly_amount_minor: 100000, billing_interval: 'one_time', niche },
  { id: 'gold', display_name: 'Gold', monthly_amount_minor: 200000, billing_interval: 'one_time', niche },
  { id: `${prefix}_agent_starter`, display_name: 'Agent Starter', monthly_amount_minor: 600000, niche },
  { id: `${prefix}_agent`, display_name: 'Agent', monthly_amount_minor: 1200000, niche },
  { id: `${prefix}_agent_elite`, display_name: 'Agent Elite', monthly_amount_minor: 3200000, niche },
  { id: `${prefix}_enterprise`, display_name: 'Enterprise', monthly_amount_minor: 5000000, niche },
  { id: `${prefix}_enterprise_max`, display_name: 'Enterprise Max', monthly_amount_minor: 9000000, niche },
];

test('both niches get the same packages at the same prices, cheapest first, after Silver and Gold', () => {
  for (const [niche, prefix] of [['property', 'property'], ['shops_offices', 'shops']]) {
    const cards = pricing.applyPlans(pricing.DEFAULT_PLAN_CARDS, serverPlans(niche, prefix));
    assert.deepEqual(cards.map((card) => [card.id, card.name, card.monthly]), [
      ['silver', 'Silver', 1000],
      ['gold', 'Gold', 2000],
      [`${prefix}_agent_starter`, 'Agent Starter', 6000],
      [`${prefix}_agent`, 'Agent', 12000],
      [`${prefix}_agent_elite`, 'Agent Elite', 32000],
      [`${prefix}_enterprise`, 'Enterprise', 50000],
    ], niche);
    // Enterprise Max is agreed with the host, so it has no card of its own; the Enterprise card names it.
    assert.ok(cards.every((card) => !/enterprise_max/.test(card.id)), 'Enterprise Max is not a card');
    assert.ok(cards[5].features.some((feature) => /Enterprise Max, from KSh 90,000/.test(feature)));
  }
  const property = pricing.PACKAGE_CARDS.property;
  const shops = pricing.PACKAGE_CARDS.shops_offices;
  assert.deepEqual(property.map((card) => [card.name, card.monthly, card.features]), shops.map((card) => [card.name, card.monthly, card.features]),
    'the same packages at the same prices in both niches');
});

test('a package is cheaper per listing than Silver, and includes Gold for at most a third of its listings', () => {
  const listings = { 'Agent Starter': 10, Agent: 20, 'Agent Elite': 60, Enterprise: 150 };
  const gold = { 'Agent Starter': 3, Agent: 6, 'Agent Elite': 20, Enterprise: 40 };
  for (const card of pricing.PACKAGE_CARDS.property) {
    const cap = listings[card.name];
    assert.ok(card.features.includes(`${cap} listings online`), card.name);
    assert.ok(card.features.includes(`${gold[card.name]} Gold listings to place as you like`), `${card.name} Gold`);
    assert.ok(gold[card.name] <= cap / 3, `${card.name}: Gold stays scarce`);
    assert.ok(card.monthly / cap < pricing.LISTING_TIER_CARDS[0].monthly, `${card.name}: cheaper per listing than Silver`);
    assert.ok(card.features.includes(pricing.CALENDAR_FEATURE), `${card.name}: the calendar comes with every plan`);
    assert.equal(card.perListing, undefined, 'a package is monthly');
  }
  // Elie comes with Agent and above, not with the entry package.
  assert.ok(!pricing.PACKAGE_CARDS.property[0].features.includes(pricing.ELIE_FEATURE));
  assert.ok(pricing.PACKAGE_CARDS.property.slice(1).every((card) => card.features.includes(pricing.ELIE_FEATURE)));
});

test('Enterprise is invoiced: "Talk to us" asks the VaRoom team, and nothing else is quoted', () => {
  const quoted = pricing.PACKAGE_CARDS.property.filter((card) => card.quoted);
  assert.deepEqual(quoted.map((card) => [card.id, card.cta]), [['property_enterprise', 'Talk to us']]);
  assert.ok(quoted[0].features.some((feature) => /Invoiced by VaRoom, not charged to a card/.test(feature)));
  assert.equal(pricing.ENTERPRISE_HELP, '/support?ask=enterprise');
  // Only the Agent packages have a Paystack plan code, so only they can be checked out (server VALID_PLAN_IDS).
  const billingRoutes = fs.readFileSync(path.join(root, '..', 'server', 'routes', 'billingRoutes.js'), 'utf8');
  const valid = billingRoutes.slice(billingRoutes.indexOf('VALID_PLAN_IDS'), billingRoutes.indexOf('VALID_PLAN_IDS') + 900);
  assert.ok(valid.includes("'property_agent_elite'") && valid.includes("'shops_agent_starter'"), 'the Agent packages can be paid for');
  assert.ok(!/enterprise/.test(valid), 'Enterprise is never checked out');
});

test('/pricing shows one way to pay at a time, and the other niches get no switch', () => {
  const page = read('pages', 'pricing.tsx');
  const both = pricing.applyPlans(pricing.DEFAULT_PLAN_CARDS, serverPlans('property', 'property'));
  const groups = pricing.splitPlanCards(both);
  assert.deepEqual(groups.perListing.map((card) => card.id), ['silver', 'gold']);
  assert.deepEqual(groups.packages.map((card) => card.name), ['Agent Starter', 'Agent', 'Agent Elite', 'Enterprise']);
  // Airbnb, Hotel and Venue have packages only: nothing to choose between, so no switch.
  const airbnb = pricing.applyPlans(pricing.DEFAULT_PLAN_CARDS, [{ id: 'airbnb_pro', display_name: 'Pro', monthly_amount_minor: 350000, niche: 'airbnb' }]);
  assert.deepEqual(pricing.splitPlanCards(airbnb).perListing, []);
  assert.deepEqual(pricing.splitPlanCards(null), { perListing: [], packages: [] }, 'nothing while the plans load');

  assert.match(page, /const bothWays = groups\.perListing\.length > 0 && groups\.packages\.length > 0;/);
  assert.match(page, /\{bothWays && \(\s*<div className="pricing-switch" role="tablist"/, 'the switch appears only where both ways are sold');
  assert.ok(page.includes("[['per-listing', 'Pay per listing'], ['packages', 'Packages']]"));
  assert.match(page, /if \(currentId && splitPlanCards\(cards\)\.packages\.some\(\(card\) => card\.id === currentId\)\) setView\('packages'\);/,
    'a host already on a package opens on it');
  assert.match(page, /aria-selected=\{view === value\}/);
  const styles = read('components', 'pricing', 'pricingStyles.ts');
  assert.match(styles, /\.pricing-page \.pricing-switch button\[aria-selected="true"\]\{ background:var\(--ink\); color:var\(--paper\); \}/);
  // Silver and Gold keep the metal, their layout and the per-listing wording.
  assert.equal(pricing.LISTING_TIER_CARDS.length, 2);
  assert.match(styles, /\.plan\[data-plan="gold"\] \.plan-head\{ color:#241a03;/);
});

test('Settings shows a package, its Gold listings and the way up; the top package has none', () => {
  const hb = hostBilling();
  const summary = (planId, features, status = 'active') => hb.planSummary({
    entitlements: {
      active: true,
      planId,
      subscription: {
        plan_id: planId, status, niche: 'property', current_period_end: '2027-01-08T00:00:00Z', listing_allowance_limit: null,
        billing_plans: { id: planId, display_name: 'Agent Elite', features },
      },
      canCreateAnotherListing: { allowed: true, limit: features.max_active_listings, activeCount: 7, reason: null },
    },
    payments: [],
    paymentMethod: null,
  });
  const elite = summary('property_agent_elite', { max_active_listings: 60, gold_listings: 20 });
  assert.equal(elite.kind, 'plan');
  assert.equal(elite.name, 'Agent Elite');
  assert.match(elite.line, /^Renews on 8 Jan 2027\. Includes 20 Gold listings to place as you like\.$/);
  assert.equal(elite.canUpgrade, true);
  assert.equal(summary('property_enterprise_max', { max_active_listings: 400, gold_listings: 100 }).canUpgrade, false);
  // A plan with no Gold quota (the older monthly plans) says nothing about Gold.
  assert.match(summary('property_premium', { max_active_listings: 20 }).line, /^Renews on 8 Jan 2027\.$/);
  // The listings card counts the plan's listings against its cap, as it does for every plan.
  assert.deepEqual({ ...hb.listingAllowance({ entitlements: { active: true, canCreateAnotherListing: { limit: 60, activeCount: 7 } } }) },
    { limit: 60, active: 7, remaining: 53, percent: 12 });
});

test('the wizard: a package pays for video, offers the packages at the cap, and points at them otherwise', () => {
  const page = read('pages', 'list.tsx');
  // Video follows the allowance the server reports in every niche: Silver and
  // Gold include none, a package includes some (server/lib/videoEntitlement.js).
  assert.match(page, /const videoNote = !videoAllowance\.limit/);
  assert.ok(page.includes("'Silver and Gold listings use photos. Video comes with the Agent and Enterprise packages.'"));
  assert.doesNotMatch(page, /Video tours come with Airbnb, Hotel and Venue plans/, 'a package in these niches includes video now');
  // At the cap: that package and the ones above it, the current one marked.
  assert.deepEqual(pricing.upgradeCards(pricing.packageCardsFor('property'), 'property_agent').map((card) => card.name),
    ['Agent', 'Agent Elite', 'Enterprise']);
  assert.deepEqual(pricing.packageCardsFor('shop').map((card) => card.id), pricing.PACKAGE_CARDS.shops_offices.map((card) => card.id));
  assert.deepEqual(pricing.packageCardsFor('office'), pricing.PACKAGE_CARDS.shops_offices);
  for (const category of ['airbnb', 'hotel', 'venue', null, undefined]) assert.deepEqual(pricing.packageCardsFor(category), [], String(category));
  // A host paying per listing is told the packages exist, without leaving the wizard to find out.
  assert.match(page, /Listing many spaces\? The <Link href="\/pricing">Agent and Enterprise packages<\/Link> put 10 to 150 listings online/);
  assert.match(read('components', 'listWizard', 'ListingTierChoice.tsx'), /\{note && <p className="tier-choice-note">\{note\}<\/p>\}/);
});

test('"Talk to us" lands on Help & Support with the enquiry already open and titled', () => {
  const support = read('pages', 'support.tsx');
  assert.match(support, /const enterprise = router\.isReady && router\.query\.ask === 'enterprise';/);
  assert.match(support, /useEffect\(\(\) => \{ if \(enterprise\) setFlow\('ticket'\); \}, \[enterprise\]\);/);
  assert.match(support, /initialSubject=\{enterprise && flow === 'ticket' \? 'Enterprise package enquiry' : ''\}/);
  const dialog = read('components', 'support', 'SupportDialog.tsx');
  assert.match(dialog, /initialSubject = '',/);
  assert.match(dialog, /useState\(initialSubject\)/);
  assert.match(dialog, /setSubject\(initialSubject\);/, 'the subject is there when the form resets too');
  assert.match(dialog, /\}, \[flow, initialSubject\]\);/);
});

test('bringing a listing back online under a package needs no payment', () => {
  // Publishing and relisting go through activate_listing_with_entitlement: a
  // running package publishes the listing itself (as Silver), so the server
  // never answers LISTING_PAYMENT_REQUIRED and Silver / Gold is never asked for.
  const menu = read('components', 'listings', 'HostListingMenu.tsx');
  assert.match(menu, /const needsPayment = \(code: string \| null\) => code === PAYMENT_REQUIRED && paysPerListing\(listing\);/);
  assert.match(menu, /if \(needsPayment\(result\.code\)\) setRenewal\(/);
  const migration = fs.readFileSync(path.join(root, '..', 'server', 'migrations', '20261208_000119_publish_under_a_package.sql'), 'utf8');
  const planPath = migration.slice(migration.indexOf('-- 2. An Agent or Enterprise package'), migration.indexOf("-- 3. The host's oldest unused"));
  assert.match(planPath, /listing_tier = 'silver'/);
  assert.doesNotMatch(planPath, /LISTING_PAYMENT_REQUIRED/);
  // At the cap it says so instead, and the menu shows that message.
  assert.match(planPath, /'code', 'LISTING_LIMIT_REACHED'/);
  assert.match(menu, /else if \(result\.error\) notify\(result\.error\);/);
});
