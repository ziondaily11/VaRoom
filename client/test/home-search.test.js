const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// Both Homes search as Stays and Properties do (components/marketplace/SearchBox.tsx),
// and the sidebars have one Marketplace item in place of Stays and Properties.

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('both Homes use the Marketplace search box: typing suggests, Enter searches', () => {
  const pages = [[read('pages', 'client-home.tsx'), 'setSearch', 'setTerm'], [read('pages', 'host-home.tsx'), 'setSearchDraft', 'setSearchTerm']];
  for (const [page, draft, term] of pages) {
    assert.doesNotMatch(page, /<input\b|setTimeout\(\(\) => set(Term|SearchTerm)/, 'no box of its own, and no typing timer');
    assert.match(page, new RegExp(`const typeSearch = \\(value: string\\) => \\{ ${draft}\\(value\\); if \\(!value\\.trim\\(\\)\\) ${term}\\(''\\); \\};`), 'an emptied box shows the feed again');
    assert.match(page, new RegExp(`if \\(pick\\.kind === 'search'\\) \\{ ${draft}\\(pick\\.q\\); ${term}\\(pick\\.q`));
    assert.match(page, /else if \(pick\.kind === 'place'\) openListingTab\(`\/booking\?listing=\$\{encodeURIComponent\(pick\.id\)\}`\);/, 'a place opens in its own tab, as a card does');
    assert.match(page, /else if \(pick\.kind === 'host'\) void router\.push\(hostProfilePath\(pick\.id, pick\.username\)\);/);
    assert.match(page, /else void router\.push\(marketplaceHref\(category, \[\], \{ area: pick\.area \}, side \|\| undefined\)\);/, 'Home has no area filter: the area opens on its side');
    assert.match(page, /search=\{\{ side: side \|\| DEFAULT_SIDE, q: '', category, guests: '' \}\}/, 'suggestions from Home’s side and category');
    assert.match(page, /userId=\{[^}]+\} shortcut /, 'Ctrl K comes to the box');
  }
  assert.match(read('pages', 'host-home.tsx'), /mine=\{mode === 'mine'\}/, 'My Listings: the host’s own, no suggestions from everyone’s');
});

test('an area opens on its side, in the category Home shows', () => {
  const { marketplaceHref } = loadTs(path.join(root, 'lib', 'marketplace', 'drilldown.ts'));
  assert.equal(marketplaceHref('all', [], { area: 'Kilimani' }, 'stays'), '/stays?area=Kilimani');
  assert.equal(marketplaceHref('office', [], { area: 'Upper Hill' }, 'properties'), '/properties?area=Upper+Hill&category=office');
});

test('the search box brings its own styles, so it looks the same on every page', () => {
  const box = read('components', 'marketplace', 'SearchBox.tsx');
  assert.match(box, /<style dangerouslySetInnerHTML=\{\{ __html: SEARCH_BOX_STYLES \}\} \/>/);
  const css = box.slice(box.indexOf('const SEARCH_BOX_STYLES'));
  // Every rule starts from the box: Host Home resets every element's margin and every button's background.
  assert.doesNotMatch(css, /^\s*\.mkt-(suggest|search-)/m);
  assert.match(css, /--sb-ink:var\(--ink, #24211E\); --sb-muted:var\(--muted, #6B665E\);/, 'the page’s ink and muted where it has them');
  assert.match(css, /html\[data-theme="dark"\] \.mkt-search\{ --sb-ink:var\(--ink, #F2F2F2\); --sb-muted:var\(--muted, #9A9AA0\); --sb-card:var\(--card, #141414\); \}/);
  // My Listings reads nothing from everyone's listings.
  assert.match(box, /if \(mine \|\| !open \|\| words\.length < MIN_LETTERS\) return undefined;/);
  assert.match(box, /const shown = !mine && /);
  const marketplace = read('components', 'marketplace', 'marketplaceStyles.ts');
  assert.match(marketplace, /\.marketplace-page \.mkt-search\{ flex:0 1 420px; \}/, 'the page keeps only its layout for the box');
  assert.doesNotMatch(marketplace, /\.mkt-suggest-row|\.mkt-search-key|\.mkt-search input/);
  // The list opens over the feed below the Homes' bars, cards included (Host Home lifts each card's head to 10).
  assert.match(read('pages', 'ClientHome.module.css'), /\.topbar \{\s*\/\*[^*]*\*\/\s*position: relative;\s*z-index: 100;/);
  assert.match(read('components', 'hostHome', 'hostHomeStyles.ts'), /\.host-home-page \.topbar\{\s*\/\*[^*]*\*\/\s*position:relative; z-index:100;/);
  // One line round the box when focused: the pages' own focus outline (Host Home's, the Marketplace's) stays off it.
  assert.match(css, /\.mkt-search input:focus, \.mkt-search input:focus-visible\{ outline:none; border-color:var\(--sb-ink\); \}/);
  assert.doesNotMatch(css, /box-shadow:0 0 0 3px/);
});

test('one Marketplace item: straight to the side used last, else /marketplace decides', () => {
  const values = new Map();
  const localStorage = { getItem: (key) => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)) };
  const sides = loadTs(path.join(root, 'lib', 'marketplace', 'sides.ts'), { globals: { window: { localStorage } } });
  assert.equal(sides.marketplacePath('u1'), '/marketplace');
  sides.rememberSide('u1', 'properties');
  assert.equal(sides.marketplacePath('u1'), '/properties');
  assert.equal(sides.marketplacePath('u2'), '/marketplace', 'each account has its own');

  const client = read('components', 'shell', 'ClientSidebar.tsx');
  assert.match(client, /href="\/marketplace"\s*className=\{`nav-item \$\{activeNav === 'marketplace' \? 'active' : ''\}`\}\s*data-nav="marketplace"/);
  assert.match(client, /onClick=\{\(e\) => handleNav\(e, marketplacePath\(user\?\.id \|\| null\)\)\}/);
  assert.doesNotMatch(client, /SIDE_KEYS|SideIcon/);
  assert.equal(fs.existsSync(path.join(root, 'components', 'shell', 'SideIcon.tsx')), false);

  const nav = loadTs(path.join(root, 'lib', 'navigation', 'activeNav.ts'));
  assert.equal(nav.sideOfPage('/properties', '/properties?page=2'), 'properties', 'the top bar still knows the side');
  assert.equal(nav.sideOfPage('/marketplace', '/marketplace'), '');
  assert.match(read('components', 'shell', 'TopBar.tsx'), /const other = otherSide\(sideOfPage\(router\.pathname, router\.asPath\) \|\| DEFAULT_SIDE\);/);

  // Hosts who pinned Stays or Properties still start there; the pin shows on the Marketplace row.
  const startPage = loadTs(path.join(root, 'lib', 'navigation', 'startPage.ts'));
  assert.equal(startPage.signInHome({ role: 'host', start_page: '/stays' }), '/stays');
  assert.match(read('components', 'shell', 'StartPagePin.tsx'), /const saved = stored === '\/stays' \|\| stored === '\/properties' \? '\/marketplace' : stored;/);
});
