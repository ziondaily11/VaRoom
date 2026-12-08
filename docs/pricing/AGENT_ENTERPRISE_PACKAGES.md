# Agent and Enterprise packages — Property and Shops & Offices

Investigation and pricing proposal, 2026-12-08. Decisions are still open; nothing here is built yet.

Today Property and Shops & Offices hosts pay per listing: Silver KES 1,000 or Gold KES 2,000 keeps one
listing live for 30 days. That works for a landlord with one or two spaces. It does not work for an agent
with 20 listings (KES 20,000–40,000 a month, paid 20–40 times, each with its own 30-day clock), and it
cannot serve a real-estate company that wants a hundred listings online.

This document covers: what exists in the code today, what blocks packages, what the market charges,
the packages and prices proposed, how Silver / Gold placement works once a host is on a plan, and where
hosts switch.

---

## 1. What exists today

### 1.1 Two billing shapes already in the code

| Shape | Niches | How it works |
| --- | --- | --- |
| Per listing (one-off) | `property`, `shops_offices` | A payment buys a credit (`billing_payments`, `payment_kind = 'listing'`, `listing_tier`). Publishing consumes the oldest credit and sets `listings.paid_listing_until = now() + 30 days`. M-Pesa or card. |
| Monthly plan | `airbnb`, `hotel`, `venue` (+ `legacy`) | `host_subscriptions` + Paystack plan codes. Listings stay online to `current_period_end`; `features.max_active_listings` caps how many are online. Card only — Paystack renews on cards. |

The monthly machinery is niche-keyed, not niche-specific: `billing_plans.niche`, `plansCovering`,
`categoriesCovered`, `planAllowance`, `extendPlanListings` and `activate_listing_with_entitlement` all
already accept `property` and `shops_offices`. **Agent and Enterprise plans are a new row in
`billing_plans` plus unblocking, not a new billing system.**

Critically, `activate_listing_with_entitlement` (migration `000078`) already checks, in order:

1. a paid term still running on the listing (`paid_listing_until > now()`);
2. **a monthly plan whose `billing_plans.niche` matches the listing's niche**, honouring `max_active_listings`;
3. the host's oldest unused Silver / Gold credit.

Step 2 was left in place for hosts who were on the old Property / Shops monthly plans when `000078`
switched those niches to Silver / Gold (it set those plans `active = false`). That is the path Agent and
Enterprise plans ride.

### 1.2 Where Silver / Gold is hard-coded

| Place | What it does | Needs changing |
| --- | --- | --- |
| `server/routes/billingRoutes.js:155` `/billing/plans` | For `property` / `shops_offices` it returns `listingTierPlans(niche)` and **never reads `billing_plans`** | Yes — must return packages too |
| `server/routes/billingRoutes.js:22` `VALID_PLAN_IDS` | Allowlist for `/billing/checkout`; has no property / shops ids | Yes |
| `server/routes/billingRoutes.js` entitlements, `videoListings` | Hard-codes `{ limit: 0, used: 0 }` whenever the niche sells per listing | Yes, if packages include video |
| `server/routes/billingRoutes.js` entitlements, property / shops cap branch | Returns `{allowed, limit, activeCount, reason}` **without `planId`** | Yes — see bug 2.1 |
| `server/lib/listingTiers.js` | `LISTING_TIER_NICHES = {property, shops_offices}` drives the short-circuits above | Keep, but it must stop meaning "no plans here" |
| `client/lib/billing/pricing.ts:76` `NICHE_PLAN_CARDS` | `property` and `shops_offices` map to `LISTING_TIER_CARDS` | Yes |
| `client/lib/billing/pricing.ts:110` `cardsForNiche` | Same for `property`, `shop`, `office` | Yes |
| `client/lib/billing/pricing.ts:146` `applyPlans` | Matches server plans to cards by niche; unknown ids are dropped | Yes (new cards) |
| `client/pages/list.tsx:936` | `isPaidNiche(category) ? LISTING_TIER_CARDS : …` — a property host always sees Silver / Gold | Yes |
| `client/pages/list.tsx:277` `videoNote` | "Video tours come with Airbnb, Hotel and Venue plans" | Copy change if packages include video |
| `client/components/listings/RenewListing.tsx:58` | Bring-back-online always offers `LISTING_TIER_CARDS` | Yes |
| `client/lib/billing/hostBilling.ts:189` `planSummary` | When `listingTiers` is true it shows the "Silver & Gold" card and ignores a subscription | Yes |
| `server/migrations/…000053` `billing_plans_id_check` | Plan ids are a fixed `check` list | Yes — new migration |

