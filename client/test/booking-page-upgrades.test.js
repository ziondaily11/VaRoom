const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTs } = require('./helpers/loadTs');

// The listing page opens in a new tab with no shell, shows every photo as a
// thumbnail under the gallery, has its map under the description, and opens
// with the minimum stay already chosen.

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const bl = loadTs(path.join(root, 'lib', 'booking', 'bookingListing.ts'));
const days = (from, count) => Array.from({ length: count }).reduce((list) => [...list, list.length ? bl.nextDay(list[list.length - 1]) : from], []);
const calendar = (open, booked = []) => ({ open: new Set(open), unavailable: new Set(booked), roomsLeft: new Map(), slots: new Map(), prices: new Map() });

test('the first stay of the minimum length, from the earliest open day', () => {
  const open = days('2026-12-20', 11);
  assert.deepEqual({ ...bl.firstStay(calendar(open), 2) }, { start: '2026-12-20', end: '2026-12-22' }, 'two nights');
  assert.deepEqual({ ...bl.firstStay(calendar(open), 1) }, { start: '2026-12-20', end: '2026-12-21' }, 'one night');
  assert.deepEqual({ ...bl.firstStay(calendar([...open].reverse()), 1) }, { start: '2026-12-20', end: '2026-12-21' }, 'the earliest, whatever the order');
  assert.deepEqual({ ...bl.firstStay(calendar(open, ['2026-12-21']), 2) }, { start: '2026-12-22', end: '2026-12-24' }, 'a booked night moves it on');
  assert.deepEqual({ ...bl.firstStay(calendar(['2026-12-20', '2026-12-21']), 2) }, { start: '2026-12-20', end: '2026-12-22' }, 'the check-out day need not be open');
  assert.deepEqual({ ...bl.firstStay(calendar(open, ['2026-12-22']), 2, 1) }, { start: '2026-12-23', end: '2026-12-25' }, 'its cleaning day must be free');
  assert.equal(bl.firstStay(calendar(['2026-12-20']), 2), null, 'nothing long enough');
  assert.equal(bl.firstStay(calendar([]), 1), null);
});

function renderWidget(details, category = 'airbnb') {
  const widget = loadTs(path.join(root, 'components', 'booking', 'BookingWidget.tsx'), {
    mocks: { react: React, 'next/link': { __esModule: true, default: (props) => React.createElement('a', { href: props.href }, props.children) }, '../../lib/auth/AuthProvider': { useAuth: () => ({ profile: null }) } },
  });
  const listing = { id: 'L1', title: 'Loft', host_id: 'H1', category, listing_purpose: null, availability_status: 'available', live_until: '2999-01-01T00:00:00Z', host: {}, listing_booking_details: [{ price_amount: 1000, price_unit: 'night', ...details }] };
  const kind = bl.bookingKind(listing);
  const open = days(bl.todayString(), 60);
  return renderToStaticMarkup(React.createElement(widget.default, {
    listing, kind, rating: null, calendar: calendar(open), documents: { documents: [], loaded: true }, dining: null, isOwner: false,
    onBook: async () => null, onOpenTable: () => {}, onMessageHost: () => {},
  }));
}

test('the calendar opens with the minimum stay chosen from today (one night without a minimum)', () => {
  const [today, , twoNights] = days(bl.todayString(), 3);
  const two = renderWidget({ min_stay_nights: 2 });
  assert.match(two, new RegExp(`${bl.dayLabel(today)} → ${bl.dayLabel(twoNights)} · 2 nights`));
  assert.match(two, /id="details-box"[\s\S]*2 nights[\s\S]*Total/, 'priced at once');
  assert.match(renderWidget({}), / · 1 night</, 'one night when there is no minimum');
  assert.match(renderWidget({ price_unit: 'hour' }, 'venue'), /Pick a date\./, 'hourly venues pick their own date');
});

