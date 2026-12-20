# Stays and Properties: the Marketplace in two

Plan written 2026-12-18. Stage 1 (#915) and Stages 2–3 (#916) are merged; Stage 4 is in PR #917. See "What changed while building" below.

## In short

VaRoom offers two different kinds of place. Some are **booked by the night, day
or hour**: Airbnbs, hotels and event venues. Others are **rented by the month,
bought or leased**: homes, offices and shops. Today one Marketplace shows all of
them together, so someone looking for an Airbnb scrolls past offices and houses
for sale.

This plan gives each kind its own place:

- **Stays** at `varoom.co.ke/stays`: Airbnbs, Hotels, Event venues.
- **Properties** at `varoom.co.ke/properties`: Buy, Rent, Offices, Shops.

Each one is its own item in the sidebar, in place of Marketplace. One side
opens by default, and one tap opens the other. A client's onboarding picks
decide which side opens first.

Only browsing is split. Chats, bookings, notifications, settings and the
account stay shared: **two shop windows, one account.**

## What was decided (2026-12-18)

| Question | Decision |
|---|---|
| Where the split shows | Two sidebar items, **Stays** and **Properties**, in place of **Marketplace** |
| Addresses | `varoom.co.ke/stays` and `varoom.co.ke/properties`, on the one site |
| Subdomains | Not as separate sites (next section). They can still point to these addresses later |
| Which side opens | A default side opens. A switch opens the other one |
| First guess for a client | The majority of their onboarding picks |

Five smaller decisions (D1–D5) are listed at the end. All five went with the
recommendation.

## Why not subdomains

`stays.varoom.co.ke` and `property.varoom.co.ke` would be two separate sites
as far as the browser is concerned. The browser keeps each site's saved data
apart, so:

- **Sign-in would not carry over.** The Supabase session and the linked
  accounts are kept in the site's own browser storage. Signed in on Stays
  would mean signed out on Properties.
- **Every switch would reload everything.** The sidebar, the chat cache and
  every list would start cold. CLAUDE.md §4 and §5 say navigation must not
  rebuild the app.
- **Google sign-in** would need each subdomain registered with Supabase and
  Google.
- **Safety checks would need loosening.** `client/lib/safeRedirect.ts` refuses
  to send people to another site on purpose.
- **Search engines** treat subdomains as separate sites, so a young domain's
  ranking would be split three ways.

Two addresses on one site avoid all of this. If short addresses are wanted for
posters and ads, `stays.varoom.co.ke` can simply **redirect** to
`varoom.co.ke/stays`. That is one line in `client/vercel.json` (the same way
`www` already redirects) plus a DNS record. See "Later".

## Why this is mostly a page change

The code already draws the line in exactly this place:

| Already in the code | Stays side | Properties side |
|---|---|---|
| Listing form groups (`client/lib/listWizard/formState.ts`) | `SHORT_STAY`: airbnb, hotel, venue | `LONG_TERM`: property, office, shop |
| Card button (`client/lib/listings/listingAction.ts`) | Book, Reserve | Rent, Buy, Lease |
| Marked sold, rented or leased | Never | Yes |
| How hosts pay | Monthly plans per niche | Silver/Gold per listing, Agent packages |
| Hosts | One niche each | One niche each |

A listing's category already says which side it belongs to. So **listings get
no new column**, and nothing needs moving in the database. The only database
change is reserving the username `stays` (see "The SQL").

Live listings on 2026-12-18: **Stays 10** (Airbnbs 5, Hotels 2, Event
venues 3) and **Properties 5** (Property 4, Offices 1, Shops 0). No live
listing is without a category, so every listing lands on one side.

## The two sides

| | Stays | Properties |
|---|---|---|
| Address | `/stays` | `/properties` |
| Categories | airbnb, hotel, venue | property, office, shop |
| Tiles | All · Airbnbs · Hotels · Event venues | All · Buy · Rent · Offices · Shops |
| Narrowing down | None, as today | As today: Buy/Rent → type → bedrooms; office and shop types |
| Custom filter | Shown | Shown |

Each host appears on exactly one side, because each host has one niche.

## How it looks

Nothing is redesigned. The tiles, the 280px cards, the pager, the map, Near me
and the search box all stay as they are. Only the words and the sidebar change.

**Laptops and desktops.** The sidebar's Marketplace item becomes two:

```
VaRoom
⌂  Home
▭  Stays            (a bed icon)
▤  Properties       (a building icon)
MY ACTIVITY
   Bookings · Chats · Notifications
```

The page heading names the side: "Stays" or "Properties" where it said
"Marketplace". The breadcrumb, the map's "Stays › Map" and the browser tab
("Stays · VaRoom") follow the same rule.

**Phones.** The sidebar is hidden behind the menu button, so the header also
gets a small switch:

```
☰  Stays                          [ Properties ⇄ ]
```

**Visitors who are not signed in** get the same switch in their top bar, next
to Log in and Sign up.

## Which side opens

Signals are checked strongest first:

1. **The link.** `/stays` or `/properties`, a category in the link
   (`?category=hotel` belongs to Stays), or "back" from a listing. A link
   always wins.
2. **The side used last.** It is remembered on this device for this account
   (for a visitor, in this browser) and updated each time a side is opened.
3. **What we know about the person.**
   - A client: the majority of their onboarding picks.
   - A host: the side of their niche.
4. **Nothing known: Stays** (open decision D2).

The majority rule:

| Picks | Side |
|---|---|
| More from Airbnbs, Hotels, Event venues | Stays |
| More from Buy, Rent, Shops & offices | Properties |
| A tie: 1–1, 2–2 or all six | Onboarding asks once (open decision D1) |

**Why the last side beats the picks.** Onboarding happens once, but needs
change: someone who finishes house-hunting starts booking Airbnbs. Coming back
to the side you left is predictable, and a wrong guess costs one tap.

**It is kept on the device, not in the database.** On a new device the picks
decide again. If that turns out to annoy people, one small column on
`profiles` can be added later. The stored value is only the word `stays` or
`properties`, kept per account. It is not private, so it stays after
sign-out, like the theme setting.

**Where the rule is used:**

- After sign-in. Clients go to their side instead of `/marketplace`.
- The old `/marketplace` address.
- Every "Explore spaces" link.
- The landing page's "Find a place" button.

## Onboarding

The six tiles are grouped under the two sides. The button says where the client
will land, and they can change it:

```
What are you looking for?

STAYS                              PROPERTIES
[Airbnbs] [Hotels] [Event venues]  [Buy] [Rent] [Shops & offices]

              [ Continue to Stays ]
            Start in Properties instead
```

On a tie the button becomes a question:

```
              Where should we start?
            [ Stays ]    [ Properties ]
```

The card still opens over the real page, as it does today, but now that page is
the default side (`/stays?setup=interests`). Picks still re-rank that page live
behind the card. A pick from the other side changes nothing behind the card,
and saving goes to the chosen side.

A client with picks on both sides still gets them used everywhere: on each
side, the picks from that side are shown first. Airbnbs + Rent puts Airbnbs
first on Stays and rentals first on Properties.

The line "Marketplace shows these first." becomes "We show these first."

## Old addresses

- **`/marketplace` keeps working.**
  - With a category, it goes to that category's side and keeps the rest of the
    link.
  - Without one, it goes to the side from the rule above.
  - Hosts who pinned Marketplace as their start page keep their pin. It opens
    their side.
- **`/properties` changes meaning.** Today it is a second address for the host
  listing form (`client/pages/properties.tsx` re-exports `/list`). Nothing in
  the app links to it: every link to the form uses `/list`, and Paystack
  returns to `/list` and `/pricing`. It becomes the Properties page.
  - Old links carrying the form's parameters (`edit`, `draft`, `payment`,
    `subscription`, `reference`, `trxref`) are redirected to `/list` with
    their parameters.
  - `/properties.html` goes to `/list`.
