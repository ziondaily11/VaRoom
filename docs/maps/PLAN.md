# Google Maps in VaRoom — plan and status

Owner: VaRoom. Started 2026-12-02, when the Google Maps API key was obtained.

## What this is for

Two things the app has promised and never delivered:

1. **A host pins the property.** Until now a listing's location was two free-text
   boxes (neighbourhood, city). The step's own copy said "You can add the exact
   location later" — there was no later.
2. **Properties near you.** The Marketplace has no idea where anything is, so it
   cannot order by distance or say how far away a place is.

Everything else follows from those two: the general-area circle lands in the
right place, an approved guest gets a real pin and directions, and Discover can
show what is close.

## What already existed (built 2026-08, dormant without a key)

- `server/migrations/20260825_000001_location.sql` — the location columns,
  `bookings.location_snapshot`, and the trigger that snapshots a booking's
  destination at approval so a later host edit never moves it.
- `server/lib/locationAccess.js` — the four access levels. 1: anyone sees the
  general area. 3: a guest with an **approved booking** gets the exact point,
  from the booking's own snapshot. 4: the host sees everything.
- `GET /api/maps-config`, `/api/listings/:id/location`,
  `/api/bookings/:id/location`, `/api/listings/:id/distance`.
- `client/lib/maps/maps.ts`, `components/maps/*`, `pages/map.tsx` — the map
  card over any page, the full `/map` page, the drawn fallback map, and a
  per-user location cache with request dedup.

Nothing was wired to a picker, so `location_status` never reached `confirmed`,
no booking ever snapshotted, and `/distance` always answered `null`.

## The decisions

| Decision | Choice |
|---|---|
| Near-you shape | A "Near me" sort of the Marketplace grid, nearest first, with `~4.8 km away` on each card |
| Public precision | The pin snapped to a ~1.1 km grid cell (`listings.approx_lat/approx_lng`), public like `city`. No address, no exact point |
| Pin required to publish | Yes for a first publication; listings already published keep going online and are asked separately |
| Where exact coordinates live | `public.listing_locations`, readable only by the owning host and the service role |

### Why the exact point moved to its own table

Checked against production on 2026-12-02: the policy
`listings_published_public_select` lets **anon** read every published, active,
online listing row, and `anon`/`authenticated` hold table-wide `SELECT` on
`listings.latitude`, `longitude`, `place_id` and `formatted_address`. The first
host to pin a real address would have published it to anyone holding the public
key.

A column-level revoke does not fix this: Postgres ignores a column revoke while
a table-level grant stands, so it would mean re-granting every other column by
name and keeping that list correct forever. Moving the exact point into
`listing_locations` makes the database the gate, and keeps new columns on
`listings` safe by default.

No data was at risk: 23 listings, 0 pinned.

### Why a public ~1.1 km cell is safe

It is the same general area the app already draws as a 1,200 m circle, and no
more precise than "Kilimani, Nairobi". It carries no address and no exact
point. In exchange, the circle stops being geocoded from the area's name (a
billed call per view, often landing on the wrong side of a city), and the
Marketplace can sort by distance with no extra request.

## Phases

### 1. Foundation — done (this PR)

Migration 000108 was applied to production on 2026-12-02 and verified there:
`anon` is refused on `listing_locations` (42501) while `listings.approx_lat`
stays readable, and the sync trigger was exercised on a real listing inside a
rolled-back transaction (first pin → cell centre and `confirmed`; the same
point re-saved keeps the roof mark; a moved pin clears it; a removed pin nulls
the cell and returns the status to `unset`).

**000109 has not been applied.** It must wait for the deploy of this PR,
because the running server still selects `listings.latitude`. Until then the
four old columns remain readable by `anon` — harmless while every one of them
is null, which is why 000108 is the migration that mattered.

- Migration 000108: `listing_locations` (RLS: the owning host only),
  `listings.approx_lat/approx_lng` kept in step by
  `varoom_listing_location_sync()`, and the booking snapshot reading the pin.
- Migration 000109, to run **after** the deploy: drops the four coordinate
  columns from `listings`.