### 1.3 Placement today

- **Marketplace**: `listings.tier_rank` is `generated always as (case when listing_tier = 'gold' then 1 else 0 end)`.
  Queries order `tier_rank desc, live_since desc` (`client/lib/marketplace/marketplace.ts:397`, and the same
  tie-break client-side at `:244`).
- **Landing page**: `client/lib/landing/featuredSpaces.ts:201` filters `listing_tier.is.null OR listing_tier.eq.gold`.
- **Plan-published listings have `listing_tier = null`** (step 2 of the activation function sets it null).
  So a plan listing today ranks level with Silver in Marketplace **but is landing-page eligible**, which Silver
  is not. That inconsistency has to be resolved before packages ship (§5).
- Discover treats Silver and Gold the same and sorts on `live_since`.

### 1.4 Other facts that shape the packages

- **Teams already exist and are uncapped**: `host_team_members` with `manager` / `messaging` / `finance`
  roles, 1–3 roles each, no seat limit, and `actAsHost` lets a Finance member run billing for the company.
  Enterprise does not need new seat machinery — and seats must not become a paywall, since small hosts have
  them today.
- **Admin can already grant a plan**: `server/lib/adminMoney.js` `giveFreePlan` writes a `comp`
  `host_subscriptions` row with a period end and calls `extendPlanListings`. `plansFor` only offers *active
  plans of the host's niche*, so the moment Agent / Enterprise rows exist and are active, admins can grant
  them. That is the invoice / bank-transfer path for Enterprise.
- **Elie** is 300 host actions a month (`server/lib/elieHost.js`). Property and Shops hosts have no access to
  it at all today, because they have no plan.
- **Verification** (`docs/host-verification`) is free and separate. It must stay that way: a package must not
  sell the verified seal.
- **No yearly billing anywhere** — every plan is monthly, there is no annual price column and no yearly toggle.

---

## 2. Gaps and bugs found during the investigation

1. **A property / shops host at their plan cap gets a dead end.** `/billing/entitlements` omits `planId` in
   the property / shops cap branch, and `fetchListingEntitlement` only returns `limitReached` when `planId` is
   present. So the wizard never shows the "Upgrade to list more" overlay for these niches; publishing just
   fails with `LISTING_LIMIT_REACHED` from the database. Must be fixed before any capped package ships.
2. **A plan does not adopt listings whose paid term has already expired.** `extendPlanListings` only touches
   listings with `paid_listing_until is null`. An agent who buys a package while three listings sit expired
   has to republish each one by hand. Those listings should be adopted by the plan (or a job should adopt them).
3. **`videoListings` is forced to zero for these niches**, so a package that includes video needs that branch
   replaced by the real `videoListingAllowance` call.
4. **Marketplace has no per-host diversity rule.** One agency with 40 Gold listings would own the top of the
   Marketplace. This is the main product risk of packages and needs a cap (§5).
5. **`giveFreePlan` notifies the host "VaRoom has given you the X plan free"** — wrong wording for an invoiced
   Enterprise plan. Needs an invoiced variant.
6. **One live subscription per host** (`host_subscriptions_one_live_per_host_idx`). Fine, but it means a host
   cannot hold an Agent plan and an unrelated plan at once; upgrades must go through the existing
   `cancelReplacedSubscription` path.

---

## 3. What the market charges

All figures are what the sources below state; Kenyan portals quote agency rates privately, so the agency
numbers are ranges from rate cards and third-party summaries rather than live prices.

### 3.1 Kenya — per-listing (the direct comparison with Silver / Gold)