- **`/stays` must not be anyone's profile.** Public host pages live at
  `varoom.co.ke/<username>`, and `stays` is not reserved today. A read through
  the public API found no profile named `stays`, but row security could hide
  one. So the migration's check query must be run first.
- **A link to the wrong side is moved to the right one.**
  `/stays?category=office` goes to `/properties?category=office`.

## Speed (CLAUDE.md §4–5)

- **Switching sides reloads nothing.** It is a client-side page change, and the
  shell and sidebar stay mounted.
- **Going back is instant.** Each side keeps its own cached pages (the existing
  page cache, with the side added to its key), so going back shows the cards
  at once, at the same scroll.
- **Smaller requests.** Each side asks only for its own categories, so its
  "All" pages are smaller.
- **Almost no new requests.** The one exception is a single count when a search
  finds nothing, for the "try the other side" link. The remembered side is a
  local value and needs no request.
- **Only the page part remounts on a switch.** The shell does not, and the
  cache makes the switch instant. Avoiding even that would need one page file
  behind both addresses. The top-level `[username]` route already takes that
  slot, so it would need rewrites, which is not worth it.

## What changed while building

- **Stages 2 and 3 are one PR (#916).** The pages alone would have left
  people on one side with no way across.
- **The custom filter stays on both sides.** It already offers each category's
  own choices (amenities, night prices, guests for stays).
- **Links without a category keep `/marketplace`.** That page applies the rule
  once, so sign-in, onboarding, "Explore spaces", the landing page and
  `NextTripCard` all open the person's own side. `signInHome` and
  `onboardingPath` are unchanged. Links with a category go straight to its side.
- **"All" is the first tile on both sides**, not "All stays".
- **A search that finds nothing** offers "See N on Properties" (or Stays) when
  the other side has matches.
- **The listing page lights its side** in the sidebar when it was opened from
  one. Opened from elsewhere (Home, a chat), it lights nothing.
- **The onboarding groups are stacked rows** (Stays, then Properties, three
  tiles each), not side by side, so the tiles keep their size.
- **Home has its own switch.** The row of tiles ends with "Properties ⇄" (or
  "Stays ⇄"), which turns Home to the other side and remembers it, so
  nobody has to leave Home to change sides.
- **Host Home's My Listings keeps every category.** Those are the host's own
  spaces, not browsing.
- **Client Home's "Browse as Marketplace →"** became "Browse Stays →" (or
  Properties), and its old `?view=marketplace` address goes to `/marketplace`.

