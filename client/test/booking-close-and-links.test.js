const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTs } = require('./helpers/loadTs');

// A listing's page ends with links to the rules for booking (or buying) it,
// to staying safe and to the legal pages; its ✕ on phones closes the tab.

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const links = loadTs(path.join(root, 'components', 'booking', 'ListingLinks.tsx'), { mocks: { react: React } });
const ids = (file) => new Set(loadTs(path.join(root, 'lib', 'legal', file)).sections.map((section) => section.id));
const anchors = {
  '/terms': ids('termsContent.ts'),
  '/privacy': ids('privacyContent.ts'),
  '/support': new Set(loadTs(path.join(root, 'lib', 'support', 'support.ts')).HELP_ARTICLES.map((article) => `help-${article.id}`)),
};

test('every link opens a page or section that exists', () => {
  for (const saleOnly of [false, true]) {
    for (const [label, href] of links.listingLinkGroups(saleOnly).flatMap((group) => group.links)) {
      const [page, hash] = href.split('#');
      assert.ok(anchors[page], `${label}: ${page} is a page`);
      if (hash) assert.ok(anchors[page].has(hash), `${label}: ${href} is a section`);
    }
  }
});

test('the columns: Bookings, or Buying for a listing only for sale; then Safety and Legal', () => {
  const titles = (saleOnly) => links.listingLinkGroups(saleOnly).map((group) => group.title);
  assert.deepEqual(titles(false), ['Bookings', 'Safety', 'Legal']);
  assert.deepEqual(titles(true), ['Buying', 'Safety', 'Legal']);
  const legal = Object.fromEntries(links.listingLinkGroups(false)[2].links);
  assert.equal(legal['Community guidelines'], '/terms#prohibited-conduct');
  assert.equal(legal['Cookie policy'], '/privacy#cookies');
});

test('the links open in a tab of their own: after the details on a computer, after the booking card on a phone', () => {
  const html = renderToStaticMarkup(React.createElement(links.default, { saleOnly: false, place: 'end' }));
  assert.match(html, /^<footer class="listing-links on-end" aria-label="Help and policies">/);
  const anchorTags = html.match(/<a [^>]*>/g);
  assert.equal(anchorTags.length, 14);
  for (const tag of anchorTags) assert.match(tag, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /<a href="\/terms#cancellations-and-refunds" target="_blank" rel="noopener noreferrer">Cancellations and refunds<\/a>/);
  const page = read('pages', 'booking.tsx');
  assert.match(page, /<ListingDetails[\s\S]*?\/>\s*<ListingLinks saleOnly=\{kind\.isPropertySaleOnly\} place="details" \/>\s*<\/div>\s*<div className="col-side"/);
  assert.match(page, /<BookingWidget[\s\S]*?\/>\s*<\/div>\s*<ListingLinks saleOnly=\{kind\.isPropertySaleOnly\} place="end" \/>\s*<\/div>\s*\)\}/);
  const styles = read('components', 'booking', 'bookingStyles.ts');
  assert.match(styles, /\.listing-links\.on-details\{ display:none; \}/);
  assert.match(styles, /@media \(min-width:960px\)\{\s*\.booking-page \.listing-links\.on-details\{ display:grid; \}\s*\.booking-page \.listing-links\.on-end\{ display:none; \}/);
});

test('the ✕ closes the tab, or goes to the list when the browser keeps it open', () => {
  const page = read('pages', 'booking.tsx');
  assert.match(page, /const closeGallery = useCallback\(\(\) => \{\s*window\.close\(\);\s*if \(!window\.closed\) void router\.push\(browseHref\);\s*\}, \[router, browseHref\]\);/);
  assert.doesNotMatch(page, /document\.referrer/);
});
