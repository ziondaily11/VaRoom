const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pagePath = path.join(root, 'pages', 'client-home.tsx');
const stylesPath = path.join(root, 'pages', 'ClientHome.module.css');
const carouselSource = fs.readFileSync(path.join(__dirname, '..', 'components', 'media', 'MediaCarousel.tsx'), 'utf8');
const carouselStyles = fs.readFileSync(path.join(__dirname, '..', 'components', 'media', 'mediaCarouselStyles.ts'), 'utf8');
const legacyHomePath = path.join(root, 'legacy-pages', 'client-home.html');
const catchAllPath = path.join(root, 'pages', '[...slug].js');
const nextConfigPath = path.join(root, 'next.config.js');
const vercelConfigPath = path.join(root, 'vercel.json');
const { resolveClientHomeProfile } = require('./helpers/loadTs').loadTs(require('node:path').join(__dirname, '..', 'lib', 'clientHomeAccount.ts'));
const { loadTs } = require('./helpers/loadTs');
const { FALLBACK_SUPABASE_ANON_KEY: FALLBACK_ANON_KEY, SUPABASE_ANON_KEY } = loadTs(path.join(root, 'lib', 'supabase', 'config.ts'), {
  globals: { process: { env: {} } },
});

test('native Client Home shell uses the shared AppShell without rendering a duplicate sidebar', () => {
  const source = fs.readFileSync(pagePath, 'utf8');

  assert.match(source, /import AppShell from '\.\.\/components\/shell\/AppShell';/);
  assert.match(source, /ClientHome\.getLayout[\s\S]*?<AppShell variant="client" className="client-home-layout">\{page\}<\/AppShell>/);
  assert.doesNotMatch(source, /ClientSidebar/);
  // Client Home's own mobile bar has no host tools.
  assert.doesNotMatch(source, /<a href="\/list">/);
  assert.match(source, /<aside className=\{styles\.rightRail\}>/);
  assert.doesNotMatch(source, /className=\{styles\.sidebar\}/);
  assert.doesNotMatch(source, /<nav[^>]*>[\s\S]*?Discover[\s\S]*?Marketplace[\s\S]*?Saved/);
});