## Stages

Each stage is its own pull request, tested before the next one starts.

### Stage 0: wait for the custom filter (done)

The custom filter for the Marketplace changes the same files:
`pages/marketplace.tsx` and `lib/marketplace/marketplace.ts`. It landed
first, in PRs #913 and #914 (both merged 2026-12-18). It stays on both
sides: it already adapts to each category.

### Stage 1: the foundation (nothing visible changes; merged, #915)

- `client/lib/marketplace/sides.ts`, new. It holds:
  - the two sides and their categories (taken from `SHORT_STAY` and
    `LONG_TERM`)
  - the side of a category
  - the majority of a client's picks (`null` on a tie)
  - the remembered side, read and written per account
  - the rule that chooses which side opens

  Its key is added to `client/lib/cache/namespaces.ts`.
- Reserve `stays`:
  - migration `server/migrations/20261218_000120_reserve_stays_username.sql`
    (use the next free number when it is written)
  - `RESERVED_USERNAMES` in `client/lib/profile/usernames.ts`
  - `client/test/reserved-usernames.test.js`, pointed at the new migration
- Unit tests for every rule above, including ties, old `property` picks, and
  `office` covering shops.

### Stage 2: the two pages (merged, #916, with Stage 3)

- Today's page moves into `client/components/marketplace/MarketplacePage.tsx`,
  which takes a `side`.
  - `client/pages/stays.tsx` and `client/pages/properties.tsx` render it.
  - `client/pages/marketplace.tsx` becomes the small page that sends people to
    their side.