test('the calendar follows a chosen stay that starts in a later month', () => {
  const calendarSource = read('components', 'booking', 'BookingCalendar.tsx');
  assert.match(calendarSource, /if \(start !== shownStart\) \{\s*setShownStart\(start\);\s*if \(start && monthIndex\(monthOf\(start\)\) !== monthIndex\(view\)\) setView\(monthOf\(start\)\);/);
});

test('every slide has a square thumbnail under the gallery; a tap shows that slide', () => {
  const gallery = loadTs(path.join(root, 'components', 'booking', 'BookingGallery.tsx'), { mocks: { react: React } });
  const like = { ready: true, loading: false, liked: false, count: 0 };
  const render = (photoUrls, video) => renderToStaticMarkup(React.createElement(gallery.default, { title: 'Loft', photoUrls, video, like, onToggleLike: () => {}, onClose: () => {} }));
  const html = render(['a.jpg', 'b.jpg', 'c.jpg'], { videoUrl: 'v.mp4', thumbnailUrl: 'v.jpg' });
  assert.match(html, /class="gallery-carousel has-thumbs"/);
  const thumbs = html.match(/<button[^>]*class="gallery-thumb[^"]*"[^>]*>/g);
  assert.equal(thumbs.length, 4, 'the video and three photos');
  assert.match(thumbs[0], /class="gallery-thumb active"/);
  assert.match(thumbs[0], /aria-label="Show the video"/);
  assert.deepEqual(thumbs.slice(1).map((tag) => /aria-label="([^"]+)"/.exec(tag)[1]), ['Show photo 1', 'Show photo 2', 'Show photo 3']);
  assert.match(html, /<img src="b\.jpg" alt="" draggable="false"/);
  assert.doesNotMatch(render(['a.jpg'], null), /gallery-thumbs|has-thumbs/, 'one photo: no strip');
  assert.match(read('components', 'booking', 'BookingGallery.tsx'), /onClick=\{\(\) => goTo\(index\)\}/);
});

test('the map follows the details and "View on map" scrolls to it', () => {
  const details = read('components', 'booking', 'ListingDetails.tsx');
  assert.match(details, /<Description [^\n]*\/>\r?\n\s*\{isOfficeShop\r?\n/, 'amenities (or the commercial sections) come right after the description');
  assert.doesNotMatch(details, /<ListingMap /);
  assert.match(read('pages', 'booking.tsx'), /<div className="col-wide">\s*<ListingMap listingId=\{listing\.id\} \/>/);
  assert.match(details, /href=\{`#\$\{LISTING_MAP_ID\}`\}/);
  assert.match(details, /document\.getElementById\(LISTING_MAP_ID\)\?\.scrollIntoView\(/);
  assert.doesNotMatch(details, /google\.com\/maps/, 'no longer leaves the page');
  const map = read('components', 'booking', 'ListingMap.tsx');
  assert.match(map, /observeNearView\(box\.current, \(\) => setNear\(true\)\)/, 'Google Maps loads only near the screen');
  assert.match(map, /<LocationPanel target=\{near \? \{ kind: 'listing', id: listingId \} : undefined\} cooperative \/>/);
  // In the page, plain scrolling scrolls the page; the map card and /map keep greedy gestures.
  assert.match(read('components', 'maps', 'LocationMap.tsx'), /gestureHandling: cooperative \? 'cooperative' : 'greedy',/);
  assert.match(read('components', 'maps', 'MapIllustration.tsx'), /if \(cooperative && !event\.ctrlKey && !event\.metaKey\) return;/);
  assert.match(read('components', 'maps', 'locationStyles.ts'), /\.vr-loc-illustration\.is-cooperative \{ touch-action:pan-y; \}/);
});

test('a listing page opens in a new tab from every list that links to it; visitors sign in in the same tab', () => {
  const calls = [];
  const tab = loadTs(path.join(root, 'lib', 'navigation', 'listingTab.ts'), { globals: { window: { open: (...args) => calls.push(args) } } });
  tab.openListingTab('/booking?listing=L1');
  assert.deepEqual(calls, [['/booking?listing=L1', '_blank', 'noopener']]);
  assert.deepEqual({ ...tab.LISTING_TAB }, { target: '_blank', rel: 'noopener' });

  assert.match(read('components', 'marketplace', 'MarketplacePage.tsx'), /if \(userId\) openListingTab\(target\);\s*else router\.push\(loginUrl\(target\)\);/);
  assert.match(read('components', 'hostProfile', 'HostProfile.tsx'), /if \(viewerId\) openListingTab\(href\); else void router\.push\(loginUrl\(href\)\);/);
  assert.match(read('components', 'profile', 'HostListings.tsx'), /if \(href\.startsWith\('\/booking'\)\) openListingTab\(href\); else void router\.push\(href\);/, 'a draft still opens the wizard here');
  assert.match(read('components', 'profile', 'SavedListings.tsx'), /onOpen=\{openListingTab\}/);
  for (const file of [['components', 'clientHome', 'NextTripCard.tsx'], ['components', 'hostHome', 'FeedCard.tsx'], ['pages', 'client-home.tsx']]) {
    assert.match(read(...file), /href=\{`\/booking\?listing=[^`]+`\}[^>]*\{\.\.\.LISTING_TAB\}/, file.join('/'));
  }
  // No click anywhere loads a listing page in the same tab.
  const sources = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (/\.tsx?$/.test(entry.name)) sources.push([full, fs.readFileSync(full, 'utf8')]);
  });
  ['components', 'pages', 'lib'].forEach((dir) => walk(path.join(root, dir)));
  for (const [file, source] of sources) assert.doesNotMatch(source, /router\.push\(`\/booking\?/, path.relative(root, file));
});