test('native Client Home shell preserves the legacy column and responsive breakpoints', () => {
  const source = fs.readFileSync(stylesPath, 'utf8');

  assert.match(source, /grid-template-columns:\s*minmax\(620px,\s*1\.3fr\)\s+1px\s+minmax\(380px,\s*1fr\)/);
  assert.match(source, /@media \(max-width: 1180px\)/);
  assert.match(source, /@media \(max-width: 860px\)/);
  assert.match(source, /\.feedArea \{[\s\S]*?overflow-y: auto/);
});

test('native page compatibility redirects remain configured after legacy templates retire', () => {
  assert.equal(fs.existsSync(legacyHomePath), false);
  assert.equal(fs.existsSync(catchAllPath), false, 'the legacy catch-all is retired (E1)');
  const vercelConfig = fs.readFileSync(vercelConfigPath, 'utf8');
  const nextConfig = fs.readFileSync(nextConfigPath, 'utf8');
  assert.match(vercelConfig, /"source": "\/:page\.html", "destination": "\/:page", "permanent": true/);
  assert.match(nextConfig, /source:\s*'\/property-news\.html',\s*destination:\s*'\/property-news'/);
  assert.match(nextConfig, /source:\s*'\/legacy-pages\/property-news\.html',\s*destination:\s*'\/property-news'/);
});

test('Client Home opens the native AuthPanel and never routes through retired login HTML', () => {
  const page = fs.readFileSync(pagePath, 'utf8');
  assert.equal(fs.existsSync(catchAllPath), false, 'the legacy catch-all is retired (E1)');
  const nextConfig = fs.readFileSync(nextConfigPath, 'utf8');

  assert.match(page, /pathname:\s*'\/',\s*query:\s*\{\s*auth:\s*'login',\s*redirect:\s*'\/client-home'/);
  assert.match(nextConfig, /source:\s*'\/login\.html',\s*destination:\s*'\/\?auth=login'/);
  assert.match(nextConfig, /source:\s*'\/legacy-pages\/login\.html',\s*destination:\s*'\/\?auth=login'/);
});

test('native Client Home delegates feed storage and pagination to the established cache contract', () => {
  const source = fs.readFileSync(pagePath, 'utf8');
  assert.match(source, /loadListingFeedCache/);
  assert.match(source, /cache\.current\.snapshot/);
  assert.match(source, /cache\.current\.fetchPage/);
  assert.match(source, /cache\.current\.prefetchNext/);
  assert.match(source, /cache\.current\.revalidate/);
  assert.match(source, /\['client', user\.id, view, category/);
});

test('native Client Home preserves the legacy saved, likes, report, lazy media, carousel, and lightbox contracts', () => {
  const source = fs.readFileSync(pagePath, 'utf8');
  // The lightbox and report dialog load on first use (components/clientHome/ClientHomeOverlays.tsx);
  // cards and the next page are observed by the shared feed window (lib/discover/feedWindow.ts).
  const overlays = fs.readFileSync(path.join(__dirname, '..', 'components', 'clientHome', 'ClientHomeOverlays.tsx'), 'utf8');
  const feedWindow = fs.readFileSync(path.join(__dirname, '..', 'lib', 'discover', 'feedWindow.ts'), 'utf8');
  // Saved listings live in Profile → Saved (components/profile/SavedListings.tsx); the cards still save and unsave.
  assert.match(source, /from\('bookmarks'\)/);
  assert.match(source, /get_listing_like_summaries/);
  assert.match(source, /set_listing_like/);
  assert.match(source, /\/api\/listing-reports/);
  assert.match(source, /\/api\/discover\/video-media/);
  assert.match(source, /useFeedWindow\(/);
  assert.match(source, /useLoadMore\(/);
  assert.match(feedWindow, /new IntersectionObserver/);
  assert.match(carouselSource, /onPointerDown/);
  assert.match(overlays, /ArrowLeft/);
  assert.match(overlays, /document\.body\.style\.overflow = 'hidden'/);
  assert.match(source, /const Lightbox = dynamic\(/);
  assert.match(source, /const ReportModal = dynamic\(/);
});

test('native Client Home crops photos to one shape, and keeps the skeleton and failure states', () => {
  const source = fs.readFileSync(pagePath, 'utf8');
  const styles = fs.readFileSync(stylesPath, 'utf8');

  // One ratio for every card, set in one place, with the photo covering it.
  // 4:5, chosen from production photo shapes: they are portrait, averaging 0.63
  // (docs/discover/MEDIA_PLAN.md §4). Both feeds read it from the shared
  // carousel's stylesheet, so the two can no longer drift apart.
  assert.match(carouselStyles, /\.varoom-media-carousel \{[\s\S]*?--feed-media-ratio: 4 \/ 5;/);
  assert.match(carouselStyles, /\.varoom-media-slide \{[\s\S]*?aspect-ratio: var\(--feed-media-ratio\)/);
  assert.match(carouselStyles, /\.varoom-media-slide img \{[\s\S]*?object-fit: cover/);
  // Desktop caps the photo against the viewport so a listing does not outgrow
  // the screen; the cap leaves the column part-empty, which is where the peek
  // goes, so it costs the photo nothing.
  assert.match(carouselStyles, /--feed-media-max-height: 62vh;/);
  assert.match(carouselStyles, /@media \(min-width: 861px\) \{[\s\S]*?--feed-slide-width: min\(100%, calc\(var\(--feed-media-max-height\) \* var\(--feed-media-ratio\)\)\)/);
  assert.match(carouselStyles, /width: min\(calc\(100% - var\(--feed-stage-inset\)\), calc\(var\(--feed-media-max-height\) \* var\(--feed-media-ratio\) \* \(1 \+ var\(--feed-slide-peek\)\) \+ var\(--feed-slide-gap\)\)\)/);

  // The peek is half a slide across a 4px gutter, and the slide beside it is
  // shown at full strength and full size. The stage is sized to hold both, so
  // the peek fills the column the height cap leaves empty. These are the
  // feed's look, not defaults: a carousel shared between the two homes carries
  // them across unchanged. Retuning them here is how the first attempt at
  // sharing had to be reverted.
  assert.match(carouselStyles, /@media \(min-width: 861px\) \{[\s\S]*?--feed-slide-gap: 4px;\s*--feed-slide-peek: 0\.5;/);
  assert.doesNotMatch(carouselStyles, /:not\(\.is-active\)/, 'the peek is not dimmed, scaled or set back');
  // The count and the dots lie plainly on the picture; no block of their own.
  assert.doesNotMatch(carouselStyles, /background: rgba\(26, 18, 16/, 'no dark block over the media');
  assert.doesNotMatch(carouselStyles, /backdrop-filter/);
  // The counter and the dots sit on the photo, not the stage, which runs past it.
  assert.match(carouselStyles, /\.varoom-media-count \{[\s\S]*?right: calc\(100% - var\(--feed-slide-width\) \+ \.7rem\)/);
  assert.match(carouselStyles, /\.varoom-media-dots \{[\s\S]*?left: calc\(var\(--feed-slide-width\) \/ 2\)/);
  // The arrow that brings the next slide in is centred in the peek it points at.
  // Each arrow sits at a margin of the stage, not centred in the peek: the
  // control was easy to miss, so it moved out to the edge and got a bold glyph.
  assert.match(carouselStyles, /\.varoom-media-arrow\.prev \{ left: \.65rem; \}/);
  assert.match(carouselStyles, /\.varoom-media-arrow\.next \{ right: \.65rem; \}/);
  assert.doesNotMatch(carouselStyles, /arrow\.next \{\s*right: max\(/);
  assert.match(carouselStyles, /\.varoom-media-arrow \{[\s\S]*?font-weight: 800;/);
  assert.match(carouselStyles, /\.varoom-media-arrow \{[\s\S]*?background: #fff;/);
  // Scoped to the carousel, so a page's own element rule cannot out-rank them:
  // Host Home sets background:none on every button in the feed, which left the
  // disc and the unselected dots showing on hover alone.
  assert.match(carouselStyles, /\.varoom-media-carousel \.varoom-media-arrow \{/);
  assert.match(carouselStyles, /\.varoom-media-carousel \.varoom-media-arrow:hover \{/);
  assert.match(carouselStyles, /\.varoom-media-carousel \.varoom-media-dots button \{/);
  assert.match(carouselStyles, /\.varoom-media-carousel \.varoom-media-dots button\[aria-current="true"\] \{/);
  // Phones have no spare column, so they keep flush full-width slides and no peek.
  assert.match(carouselStyles, /\.varoom-media-carousel \{[\s\S]*?--feed-slide-gap: 0px;\s*--feed-slide-peek: 0;\s*--feed-slide-width: 100%;/);
  // A lone slide has nothing to peek at, so no empty strip is left beside it.
  assert.match(carouselStyles, /\.varoom-media-carousel\.single-media \{\s*--feed-slide-gap: 0px;\s*--feed-slide-peek: 0;/);
  // One step is a slide plus the gutter, which stops being the stage's width
  // once it peeks; the drag rides on top in pixels.
  assert.match(carouselStyles, /translateX\(calc\(-1 \* var\(--active, 0\) \* \(var\(--feed-slide-width\) \+ var\(--feed-slide-gap\)\) \+ var\(--drag, 0px\)\)\)/);
  // The last slide has no next slide to peek, so it parks against the right edge
  // and the one before it peeks on the left instead of ending on empty space.
  assert.match(carouselStyles, /\.varoom-media-carousel\.at-end \.varoom-media-slide-track \{\s*transform: translateX\(calc\(-1 \* var\(--active, 0\) \* \(var\(--feed-slide-width\) \+ var\(--feed-slide-gap\)\) \+ 100% - var\(--feed-slide-width\) \+ var\(--drag, 0px\)\)\)/);
  // There the overlays move across with the photo they belong to.
  assert.match(carouselStyles, /\.varoom-media-carousel\.at-end \.varoom-media-count \{ right: \.7rem; \}/);
  assert.match(carouselStyles, /\.varoom-media-carousel\.at-end \.varoom-media-dots \{ left: calc\(100% - var\(--feed-slide-width\) \/ 2\); \}/);
  // An arrow pointing past the ends has nothing to show, so it is not rendered there.
  assert.match(carouselSource, /\{active > 0 && \(/);
  assert.match(carouselSource, /\{!atEnd && \(/);
  // The blurred backdrop filled the letterbox gaps a per-listing fit left behind; both are gone.
  assert.doesNotMatch(source, /mediaAmbient|calculateMediaFrames|safeCssUrl/);
  assert.doesNotMatch(styles, /mediaAmbient|blur\(24px\)/);

  // No feed media is measured any more: photos and videos alike take a slide
  // of the carousel's 4:5 stage, and a video's own shape decides whether it is
  // cropped to that slide or shown whole (lib/discover/feedMedia.ts).
  assert.doesNotMatch(source, /videoFrame|resolveVideoFrameSize|ResizeObserver/);
  assert.doesNotMatch(styles, /\.videoStage/);

  assert.match(carouselSource, /className="varoom-media-skeleton"/);
  assert.match(carouselSource, /className="varoom-media-unavailable"/);
  assert.match(styles, /\.mediaLoading,[\s\S]*?aspect-ratio: 4 \/ 3/);
  assert.doesNotMatch(source, /document\.head\.appendChild/);
});

test('native Client Home cards retain the approved middle-feed composition', () => {
  const source = fs.readFileSync(pagePath, 'utf8');
  const styles = fs.readFileSync(stylesPath, 'utf8');

  assert.match(source, /function ListingCard\(/);
  assert.match(source, /className=\{styles\.cardBody\}/);
  assert.match(source, /className=\{styles\.caption\}/);
  // The row is a component now, so the card and the preview share one copy.
  assert.match(source, /className=\{`\$\{styles\.actions\}\$\{preview \? ` \$\{styles\.lightboxActions\}` : ''\}`\}/);
  assert.match(styles, /\.card \{[\s\S]*?gap: 0\.65rem;[\s\S]*?padding: 0\.7rem 0/);
  assert.match(styles, /\.avatar \{[\s\S]*?width: 34px;[\s\S]*?height: 34px/);
  assert.match(styles, /\.caption \{[\s\S]*?font-size: 0\.87rem;[\s\S]*?-webkit-line-clamp: 2/);
  assert.match(styles, /\.actions \{[\s\S]*?gap: 0\.4rem;[\s\S]*?padding-top: 0\.4rem/);
  assert.match(source, /CalendarIcon/);
  assert.match(source, /ChatIcon/);
  assert.match(source, /BookmarkIcon/);
  assert.match(source, /View on Map/);
  assert.match(source, /This is your listing/);
  assert.doesNotMatch(styles, /padding:\s*2\.15rem/);
});

test('Client Home redirects to onboarding only after an explicit successful profile result', () => {
  const session = { user: { id: 'client-1' } };
  const incomplete = resolveClientHomeProfile(session, {
    data: { role: 'client', onboarding_completed: false },
  });
  const failed = resolveClientHomeProfile(session, { data: null, error: { code: '401' } });

  assert.equal(incomplete.kind, 'onboarding');
  assert.equal(failed.kind, 'profile-error');
});

test('Client Home uses the shared valid Supabase credentials and legacy R2 photo route', () => {
  const source = fs.readFileSync(pagePath, 'utf8');
  const styles = fs.readFileSync(stylesPath, 'utf8');
  assert.equal(fs.existsSync(path.join(root, 'public', 'js', 'supabase-client.js')), false, 'one typed client (E2)');

  assert.equal(SUPABASE_ANON_KEY, FALLBACK_ANON_KEY);
  assert.match(source, /import \{ getSupabaseClient \} from '\.\.\/lib\/supabase\/client';/);
  assert.match(source, /\/api\/photos\//);
  assert.match(source, /photoUrl\('listing-photos', path, width\)/);
  assert.doesNotMatch(FALLBACK_ANON_KEY, /2102096444/);
});

test('an authenticated session with a failed profile query stays signed in and can retry', () => {
  const session = { user: { id: 'client-1', email: 'client@example.com' } };
  const failed = resolveClientHomeProfile(session, { data: null, error: { code: '401', message: 'Unauthorized' } });
  const recovered = resolveClientHomeProfile(session, { data: { role: 'client', onboarding_completed: true } });
  const source = fs.readFileSync(pagePath, 'utf8');

  assert.deepEqual(failed, { kind: 'profile-error', user: session.user });
  assert.equal(recovered.kind, 'ready');
  assert.match(source, /setAuthRetry\(\(current\) => current \+ 1\)/);
  assert.match(source, /onClick=\{retryAccount\}/);
  assert.match(source, /account\.kind === 'profile-error'/);
});