- `client/lib/marketplace/marketplace.ts`: the search gains a side.
  - "All" asks only for that side's categories, in the cards, the map pins and
    the interest groups.
  - The page cache and the scroll memory include the side.
  - The client's picks are narrowed to the side.
  - The empty state can point to the other side.
- `client/lib/marketplace/categoryTiles.ts`: one tile row per side.
- `client/lib/marketplace/drilldown.ts`: the breadcrumb starts with the side's
  name.
- Address and shell plumbing:
  - `client/lib/accountRoleLayout.ts`: both pages share the shell like
    Marketplace, and `/properties` is no longer host-only.
  - `client/lib/navigation/activeNav.ts`: `stays` and `properties`;
    `/properties` is no longer "List a space"; a listing's page lights up its
    own side.
  - `client/lib/navigation/appLinks.ts`
  - `client/components/auth/LazyGoogleOneTap.tsx`: both pages are public.
- Redirects:
  - `client/next.config.js`: the old form links to `/list`.
  - `client/vercel.json`: `/properties.html` to `/list`.
  - `server/server.js`: the old `/properties` page route, and its test in
    `server/test/legacyPageRoutes.test.js`.

### Stage 3: sidebar, switch and every link (merged, #916)

- `client/components/shell/ClientSidebar.tsx` and `HostSidebar.tsx`: Stays and
  Properties in place of Marketplace. Hosts can pin either one.
  `client/lib/navigation/startPage.ts` accepts both, and still accepts an old
  `/marketplace` pin.
- The header switch on phones and in the visitors' top bar.
- `startPage.ts`: `signInHome` and `onboardingPath` send clients to their side.
- Every link that says Marketplace today:
  - the 404 page
  - the booking page's "Back to Marketplace"
  - `NextTripCard` (goes to Stays)
  - "Explore spaces" in `PrivateProfileNotice`, `ProfileSections` and
    `SavedListings`
  - the landing page's `HeroSection`, `SpacesSection` and `TrustSection`
  - `client/lib/landing/featuredSpaces.ts`
  - Client Home's "Browse as Marketplace →"

### Stage 4: onboarding picks the side (PR #917)

- `client/lib/onboarding/onboarding.ts`: the tiles grouped by side.
- `client/components/onboarding/OnboardingSteps.tsx` (`ClientStep`): the
  button that names the side, "Start in … instead", and the question on a tie.
- `client/components/onboarding/InterestsOverlay.tsx`: saving goes to the
  chosen side and remembers it.

### Stage 5: Home follows the side (decision D3; this PR)

- Client Home and Host Home show the current side's tiles, and "All" means
  that side's all.
- The feed keys include the side.
- Discover stays the endless feed.
- Files: `client/pages/client-home.tsx`, `client/pages/host-home.tsx`,
  `client/lib/hostHome/hostHome.ts`, and `HOME_CATEGORY_TILES` in
  `categoryTiles.ts`.

## Risks

- **Clashing with the custom filter.** Both change the same Marketplace files.
  Stage 0 keeps them in order.
- **An old bookmark to a bare `/properties`.** A host who saved it now sees the
  Properties page, not the form. Links with the form's parameters still reach
  the form, and the sidebar's "List a space" was always `/list`.
- **A profile named `stays`.** If the check query finds one, that host has to
  choose another name before the migration runs. A static page beats
  `[username]`, so their public page would stop working.
- **Tests that read source files.** These will need updating:
  `marketplace-page`, `marketplace-drilldown`, `not-found-page`,
  `persistent-host-sidebar`, `shared-host-layout-eligibility`,
  `sidebar-active-styling`, `start-page`, `phone-menu`, `google-one-tap`,
  `landing-hero`, `landing-spaces`, `onboarding-page`, `reserved-usernames`
  and the server's `legacyPageRoutes`.
- **Search engines** have `/marketplace` links indexed. They keep working,
  because `/marketplace` still exists.

## Testing

For every stage: the tests, `tsc --noEmit` and `next build`, then these flows
on a laptop and on a phone:

- A visitor opens `/stays`, `/properties`, `/marketplace` and
  `/marketplace?category=office`.
- A new client signs up, picks a majority, and lands on that side. A tie asks
  the question.
