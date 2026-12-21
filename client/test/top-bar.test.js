const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// The top bar on Stays and Properties (components/shell/TopBar.tsx): signed-in
// people on laptops and up get it in the sidebar's place.
const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const layout = loadTs(path.join(root, 'lib', 'accountRoleLayout.ts'));

test('only Stays, Properties and /marketplace get the top bar; the rail keeps its other pages', () => {
  for (const route of ['/stays', '/properties', '/marketplace']) {
    assert.equal(layout.usesTopBar(route, `${route}?category=hotel`), true, route);
    assert.equal(layout.usesIconRail(route, route), false, route);
  }
  for (const route of ['/analytics', '/calendar', '/list']) assert.equal(layout.usesIconRail(route, route), true, route);
  assert.equal(layout.usesIconRail('/booking', '/booking?listing=L1'), false, 'a listing page has no shell at all');
  for (const route of ['/host-home', '/client-home', '/bookings', '/chats', '/analytics', '/booking']) assert.equal(layout.usesTopBar(route, route), false, route);
});

test('the shell draws the bar in a slot of its own and keeps the sidebar mounted for the phone drawer', () => {
  const shell = read('components', 'shell', 'AppShell.tsx');
  assert.match(shell, /\{isTopBar && variant \? <TopBar variant=\{variant\} \/> : null\}\s*<main/);
  assert.match(shell, /\$\{isTopBar \? ' shell-topbar-layout' : ''\}/);
  const styles = read('components', 'shell', 'shellStyles.ts');
  assert.match(styles, /\.va-topbar \{ display: none; \}\s*@media \(min-width: 861px\) \{\s*\.shell-topbar-layout \{ --shell-top: 62px;/);
  assert.match(styles, /\.shell-topbar-layout > \.sidebar \{ display: none; \}/);
  // The page fits under the bar instead of scrolling by its height.
  assert.match(read('components', 'marketplace', 'marketplaceStyles.ts'), /height:calc\(100vh - var\(--shell-top, 0px\)\); overflow:hidden;/);
});

test('hosts and clients get the same bar; clients without the host pages, but with List a space', () => {
  const bar = read('components', 'shell', 'TopBar.tsx');
  assert.match(bar, /\[\{ key: 'calendar', href: '\/calendar', label: 'Calendar' \}, \{ key: 'bookings', href: '\/bookings', label: 'Bookings' \}, \{ key: 'analytics', href: '\/analytics', label: 'Analytics' \}\]\s*: \[\{ key: 'bookings', href: '\/bookings', label: 'Bookings' \}\]/);
  assert.match(bar, /<Link href=\{host \? '\/list' : BECOME_HOST_HREF\} className="va-topbar-cta" aria-label="List a space"/, 'List a space makes a client a host');
  assert.match(bar, /\.\.\.\(host \? \[\{ href: '\/host-home\?view=my-listings', label: 'My Listings' \}, \{ href: '\/pricing', label: 'Premium' \}\] : \[\]\)/);
  assert.match(read('lib', 'becomeHost', 'becomeHost.ts'), /BECOME_HOST_HREF = '\/client-home\?setup=host'/);
});

test('the other side opens a menu of its categories, and the account menu is the sidebars\' own', () => {
  const bar = read('components', 'shell', 'TopBar.tsx');
  assert.match(bar, /const other = otherSide\(sideOfPage\(router\.pathname, router\.asPath\) \|\| DEFAULT_SIDE\);/);
  assert.match(bar, /\{PICKER_TILES\[other\]\.map\(\(tile\) => \(\s*<Link key=\{tile\.value\} href=\{marketplaceHref\(tile\.category, tile\.path, \{\}, other\)\}/);
  assert.match(bar, /tile\.value === 'all' \? `All \$\{SIDES\[other\]\.label\.toLowerCase\(\)\}` : tile\.label/);
  assert.match(bar, /<AccountMenuList[\s\S]*?ids=\{false\}/, 'no second copy of the sidebar\'s ids on the page');
  assert.match(bar, /<Badge count=\{counts\.notifications\} \/>/);
  assert.match(bar, /<Badge count=\{counts\.chats\} \/>/);
  assert.match(bar, /<a href="\/support" \{\.\.\.newTabProps\('\/support'\)\}/, 'Help opens in a new tab, as from the sidebar');
  // Menus close on a new page, outside, or Escape.
  assert.match(bar, /useEffect\(\(\) => \{ setOpen\(null\); \}, \[router\.asPath\]\);/);
  assert.match(bar, /if \(event\.key === 'Escape'\) setOpen\(null\);/);
});