- `locationAccess.js` reads the pin; the public answer carries the approximate
  cell; `saveListingLocation()` and `listingHasLocation()` are the only writes.
- `POST`/`PATCH /api/listings` accept a pin (both coordinates together, inside
  Kenya) and save it to `listing_locations`, never to `listings`.
- A first publication requires the pin (`LOCATION_REQUIRED`).
- The map draws its circle on the approximate cell when there is one, and
  falls back to looking the area up by name for listings not yet pinned.

### 2. The host's picker — done (same PR)

Step 2 keeps its two boxes and gains the map below them: a
`PlaceAutocompleteElement` search, a draggable pin, "use my current location",
and the place's own address components filling the neighbourhood and city.
Picking from the search fills both boxes (the host is stating where it is);
dragging the pin fills only the boxes still empty, so typed words are never
overwritten. The pin is `fields['location-lat' | 'location-lng' |
'location-place-id' | 'location-address']`, so drafts save and restore it with
no special handling, and edit mode reads it back through the embed on the
listing query (one request, RLS-gated to the owning host).

A listing that has never been published cannot leave step 2 unpinned — the same
rule the server applies at first publication, asked where the control is
instead of at the end.

The legacy `google.maps.places.Autocomplete` class is blocked for customers new
since 2025-03-01, so the search is `PlaceAutocompleteElement` and needs
**Places API (New)**. The SDK is loaded `v=quarterly&region=KE`.

**Verified against the live key (2026-12-02):** Places autocomplete and Place
Details (New) work and return Kenyan results. `areaFromComponents` was run on
the real response for "Rose Avenue, Kilimani" — which comes back with **no
`neighborhood` component at all** (Kilimani arrives as `sublocality_level_1`),
so the fallback chain is doing real work, not defensive decoration.