- An existing client signs in and lands on the side used last. On a new device
  they land on their picks' majority.
- A host with Marketplace pinned signs in and lands on their own side.
- Switching sides from the sidebar and from the phone switch:
  - the shell does not remount
  - a page seen before shows at once, at the same scroll, with no new request
    within the cache's lifetime
- Back and Forward across sides, page numbers, narrowing down, the map and Near
  me on each side.
- `/properties?edit=<id>` opens the form, and a Paystack return still works.
- The username `stays` is refused in onboarding and in Settings.
- Switching accounts opens that account's own side.
- Regression checks: Client Home, Host Home, the booking page, the 404 page,
  the landing page, a public host page, saved listings.

## The SQL (Stage 1)

`server/migrations/20261218_000120_reserve_stays_username.sql`.

Run this check first. It must return no rows:

```sql
select id, username, role from public.profiles where lower(username) = 'stays';
```

The migration (the list from 000090, plus `stays`):

```sql
-- /stays is a page, so no account may take the username "stays".
-- The list must stay equal to RESERVED_USERNAMES in client/lib/profile/usernames.ts.
create or replace function public.varoom_username_reserved(p_username text)
returns boolean
language sql
immutable
parallel safe
as $$
  select lower(p_username) = any (array[
    '404', '500', '_app', '_document', '_error', '_next', 'index', 'admin',
    'analytics', 'api', 'booking', 'bookings', 'calendar', 'chats', 'host', 'list',
    'map', 'marketplace', 'notifications', 'onboarding', 'pricing',
    'privacy', 'profile', 'properties', 'settings', 'stays', 'support', 'terms',
    'chat', 'elie', 'login', 'register', 'varoomadmin', 'assets', 'favicon',
    'about', 'account', 'accounts', 'auth', 'billing', 'blog',
    'callback', 'careers', 'checkout', 'contact', 'dashboard', 'discover',
    'download', 'explore', 'faq', 'feed', 'guest', 'guests', 'help', 'home',
    'hosts', 'inbox', 'legal', 'listing', 'listings', 'logout', 'messages',
    'new', 'news', 'null', 'official', 'payments', 'press', 'property',
    'reviews', 'root', 'search', 'security', 'signin', 'signout', 'signup',
    'static', 'staff', 'status', 'system', 'team', 'transactions',
    'undefined', 'user', 'users', 'varoom', 'verify', 'wallet', 'www'
  ]::text[]);
$$;
```

Undo: re-run `varoom_username_reserved` from
`server/migrations/20261127_000090_host_calendar.sql` (section 6).

Tables and functions changed: the function `public.varoom_username_reserved`
only. The `profiles_username_allowed` constraint on `public.profiles` uses
it. No table changes.

## Decisions

All five were decided on 2026-12-18: the owner went with every
recommendation.

| # | Question | Decision |
|---|---|---|
| D1 | On a tie in onboarding, ask "Where should we start?" or open a fixed side? | **Ask.** Only tied clients see it |
| D2 | Which side opens for someone we know nothing about? | **Stays.** It has twice the live listings today (10 to 5), so a first visit sees a fuller page |
| D3 | Should Client Home and Host Home follow the side too (Stage 5)? | **Yes.** Otherwise Home still mixes everything |
| D4 | Should "VaRoom Stays" and "VaRoom Properties" appear beside the logo, or only as page headings? | **Headings only for now.** The logo stays as it is |
| D5 | Where do meeting rooms and coworking desks (booked by the hour) go? | **Properties**, with offices: their hosts are office hosts on Silver/Gold |

## Later (not in this plan)

- **Short addresses.** `stays.varoom.co.ke` and `properties.varoom.co.ke`
  redirect here: one `vercel.json` line each, plus a DNS record at Cloudoon.
- **A Stays search with dates and guests.** It would hide places already booked
  on those dates, using the host calendar.
- **Bookings in two tabs:** "Stays & events" and "Rent & buy requests".
- **Two tabs in the landing page's hero:** "Book a stay" and "Rent or buy".
