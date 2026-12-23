const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTs } = require('./helpers/loadTs');

// A listing's page ends with links to the rules for booking (or buying) it,
// to staying safe, to the legal pages and to VaRoom's social accounts; its ✕
// on phones closes the tab.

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

test('the links open in a tab of their own, at the end of the page', () => {
  const html = renderToStaticMarkup(React.createElement(links.default, { saleOnly: false }));
  assert.match(html, /^<footer class="listing-links" aria-label="Help and policies">/);
  const anchorTags = html.match(/<a [^>]*>/g);
  assert.equal(anchorTags.length, 16);
  for (const tag of anchorTags) assert.match(tag, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /<a href="\/terms#cancellations-and-refunds" target="_blank" rel="noopener noreferrer">Cancellations and refunds<\/a>/);
  assert.equal(read('pages', 'booking.tsx').match(/<ListingLinks /g).length, 1, 'one set of links');
});

test('Socials after Legal: Instagram and TikTok link to VaRoom; Facebook and LinkedIn are placeholders', () => {
  const { SOCIAL_LINKS } = loadTs(path.join(root, 'components', 'shell', 'socialIcons.ts'));
  assert.deepEqual(links.LISTING_SOCIALS.map(([name]) => name), ['Instagram', 'Facebook', 'LinkedIn', 'TikTok']);
  for (const [name, icon] of links.LISTING_SOCIALS) assert.match(icon, /^<svg [^>]*fill="currentColor" aria-hidden="true">/, `${name} has an icon`);
  const html = renderToStaticMarkup(React.createElement(links.default, { saleOnly: true }));
  assert.match(html, /<nav class="listing-links-group" aria-label="Legal">[\s\S]*<\/nav><nav class="listing-links-group" aria-label="Socials"><h2 class="listing-links-title">Socials<\/h2><ul class="listing-socials">/);
  for (const name of ['Instagram', 'TikTok']) {
    const href = SOCIAL_LINKS[name.toLowerCase()].replace(/&/g, '&amp;');
    assert.ok(html.includes(`<a class="listing-social" href="${href}" target="_blank" rel="noopener noreferrer" aria-label="${name}"><svg`), `${name} links to VaRoom's account`);
  }
  for (const name of ['Facebook', 'LinkedIn']) {
    assert.ok(html.includes(`<span class="listing-social is-soon" role="img" aria-label="${name} (coming soon)" title="Coming soon"><svg`), `${name} is a placeholder`);
  }
  assert.doesNotMatch(html, /facebook\.com|linkedin\.com/);
  const styles = read('components', 'booking', 'bookingStyles.ts');
  assert.match(styles, /@media \(min-width:640px\)\{ \.booking-page \.listing-links\{ grid-template-columns:repeat\(4,minmax\(0,1fr\)\); \} \}/);
  assert.match(styles, /\.booking-page \.listing-links \.listing-socials\{ flex-direction:row;/);
  assert.match(styles, /\.booking-page \.listing-social\.is-soon\{ opacity:\.4; cursor:default; \}/);
});

test('the details and the booking card side by side; the map, reviews and links full width under them', () => {
  const page = read('pages', 'booking.tsx');
  assert.match(page, /<div className="booking-top">\s*<div className="col-main" id="col-main">[\s\S]*?<ListingDetails[\s\S]*?\/>\s*<\/div>\s*<div className="col-side" id="col-side">\s*<BookingWidget[\s\S]*?\/>\s*<\/div>\s*<\/div>\s*<div className="col-wide">\s*<ListingMap listingId=\{listing\.id\} \/>\s*<ListingReviews kind=\{kind\} reviews=\{reviews\} resolveAvatar=\{resolveAvatar\} \/>\s*<\/div>\s*<ListingLinks saleOnly=\{kind\.isPropertySaleOnly\} \/>\s*<\/div>/);
  const styles = read('components', 'booking', 'bookingStyles.ts');
  // Computers: one scroll, the card kept in view beside the details until they
  // end: a sticky grid item sticks through its whole grid, so .booking-top
  // holds only the two columns.
  assert.match(styles, /\.booking-page\.page-shell\{ display:block; height:100vh; overflow-y:auto; overflow-x:hidden; \}/);
  assert.match(styles, /\.booking-page \.booking-top\{ display:grid; grid-template-columns:minmax\(0,1fr\) minmax\(360px,400px\); column-gap:32px; align-items:start; \}/);
  assert.match(styles, /\.booking-page \.col-side\{ position:sticky; top:var\(--side-top, 20px\); margin:0; \}/);
  assert.doesNotMatch(styles, /max-height:calc\(100vh - 40px\)/, 'the card never scrolls inside itself, so Book now is never hidden');
  assert.match(styles, /\.booking-page \.col-wide\{ margin:28px 0 0; \}/);
  assert.match(styles, /\.booking-page \.listing-links\{ margin:28px 0 0; \}/);
  assert.doesNotMatch(styles, /overscroll-behavior:contain/, 'scrolling past the card moves the page');
  // Phones: details, map and reviews, the booking card, then the links.
  assert.match(styles, /\.booking-page \.booking-top\{ display:contents; \}/);
  assert.match(styles, /\.booking-page \.col-wide\{ order:1;/);
  assert.match(styles, /\.booking-page \.col-side\{ order:2;/);
  assert.match(styles, /\.booking-page \.listing-links\{ order:3;/);
});

test('scrollbars show only under the pointer', () => {
  const styles = read('components', 'booking', 'bookingStyles.ts');
  assert.match(styles, /\.booking-page\.page-shell, \.booking-page \.gallery-thumbs\{ scrollbar-width:thin; scrollbar-color:transparent transparent; \}/);
  assert.match(styles, /\.booking-page\.page-shell:hover, \.booking-page \.gallery-thumbs:hover\{ scrollbar-color:var\(--line-strong\) transparent; \}/);
  assert.equal(styles.match(/scrollbar-color:var\(--line-strong\)/g).length, 1, 'no scrollbar is always shown');
});

test('the ✕ closes the tab, or goes to the list when the browser keeps it open', () => {
  const page = read('pages', 'booking.tsx');
  assert.match(page, /const closeGallery = useCallback\(\(\) => \{\s*window\.close\(\);\s*if \(!window\.closed\) void router\.push\(browseHref\);\s*\}, \[router, browseHref\]\);/);
  assert.doesNotMatch(page, /document\.referrer/);
});

test('a booking card taller than the window sticks by its bottom, so Book now stays in reach', () => {
  const page = read('pages', 'booking.tsx');
  assert.match(page, /const observer = new ResizeObserver\(\(\) => side\.style\.setProperty\('--side-top', `\$\{Math\.min\(20, shell\.clientHeight - side\.offsetHeight - 20\)\}px`\)\);/);
  assert.match(page, /observer\.observe\(side\);\s*observer\.observe\(shell\);\s*return \(\) => observer\.disconnect\(\);/);
});

test('computers: once the card has scrolled away, a header shows the title, the price and the button', () => {
  const bar = loadTs(path.join(root, 'components', 'booking', 'BookingBar.tsx'), { mocks: { react: React } });
  const kind = { details: { price_amount: 4500, price_unit: 'night' }, isProperty: false, supportsStay: true, isShortStay: true, isHourly: false, listingUnavailable: false };
  const html = renderToStaticMarkup(React.createElement(bar.default, { listing: { id: 'L1', title: 'Modern Loft' }, kind, photoUrl: 'cover.jpg' }));
  assert.match(html, /^<div class="booking-bar"[^>]*><div class="booking-bar-head"><img class="booking-bar-photo" src="cover\.jpg" alt="" loading="lazy" decoding="async"\/><p class="booking-bar-title">Modern Loft<\/p><\/div><div class="booking-bar-price"><strong>KSh 4,500 \/ night<\/strong><span class="is-title">Modern Loft<\/span><\/div><button type="button" class="booking-bar-btn">Book now<\/button><\/div>$/);
  const page = read('pages', 'booking.tsx');
  assert.match(page, /<div className="page-shell booking-page">\s*\{showable && listing && kind && <BookingBar listing=\{listing\} kind=\{kind\} photoUrl=\{photoUrls\[0\] \|\| null\} \/>\}\s*<div className="main-shell">/, 'first in the page, so it can stick to the top');
  assert.doesNotMatch(renderToStaticMarkup(React.createElement(bar.default, { listing: { id: 'L1', title: 'Modern Loft' }, kind, photoUrl: null })), /<img/, 'no photo: just the title');
  const styles = read('components', 'booking', 'bookingStyles.ts');
  assert.match(styles, /position:sticky; top:0; bottom:auto; height:68px; margin-bottom:-68px;/, 'stuck to the top of the scroll and taking no room');
  assert.match(styles, /\.booking-page \.booking-bar\.is-hidden\{ transform:translateY\(-110%\); \}/);
  assert.match(styles, /\.booking-page \.booking-bar-price \.is-title\{ display:none; \}/);
  assert.match(styles, /\.booking-page \.booking-bar-head\{ display:none; \}/, 'phones: no photo or title in the bottom bar');
  assert.match(styles, /\.booking-page \.booking-bar-photo\{ flex-shrink:0; width:44px; height:44px; border-radius:8px; object-fit:cover;/);
  assert.match(styles, /@media \(min-width:960px\)\{[\s\S]*?\.booking-page \.booking-bar-btn\{ border-radius:10px; \}/, 'the header button: 10px corners');
  assert.match(styles, /\.booking-page \.listing-map-section\{ scroll-margin-top:88px; \}/, '"View on map" lands below the header');
});

test('the bar\'s Book now jumps to the calendar and lands on the chosen day', () => {
  const bar = read('components', 'booking', 'BookingBar.tsx');
  assert.match(bar, /if \(kind\.isShortStay\) return 'Book now';/);
  assert.match(bar, /\(first\('\.picker-title'\) \|\| widget\)\.scrollIntoView\(/);
  assert.match(bar, /first\('\.cal-day\[aria-pressed="true"\]'\) \|\| first\('button\.cal-day:not\(:disabled\)'\) \|\| first\(/);
  assert.match(read('components', 'booking', 'bookingStyles.ts'), /\.booking-page \.picker-title\{[^}]*scroll-margin-top:16px; \}/);
});