**The Geocoding API is denied on the project** ("You must enable Billing on the
Google Cloud Project"). Until it is enabled:

- dragging or clicking the pin saves the point but shows coordinates instead of
  an address, and cannot prefill the neighbourhood and city (searching does
  both, because Place Details carries the components);
- the general-area circle for a listing nobody has pinned falls back to showing
  Kenya at zoom 6 instead of the area, since that path looks the area up by
  name. Pinned listings are unaffected — they use the approximate cell.

### 3. The listings that predate the picker — done

None of the 23 are pinned, and 14 of them are live. They cannot be asked to
walk the wizard again, so:

- the ⋮ menu on a host’s own listing card offers **Set exact location**
  (**Move the map pin** once there is one), everywhere that menu appears:
  Host home, the profile grid and the bookings view;
- an unpinned listing carries an **Add location** chip on the host’s own card,
  which opens the same dialog, so the host finds out without going looking;
- the dialog reads the listing’s own pin through the level-4 endpoint, saves it
  with a `PATCH`, and clears the location cache so a moved pin is never shown
  from a stale answer. It pins only — it never rewrites the area the host wrote.

The picker now carries its own stylesheet, so it renders the same in the
wizard’s step and in the dialog. The ⋮ menu’s styles moved to
`components/listings/listingMenuStyles.ts` so the dialog can use them without
importing the menu that opens it.

### 4. Near you — done

A **Near me** button above the results, beside the breadcrumb. It asks the
browser for the viewer's position only on a tap, keeps it in `sessionStorage`
under the signed-in account (never `localStorage`, never sent anywhere, dropped
after 15 minutes or when Near me is switched off), and says plainly when the
browser refuses.

With it on, the Marketplace is ordered nearest first within 50 km and each card
says how far it is. Distances are **rounded to the kilometre** ("Under 1 km
away", "~3 km away"): the public point is a ~1.1 km cell, so "4.8 km" would
claim precision the data does not have.

How a page is built: the box around the viewer narrows the set in the database
(the same filters as any other search, plus the box, over
`listings_approx_point_idx`), the scan reads only `id, approx_lat, approx_lng`,
those are ordered by distance in the browser, and then only this page's ids are
read in full. Two small requests instead of one large one, and correct at any
size — no SQL ordering can express distance. A near page is cached under its
own key, rounded to about a kilometre, so it is never served as the ordinary
page.

A listing nobody has pinned has no point to measure, so it is not in a near
result at all, and the empty state says that rather than claiming nothing is
listed. The usual Gold-first ranking is skipped while Near me is on, since it
would undo the distance order.

**Verified on production data:** a real live listing was pinned inside a
rolled-back transaction, the trigger produced its cell, and the scan query
found it from a viewer in Kilimani at 2.74 km — the same figure the browser
works out, shown as "~3 km away". The PostgREST query the browser actually
sends was run with the public key and answered 200.

Still to come: the exact distance on a booking page, from
`/api/listings/:id/distance`, which now works but has no caller.

### 5. Held until launch

Decided by the owner on 2026-12-02: these three wait until VaRoom is public,
when the Google key is on a standard, billed footing. None of them blocks
hosts pinning or guests seeing distances today.

1. **The exact distance on a booking page.** `/api/listings/:id/distance`
   works and has no caller. An approved guest should see how far the real
   address is, not the ~1.1 km cell the Marketplace uses.
2. **The `anon` write grants on `listings`.** `anon` holds table-wide
   `INSERT`, `UPDATE`, `DELETE` and `TRUNCATE`. Not reachable through the
   public API — the write policies require `auth.uid() = host_id`, and
   PostgREST never issues `TRUNCATE` — so it is safe to hold, but the grants
   should not exist and this belongs on the launch checklist rather than in
   someone's memory.
3. **A map view of search results**, with clustered circles. It bills per map
   load, so it waits for the billed key.

Outstanding on the Google project itself (owner's, not code): the **Geocoding
API is denied** ("enable Billing"), while Places works on the same key. Until
it is enabled, searching pins a place and fills the area (Place Details carries
the components) but dragging the pin saves the point without naming it, and an
unpinned listing's area circle falls back to showing Kenya.

## How the SDK is loaded (and the bug that taught us)

The Maps bootstrap script defines window.google.maps within milliseconds, but
it holds only Load and modules at that point and fetches the real modules
itself. Resolving the loader promise on the script tag onload therefore meant
ready when nothing was: new google.maps.Map(...) threw, the rejection was
swallowed, and the host picker sat on Loading the map for ever in production.

loadGoogleMaps now passes callback=__varoomMapsReady and resolves from that,
which is the API own ready signal, and checks that google.maps.Map really is a
constructor before saying yes. A load that never answers gives up after 20
seconds. Both map screens also check the class rather than the namespace and
catch anything their setup throws, so a failure always reads as the map is
unavailable and never as a spinner.

Confirmed against the live key on 2026-12-02: the bootstrap defines only Load
and modules, and the quarterly Places module does carry
PlaceAutocompleteElement, gmp-place-autocomplete and gmp-select, so the search
box is right - it was only ever being built too early.

## The key, and its costs

One browser key, `GOOGLE_MAPS_API_KEY` on the Render server, served to the app
by `GET /api/maps-config`. It is public by design, so in Google Cloud it must
be restricted to HTTP referrers (`varoom.co.ke/*`, `*.vercel.app/*`,
`localhost:*`) and to **Maps JavaScript API, Places API (New), Geocoding API**.
No server-side key is needed: all geocoding happens in the browser.

Guardrails that are part of the design, not afterthoughts:

- No map on a list or card view. Maps load when a card or page opens.
- Autocomplete uses one session token per pin, and asks for only the fields the
  picker needs (Place Details is billed separately from the autocomplete
  request; 10,000 autocomplete requests a month are free, then about
  $2.83/1,000).
- The approximate cell removes geocoding from the general-area circle entirely.
- Set a budget alert and per-API daily quotas in Google Cloud.

## Testing

`server/test/listingLocation.test.js` covers where a pin is stored, half pins,
pins outside Kenya, swapped pairs, non-owners, the publish gate, and what each
viewer is told. `client/test/map-page.test.js` covers the circle going on the
approximate cell with nothing looked up.
