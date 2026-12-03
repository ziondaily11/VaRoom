# Discover feed media: keep the carousel, retire the ambient blur

Status: **shipped** (PR #849). The open ratio decision in §4 is now **settled from production data: 4:5**, and the upload floor moved with it.

## 1. Why

VaRoom runs two ways of finding a space, on purpose:

- **Marketplace** is the serious one — a grid, paged, scan many at once.
- **Discover** (the feed on Client Home and Host Home) is the social one — one listing at a time, full width, swipe through its photos.

A question was raised: should Discover's card become a **collage** of several photos instead of a carousel?

**No.** A collage is a grid, and the grid is Marketplace's job. Put a collage on Discover and both pages end up asking for the same gesture — scan many, commit to none — which removes the reason to have two. The carousel is what makes looking at one place an *act*: swiping through 5–8 photos of a single listing is consideration, and it ends in save or message. A collage is read in one glance and scrolled past.

Discover is also unusually well supplied for a carousel. [`photoQuality.ts:12-16`](../../client/lib/listWizard/photoQuality.ts) requires **5 photos minimum** (3 for a restaurant-only hotel listing) and allows **8 media, up to 2 videos**. Most feeds can't run a carousel because listings arrive with one photo. Every VaRoom listing has material.

**What is worth changing is the ambient blur.** It is not a design decision — it is a patch for a layout problem, and it is the most expensive thing in the feed.

## 2. What is there today

Both Discover feeds letterbox each photo inside a per-listing frame and fill the leftover space with a blurred copy of that photo.

**Client Home** — [`client-home.tsx`](../../client/pages/client-home.tsx)

- `calculateMediaFrames` (line 132) fits every photo of a listing into the available width, capped at **460px tall on desktop**, `min(560, width × 1.6)` on phones. The stage takes the widest and tallest frame across the listing's photos; each slide's `<img>` then gets its own width and height.
- `Gallery` (line 196) renders a `.slideTrack` of `.slide`s, each with a `.mediaAmbient` span whose `background-image` is the photo.
- [`ClientHome.module.css:660`](../../client/pages/ClientHome.module.css) — `.mediaAmbient` is `filter: blur(24px) saturate(1.12)` at `inset: -28px`.
- The video stage gets the same treatment from the poster frame.

**Host Home** — the same thing, imperatively

- [`mediaStage.ts`](../../client/lib/hostHome/mediaStage.ts) (75 lines): `fitFrame`, `fallbackFrame`, `sizeStage` measure the DOM and set `--discover-ambient-image`.
- [`hostHomeStyles.ts:702`](../../client/components/hostHome/hostHomeStyles.ts) — `.media-slide::before` and `.card-video::before` carry the identical `blur(24px) saturate(1.12)`.
- [`FeedCard.tsx:83-89`](../../client/components/hostHome/FeedCard.tsx) — `useStageSizing` calls `sizeStage` on mount, on layout change, **and on every single image load** (`markLoaded` → `size()`).

**What this costs, accurately:**

- *Not* network. The blur already uses the 192px copy ([`feedMedia.ts:33`](../../client/lib/discover/feedMedia.ts)), and slides load active ±1 only. That part is already well optimised — leave it alone.
- **GPU compositing.** A full-bleed `blur(24px)` is its own layer, one per slide, several slides live per mounted card, down an endless feed. This is the cost that lands on the mid-range Android phones most of our users are on.
- **Main-thread layout work.** Host Home re-measures the DOM on every photo load. Client Home recomputes frames whenever a natural size arrives.
- **No rhythm.** Every card is a different height, so the feed has no beat.

**The precedent is already in the codebase.** Marketplace does not do any of this: [`listingCardStyles.ts:61,83`](../../client/components/listings/listingCardStyles.ts) crops to `aspect-ratio: 1 / 0.95` with `object-fit: cover`, no blur, no measurement. It ships today, on the same photos.

## 3. What changes

Discover cards keep the carousel, the swipe, the arrows, the dots, the counter and the lightbox. The media stage stops being measured and starts being a **fixed aspect ratio with `object-fit: cover`**.

That deletes, on both homes: the ambient blur, the per-listing frame maths, the natural-size bookkeeping, and the resize/image-load measurement loop.

Gains: one GPU layer per slide instead of two, no per-load DOM measurement, uniform card heights, and roughly 150 lines less code.

It also quietly fixes a layout shift. `listing_photos.width/height` are nullable (§4), and a photo with unknown dimensions is drawn today at a guessed 4:3 ([`mediaStage.ts:13`](../../client/lib/hostHome/mediaStage.ts), [`client-home.tsx:150`](../../client/pages/client-home.tsx)) and then **re-sized once the real size arrives** from the image's `onLoad`, so the card jumps. With a fixed ratio the stored dimensions stop being load-bearing for photos: unknown sizes cost nothing and nothing jumps.

The cost is honest and should be stated: **a crop loses the edges of photos whose shape differs from the chosen ratio.** The lightbox still shows the whole photo, which is where the full frame belongs.

## 4. Open decision — which ratio

This is the one input the plan does not have, and it should come from the data rather than from taste. The sizes are already stored. Run this read-only query and paste the result:

```sql
select
  case
    when width is null or height is null then 'unknown (not backfilled)'
    when width::float / height between 0.9 and 1.1 then 'square-ish'
    when width > height then 'landscape'
    else 'portrait'
  end as shape,
  count(*) as photos,
  round(avg(width::float / height)::numeric, 2) as avg_ratio
from listing_photos
group by 1
order by 2 desc;
```

The `unknown` row matters. `width`/`height` are **nullable** — [`000047`](../../server/migrations/20261022_000047_listing_photo_dimensions.sql) added them and left old rows empty for `server/scripts/backfill-listing-photo-dimensions.js` to fill, and we do not know here whether that has been run against production. If the unknown share is large, the ratio decision is being made on a biased subset and the backfill should run first.

How to read it:

| Result | Ratio | Why |
|---|---|---|
| Landscape dominant (expected — rooms are shot wide) | **3:2** | Matches how hosts shoot; crop loss near zero. Shorter cards, so more listings per screen. |
| A real portrait share (>25%) | **4:5** | Instagram's feed ratio. Much more phone screen per listing, but crops wide room shots hard. |
| Genuinely mixed | **4:3** | The compromise, and already the fallback shape in `fallbackFrame`. |

My recommendation before seeing the numbers was 4:3. **The numbers said otherwise.**

Measured in production on 2026-12-03, over the 34 photos that have dimensions:

| | |
|---|---|
| portrait | **33** |
| square-ish | 1 |
| landscape | **0** |
| average ratio | **0.63** (≈2:3) |
| width: min / avg / max | 600 / 722 / **736** |
| height: avg / max | 1151 / 1308 |

The guess in the table above — "landscape dominant, rooms are shot wide" — is simply wrong for this app. Hosts shoot portrait on phones, and 722 × 1151 maxing at 736 × 1308 is the signature of WhatsApp-compressed images.

**The ratio is 4:5.** It crops a 0.63 photo to 0.8, losing ~21% of its height instead of the ~53% that 4:3 was taking. 2:3 (0.667) would crop almost nothing, but makes a 620 × 930 card on desktop — more than a screen for one photo. 4:5 is the Instagram feed shape and the row this table already recommends for a real portrait share.

### The crop also raised the resolution bar

`object-fit: cover` scales the photo to the **stage width**, so the old letterbox (which drew a portrait photo at ~288px wide) and the crop (620px wide) are not asking for the same source. At 620 CSS px, a 2× screen wants ~1240px of width. **Zero of the 34 photos reach that**; 33 sit between 620 and 1240, one below 620.

Worse, `sharp` uses `withoutEnlargement: true` ([`photoVariants.js:33`](../../server/lib/photoVariants.js)), and no photo exceeds 736px — so the `w=800` and `w=1200` variants are byte-identical to the original. The `srcset` offers nothing above 736.

So the upload floor **changed axis**: it was the longest side (1000), which a 722 × 1151 photo passes while still being too narrow for the stage. It is now the **shortest side** — the side `cover` actually scales to. A 1600 × 500 photo fails despite a long side of 1600, which is the point.

**The figure is 600, not 1080.** 1080 shipped first and was wrong: it came from what a 2× screen *wants*, and was justified as "what phones and Instagram produce" — but 1080 is what Instagram **exports**, not what hosts **upload**. Measured against production, the short side runs 600 to 736 and averages 724, so a 1080 floor refused **0 of 29 photos as passing** — every photo on the platform, and every stock photo under 1080 on its short side. Both checks enforce it, so hosts could not publish at all.

600 is set from the stage instead: the widest stage is ~706 CSS px, so 600 is at worst a 1.18× upscale — invisible in practice, while still turning away thumbnails, icons and small screenshots. It does not chase 2× sharpness, because no phone-forwarded photo will ever reach it and refusing them buys nothing. **Softness is the sharpness check's job** (`blurry: 30`), which is independent of size and already tuned.

## 5. Video is the exception

A portrait phone video cropped to a landscape frame loses most of itself, and videos are genuinely variable in a way photos are not. So:

- **Photos:** fixed ratio, cropped.
- **Video:** keeps its own frame, but the blurred backdrop is replaced by a flat neutral surface.

This means a card with video can still be a different height from a card of photos. That is acceptable — videos are a minority (max 2 per listing against a 5-photo minimum) and the alternative is mutilating them.

## 6. Stages

Each stage is verified before the next.

**A — Decide the ratio.** Run the query in §4. No code.

**B — Client Home.** Fixed ratio on `.mediaStage`; `.listingImage` becomes `width/height: 100%` + `object-fit: cover`; remove `.mediaAmbient` and the `calculateMediaFrames` machinery and the `naturalSizes` state it feeds. Video keeps its frame, loses the blur.

**C — Host Home.** The same result through `mediaStage.ts` and `hostHomeStyles.ts`. `sizeStage` and the `useStageSizing` loop in `FeedCard.tsx` go; `mediaStage.ts` likely reduces to `MOBILE_QUERY` or disappears.

**Both homes must land together.** They are the same feed in two shells; shipping one leaves VaRoom with two different Discover cards.

**D — Remove what is now dead** — `fitFrame`, `fallbackFrame`, `calculateMediaFrames`, the ambient CSS on both pages, and any helper left with no caller.

**E — Tests and verification** (§8).

## 7. Files

| File | Change |
|---|---|
| `client/pages/client-home.tsx` | `Gallery` stage and slides; delete `calculateMediaFrames` and `naturalSizes` |
| `client/pages/ClientHome.module.css` | `.mediaStage` ratio; delete `.mediaAmbient`; `.listingImage` covers |
| `client/lib/hostHome/mediaStage.ts` | Delete `sizeStage`/`fitFrame`/`fallbackFrame`; keep `MOBILE_QUERY` if still used |
| `client/components/hostHome/FeedCard.tsx` | Delete `useStageSizing` and the per-load `size()` call |
| `client/components/hostHome/hostHomeStyles.ts` | Delete the `::before` ambient rule (line 702); stage ratio |
| `client/test/client-home-shell.test.js` | Lines 93-103, 149 assert frames and `blur(24px)` |
| `client/test/host-home-page.test.js` | Lines 94-98, 138-142 assert `fitFrame`/`fallbackFrame`/`sizeStage` |
| `client/test/home-loading-state.test.js` | Line 17 names `.mediaAmbient` |
| `client/test/varoom-video-player.test.js` | Line 29 names `.mediaAmbient` |

## 8. Verification

Functional, per §11 of CLAUDE.md: swipe, arrows, dots, counter, lightbox (full uncropped photo), single-photo listings, photo-load failure, video cards, portrait and landscape photos, both homes, phone and desktop.

Performance — **measured, not asserted.** Before and after, on the same feed and a throttled CPU profile:

- frames dropped while scrolling the feed,
- layer count and paint time on a mounted card,
- the number of `sizeStage` calls per card on Host Home (should become zero).

If the measurement does not show a win, the change still stands on uniform card heights and less code, but the claim in §2 must be corrected rather than repeated.

Regression: Marketplace shares `listingCardStyles.ts` and the lightbox — both need a pass.

## 9. SQL migrations

**None.** This work is presentational — CSS aspect ratio and `object-fit`, with frame maths deleted. It reads no column it does not already read, and after it, photos need `listing_photos.width/height` less than they do today, not more (§3). The query in §4 is read-only diagnostics.

Two things that are *not* migrations but may need a run:

- **`server/scripts/backfill-listing-photo-dimensions.js`**, if §4 shows a large `unknown` share. Not required by this change — it is needed to make the ratio decision on honest data.
- Nothing else. No table, column, index, policy or function changes.

The one future feature here that *would* need a migration is a **per-photo focal point**, so a photo that crops badly centred could be nudged (`object-position`). That is a new column on `listing_photos` and is not in this plan. If centred cropping turns out to be a real problem in testing, that is the escape hatch — raise it then rather than building for it now.

## 10. Out of scope

- The Marketplace card. It already crops and is not changing.
- A collage **on the listing page** as an Airbnb-style hero (1 big + 4 small). That is a browsing moment and a reasonable idea, but it is its own piece of work.
- The upload and variant pipeline (`server/lib/photoVariants.js`, the wizard). Recently reworked; untouched here.