| Portal | Product | Price (KES) | Term |
| --- | --- | --- | --- |
| BuyRentKenya | Silver Listing | 1,500 | 30 days |
| BuyRentKenya | Silver Boost (above Silver) | 4,000 | per listing |
| BuyRentKenya | Gold Priority (above Silver Boost, large photos, bigger card) | 8,000 | per listing |
| BuyRentKenya | Top Listing (top tier) | 20,000 | per listing |
| **VaRoom** | **Silver / Gold** | **1,000 / 2,000** | **30 days** |

VaRoom's per-listing prices sit 33–75% below BuyRentKenya's. That is the position to keep: the packages
should undercut BuyRentKenya's agency rates while charging real money.

### 3.2 Kenya — agency and agent subscriptions

| Provider | What it is | Price (KES / month unless noted) |
| --- | --- | --- |
| BuyRentKenya | Agencies and developers: "list on a subscription, not per property"; the sales team quotes a discounted package against the portfolio — no public price | quote only |
| BuyRentKenya rate card (2024, third-party summary) | Basic / Optimum / Premium by listing count, 30- or 60-day exposure, boost credits, VAT included | 5,000 – 110,000 |
| BuyRentKenya rate card (Q2 2019, third-party summary) | Tiers by listing count; add-ons: gold listing 10,000, premium logo banner 27,000; 3-month minimum on some products | 2,200 – 17,500 |
| BuyRentKenya (2013 press) | Silver 15 listings; Gold unlimited | 6,500 / 9,500 |
| HouseHunt Kenya | Free standard listings; Starter / Pro paid plans; land listing 25,000 per 6 months | 10,000 / 15,000 |
| Hutyangu | Starter 3 listings / Professional 15 listings / top tier | 999 / 1,999 / 2,999 |
| Pangoni (agency software, not a portal) | Agents Starter→Elite; Agencies Starter→Pro; Enterprise from 30,000 | 1,200–6,000; 4,500–12,000 |
| EzRent (rental management) | Growth; Pro "for agencies & estates", unlimited units | 7,500; 15,000 |

### 3.3 Regional structure to copy

- **Property24 (South Africa)** bills sale listings **per office per month in volume bands** (1–10, 11–300,
  300+), sells its agency website as a separate R999/month product, and had to add a cheaper package for small
  independent agencies after a Competition Commission ruling. Volume bands per office is the standard
  agency-portal shape.
- Platforms that take guest payment charge commission (Airbnb 15.5% host fee for Kenyan hosts from
  2026-09-15, Booking.com 10–25%); platforms that only pass leads charge flat fees. VaRoom passes leads, so
  flat packages are right — see `docs/pricing/NICHE_PRICING_STRATEGY.md` for the commission discussion.

### 3.4 What this says about price

- Agents will not pay per-listing prices 20 times over. BuyRentKenya solved it with quote-based agency
  subscriptions; nobody in Kenya publishes a clean self-serve agent package. **A published, self-serve price
  is itself the differentiator.**
- The ceiling is BuyRentKenya's band (5,000–110,000). The floor is the per-listing revenue the package
  replaces, so every package must be cheaper per listing than Silver (KES 1,000) but worth more in total than
  the listings that host would realistically have paid for one by one.
- Hutyangu at 1,999 for 15 listings is the cheap end of the market. VaRoom should not match it: it would price
  below Silver's per-listing yield and train agents to expect KES 130 a listing.

---

## 4. Proposed packages

Two families, both monthly, both for `property` and `shops_offices`, both "listings stay online while the plan
is paid" (the Airbnb / Hotel / Venue rule), so no new billing concepts.

### 4.1 Agent — premium packages, self-serve

| Plan | id | KES / month | Listings online | Gold slots | Video on | Per listing | Also |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Agent Starter | `agent_starter` | 6,000 | 10 | 3 | 3 | 600 | Analytics, calendar, all core tools |
| Agent | `agent_pro` | 12,000 | 20 | 6 | 8 | 600 | + Elie (300 actions), shown to clients searching the niche |
| Agent Elite | `agent_elite` | 32,000 | 60 | 20 | 25 | 533 | + Marketplace and Discover showcase, landing-page eligibility on Gold slots |

Agreed 2026-12-08. Why these numbers:

- **Entry at 10 listings, not 5.** Pay-as-you-list stays the right answer for a landlord with one to four
  spaces, so the package does not cannibalise it. Break-even on Agent Starter is 6 Silver listings.
- **A premium position, not a cheap one: 40% off Silver, sliding to 47% off at the top.** Per-listing yield
  stays high (600 / 600 / 533 against Silver's 1,000), which protects the per-listing revenue the packages
  replace. Hutyangu's KES 1,999 for 15 listings is deliberately not matched.
- **Agent Starter and Agent share the same 600 per listing**, so the entry tier is a doorway, not a discount:
  an agent with 8–12 listings has something to buy, and growing past 10 listings costs no more per listing.
- **Agent Elite at 32,000 lands mid-band against BuyRentKenya's 5,000–110,000** while giving 60 listings —
  more than BuyRentKenya's 2019 top tier gave for 17,500.
- Gold slots are capped at **one third of the listings** in every tier (§5).

### 4.2 Enterprise — real-estate companies and developers

| Plan | id | KES / month | Listings online | Gold slots | Per listing | Also |
| --- | --- | --- | --- | --- | --- | --- |
| Enterprise | `enterprise` | 50,000 | 150 | 40 | 333 | Video on all, Elie, team seats, bulk listing import, named contact |
| Enterprise Max | `enterprise_max` | from 90,000, quoted | 400 (soft, by agreement) | 100 | ~225 | + listing feed / API import, priority support, agreed response times |

- **Invoice, not card** (agreed 2026-12-08). A KES 50,000–90,000 monthly card charge fails often on Kenyan
  cards, and companies want a pro-forma invoice. Both Enterprise tiers show **"Talk to us"** on the pricing
  page → invoice → an admin grants the plan with `adminMoney.giveFreePlan` (which already sets a period end
  and keeps listings online). The grant notification's "VaRoom has given you the X plan free" wording must
  get an invoiced variant before this goes live (gap 2.5). There is no card checkout for Enterprise.
- **Enterprise Max stays quoted**, like BuyRentKenya's agency tier. Publishing "from 90,000" anchors it
  without committing to a cap we have not tested.
- **Seats are not metered.** Teams are uncapped today for everyone; Enterprise sells volume, visibility and
  support, not seats.

### 4.3 Deliberately not in the packages

- **The verified badge.** Verification is free and evidence-based; selling it would destroy its meaning.
- **A booking commission.** Guests still pay hosts off-platform, so there is nothing to take a cut of
  (`docs/pricing/NICHE_PRICING_STRATEGY.md`).
- **Annual billing.** Worth doing — 10 months for 12 is the usual Kenyan agency sweetener and would help cash
  and retention — but it needs an annual price per plan, Paystack annual plan codes and a yearly toggle the
  pricing page has never had. Separate phase.

---

## 5. Silver / Gold once a host is on a package

This is the decision the packages hang on. Four ways to handle it:

| Option | What it means | Verdict |
| --- | --- | --- |
| **A. Every plan listing becomes Gold** | Simplest; plan hosts pay much more per month | **No.** One agency with 60 Gold listings owns the top of the Marketplace, and the individual who paid KES 2,000 for Gold gets buried. It also kills the Gold upsell. |
| **B. Plan listings are Silver, with a Gold quota the host assigns** | Each plan includes N Gold slots; the host picks which listings use them and can move them | **Agreed 2026-12-08.** Keeps Gold scarce and meaningful, gives every tier an upgrade reason, and matches how BuyRentKenya sells "gold listing" as a product on top of a subscription. |
| C. Ranking by plan tier (low tiers Silver, top tier all Gold) | Fewer moving parts than B | Same flooding problem at the top tier, and nothing to sell between tiers. |
| D. Monthly Gold boost credits | Flexible | A second currency on top of credits and plans; more machinery than B for the same effect. |

### Agreed behaviour (Option B, agreed 2026-12-08)

1. `billing_plans.features.gold_listings` holds the quota (3 / 6 / 20 / 40 / 100 above). The cap stays at or
   below **one third of `max_active_listings`** in every tier, so the Gold band cannot be swamped.
2. Publishing under a plan sets `listings.listing_tier = 'silver'` instead of `null`. This fixes the current
   inconsistency in one stroke: `tier_rank` already ranks it with Silver, and the landing-page filter
   (`listing_tier is null or = 'gold'`) correctly stops treating plan listings as eligible.
3. A host assigns a Gold slot from the listing's ⋮ menu. A server endpoint flips `listing_tier` to `gold` if
   the host's used slots are below the quota, and back to `silver` to free one. Only the server may write
   `listing_tier` already (`varoom_guard_listing_publication_state`), so no policy change is needed.
4. On downgrade, Gold slots above the new quota drop back to Silver, newest first — the same rule
   `extendPlanListings` uses for listings above a cap.
5. **Marketplace diversity cap**: at most 3 listings from one host in the first page of Marketplace results
   when no search term or category filter is applied. Without this, packages make the Marketplace worse for
   clients, which costs more than the packages earn.

Hosts keep any unused Silver / Gold credits when they subscribe; activation prefers the plan (step 2) and the
credits stay banked for later (step 3). That should be said on the pricing page.

---

## 6. Where hosts switch to a package

- **`/pricing`** (the page the question is about): add a segmented control above the cards —
  **Pay per listing** | **Packages**. "Pay per listing" is the current Silver / Gold pair, unchanged and still
  the default. "Packages" shows Agent Starter / Agent / Agent Elite plus an **Enterprise** card whose button
  is "Talk to us" (to `/support` with the subject filled in) rather than a checkout. This preserves the
  existing card layout and metallic Silver / Gold styling instead of cramming six cards into one row.
- **Settings → Plans & Billing**: `planSummary` must show the active package (name, price, renewal date,
  listings used of the cap, Gold slots used) instead of the "Silver & Gold" card, with the existing upgrade
  button pointing at `/pricing`.
- **The listing wizard**: a host at their cap gets the existing "Upgrade to list more" overlay with the
  package cards (needs bug 2.1 fixed). A host on no plan still gets Silver / Gold first, with a line pointing
  at packages.
- **Bring back online** (`RenewListing`): for a host on a package, the listing should simply go back online
  under the plan, not ask for Silver or Gold.
- **Host Home / Properties**: the ⋮ menu gains "Make this a Gold listing" / "Use Silver" when the host has a
  package with Gold slots.

---

## 7. Implementation plan (for after these decisions are agreed)

Four stages, each testable on its own. No stage removes an existing feature.

**Stage 1 — Plans exist, server side. Shipped in PR #904; migration not yet applied.** Migration: extend `billing_plans_id_check`; insert the five plans with
`niche`, `monthly_amount_minor`, `features` (`max_active_listings`, `gold_listings`, `video_listings`, `elie`,
`analytics`), `paystack_plan_env` per plan; `active = true`. Unblock `/billing/plans` (return the tier plans
**and** the niche's active plans), add the ids to `VALID_PLAN_IDS`, replace the forced-zero `videoListings`
branch, and add the missing `planId` to the cap branch (bug 2.1). Paystack plan codes in env vars, as the
other niches do.
Files: new `server/migrations/…_agent_enterprise_plans.sql`, `server/routes/billingRoutes.js`,
`server/lib/listingTiers.js`, `server/lib/videoEntitlement.js` (check only).

Stage 1 also had to change `videoEntitlement.js`, which the list below called "check only":
`canUploadPropertyVideo` refused `property`, `shop` and `office` before reading any plan, and lifting
that alone would have let a legacy `growth` / `pro` plan put video on a property listing. Video on a
photo-only category now needs a plan whose niche covers that category (`plansCovering`). It also fixed
`/billing/entitlements` reading `entitlements.listingLimit`, which `getHostEntitlements` does not
return, so the cap of a Property or Shops plan was never reported at all (bug 2.1's twin).

**Stage 2 — Publishing under a package.** Replace `activate_listing_with_entitlement` step 2 so plan listings
get `listing_tier = 'silver'` and respect `max_active_listings`; teach `extendPlanListings` to adopt listings
whose paid term has expired (bug 2.2).
Files: new migration, `server/lib/listingLive.js`.

**Stage 3 — Pricing, settings and wizard UI.** `NICHE_PLAN_CARDS` / `cardsForNiche` / `applyPlans` gain the
new cards; the `/pricing` segmented control; `planSummary`; the wizard's `choiceCards` and `videoNote`;
`RenewListing`.
Files: `client/lib/billing/pricing.ts`, `client/pages/pricing.tsx`, `client/components/pricing/PlanCards.tsx`,
`client/lib/billing/hostBilling.ts`, `client/components/settings/PlansSection.tsx`, `client/pages/list.tsx`,
`client/components/listings/RenewListing.tsx`.

**Stage 4 — Gold slots and Marketplace fairness.** The endpoint and ⋮ menu entry for assigning a Gold slot,
quota enforcement, downgrade demotion, and the per-host diversity cap in Marketplace.
Files: `server/routes/listingRoutes.js`, `client/components/listings/HostListingMenu.tsx`,
`client/lib/marketplace/marketplace.ts`.

### Risks

| Risk | Mitigation |
| --- | --- |
| Per-listing revenue falls as agents move to packages | Entry tier at 10 listings; break-even at 5 Silver listings; watch revenue per host for a month before pricing the next tier |
| Agency listings flood the Marketplace | Gold quota capped at a third of the listings, plus the per-host diversity cap (§5.5) |
| Enterprise card payments fail at 45,000+ | Invoice path through the existing admin grant; card optional |
| Existing Silver / Gold hosts see something change | Pay per listing stays the default view and the default behaviour; nothing about their flow changes |
| A plan lapsing takes many listings offline at once | Already how Airbnb / Hotel / Venue behave; warn before the period ends (`calendarReminders`-style notification) |
| Gold loses meaning | Gold stays scarce by quota, and plan listings start as Silver |

---

## 8. Decisions

Agreed 2026-12-08:

1. **Prices and volumes**: Agent Starter 6,000 / 10 listings, Agent 12,000 / 20, Agent Elite 32,000 / 60,
   Enterprise 50,000 / 150, Enterprise Max from 90,000 quoted.
2. **Gold placement: Option B** — plan listings publish as Silver, each plan carries an assignable Gold quota.
3. **Enterprise is invoiced**, "Talk to us" on the pricing page, granted by an admin. No card checkout.
4. **The same packages and prices for both niches**, Property and Shops & Offices. Billing is keyed per niche,
   so they can be split later without a schema change.

Still open, and not blocking Stage 1:

5. **Does Agent Starter include Elie?** Proposed: no — Elie starts at Agent (12,000).
6. **Annual billing** (10 months for 12). Proposed: a later phase; it needs an annual price per plan,
   Paystack annual plan codes and a yearly toggle the pricing page has never had.

## Sources

- [BuyRentKenya — list your property](https://www.buyrentkenya.com/list-privately) (Silver 1,500, Silver Boost 4,000, Gold Priority 8,000, Top Listing 20,000; agencies and developers on quoted subscriptions)
- [BuyRentKenya rate card 2024 — third-party summary](https://www.scribd.com/document/820257815/BuyRentKenya-Rate-Card-2024) (Basic / Optimum / Premium, KSh 5,000–110,000)
- [BuyRentKenya overview — Liners](https://liners.com/buyrentkenya) (plans, 30/60-day exposure, boost credits, VAT included)
- [How we made it in Africa — BuyRentKenya](https://www.howwemadeitinafrica.com/kenyan-property-website-gained-success-by-being-ahead-of-the-game/30374/) (historic silver 6,500 / gold 9,500)
- [HouseHunt Kenya — fees](https://www.househuntkenya.com/faq/where-do-real-estate-agents-list-properties-with-no-fees-in-kenya)
- [Hutyangu — pricing](https://www.hutyangu.com/pricing)
- [Pangoni — software cost in Kenya](https://pangoni.io/blog/guides/how-much-property-management-software-costs-kenya)
- [EzRent](https://www.ezrent.co.ke/)
- [Property24 — rate card](https://www.property24.com/products/rate-card) and [agency websites](https://www.property24.com/products/agency-websites)
- [Property Professional — portal changes](https://propertyprofessional.co.za/2023/08/07/agents-stand-to-benefit-from-changes-coming-to-property-24-and-private-property/)
- [Estate agent commission in Kenya](https://goldstay.co.ke/insights/estate-agent-commission-kenya-explained) and [Realtor Kenya](https://www.realtorkenya.com/blog/real-estate-agent-commission-and-fees-in-kenya)
