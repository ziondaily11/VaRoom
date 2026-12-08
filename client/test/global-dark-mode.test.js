const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const clientRoot = path.resolve(__dirname, '..');

test('varoom-dark-theme.css defines true #000000 canvas and X Lights Out tokens', () => {
  const css = fs.readFileSync(path.join(clientRoot, 'public', 'js', 'varoom-dark-theme.css'), 'utf8');

  // Verify core surfaces are pitch black #000000
  assert.match(css, /--paper:\s*#000000;/, 'var(--paper) must be #000000');
  assert.match(css, /--white:\s*#000000;/, 'var(--white) in dark mode must be #000000');
  assert.match(css, /--surface:\s*#000000;/, 'var(--surface) must be #000000');
  assert.match(css, /\[data-theme="dark"\] body\s*\{\s*background:\s*#000000 !important;/, 'Dark body must be #000000');
  assert.match(css, /--line:\s*rgba\(255,255,255,\.12\);/, 'Divider lines must be visible against black');

  // Verify text tokens
  assert.match(css, /--ink:\s*#E7E9EA;/, 'Primary text must be crisp light');
  assert.match(css, /--muted:\s*#71767b;/, 'Muted text must have sufficient contrast');

  // Verify no warm-brown legacy variables in core tokens
  assert.doesNotMatch(css, /--paper:\s*#0F0D0D;/, 'Old #0F0D0D must be removed from --paper');
  assert.doesNotMatch(css, /--white:\s*#0F0D0D;/, 'Old #0F0D0D must be removed from --white');
  assert.doesNotMatch(css, /--paper:\s*#15100F;/, 'Old #15100F must not be in tokens');
  assert.doesNotMatch(css, /--white:\s*#241C1A;/, 'Old #241C1A must not be in tokens');
});

test('_document.js and _app.js avoid FOUC with true black background', () => {
  const docJs = fs.readFileSync(path.join(clientRoot, 'pages', '_document.tsx'), 'utf8');
  assert.match(docJs, /html\[data-theme="dark"\]\{background:#000000;color-scheme:dark\}/, '_document.js anti-FOUC must use #000000');
  assert.match(docJs, /html\[data-theme="dark"\] body\{background:#000000\}/, '_document.js body anti-FOUC must use #000000');

  const appJs = fs.readFileSync(path.join(clientRoot, 'pages', '_app.tsx'), 'utf8');
  assert.match(appJs, /html\[data-theme="dark"\],\s*html\[data-theme="dark"\] body,\s*html\[data-theme="dark"\] #__next\s*\{\s*background:\s*#000000;/, '_app.js must use #000000 for dark canvas');
  assert.match(appJs, /--color-bg:\s*#000000;/, '_app.js design tokens must include dark #000000');
});

test('deleted Payments route stays excluded from global dark mode', () => {
  const { resolveTheme, FORCED_LIGHT_ROUTES } = require('./helpers/loadTs').loadTs(path.join(clientRoot, 'lib', 'theme.ts'));
  assert.ok(FORCED_LIGHT_ROUTES.includes('/payments'));
  assert.equal(resolveTheme('/payments', 'dark', true), 'light');
  assert.equal(resolveTheme('/payments/', 'dark', true), 'light');
  const docJs = fs.readFileSync(path.join(clientRoot, 'pages', '_document.tsx'), 'utf8');
  const appJs = fs.readFileSync(path.join(clientRoot, 'pages', '_app.tsx'), 'utf8');
  // Wiring: _document paints with the generated script, _app re-applies on navigation.
  assert.match(docJs, /dangerouslySetInnerHTML=\{\{ __html: themeBootScript \}\}/);
  assert.match(docJs, /const themeBootScript = buildThemeBootScript\(\);/);
  assert.match(appJs, /Router\.events\.on\('routeChangeStart', onStart\)/);
});

// A tiny document root for the theme functions.
function themeRoot() {
  const attrs = {};
  return {
    writes: 0, style: {}, getAttribute: (name) => (name in attrs ? attrs[name] : null), hasAttribute: (name) => name in attrs,
    setAttribute(name, value) { this.writes += 1; attrs[name] = value; }, removeAttribute(name) { this.writes += 1; delete attrs[name]; },
  };
}

test('the pre-paint script and route changes apply the same theme rules', () => {
  const theme = require('./helpers/loadTs').loadTs(path.join(clientRoot, 'lib', 'theme.ts'));
  const vm = require('node:vm');
  const runBoot = (pathname, saved, prefersDark) => {
    const root = themeRoot();
    vm.runInNewContext(theme.themeBootScript(), {
      window: { location: { pathname }, matchMedia: () => ({ matches: prefersDark }) },
      localStorage: { getItem: () => saved },
      document: { documentElement: root },
    });
    return root.getAttribute('data-theme');
  };
  for (const [pathname, saved, prefersDark] of [['/payments/', 'dark', true], ['/', 'dark', true], ['/property-news/abc', 'dark', false], ['/bookings', 'dark', false], ['/bookings', null, true], ['/bookings', 'light', true], ['/pricing', null, false], ['/pricing', 'light', true]]) {
    assert.equal(runBoot(pathname, saved, prefersDark), theme.resolveTheme(pathname, saved, prefersDark), `${pathname} ${saved}`);
  }

  const root = themeRoot();
  const doc = { documentElement: root };
  const withWindow = require('./helpers/loadTs').loadTs(path.join(clientRoot, 'lib', 'theme.ts'), {
    globals: { window: { localStorage: { getItem: () => 'dark' }, matchMedia: () => ({ matches: false }) } },
  });
  assert.equal(withWindow.applyTheme('/bookings', doc), true);
  assert.equal(root.getAttribute('data-theme'), 'dark');
  assert.equal(root.style.colorScheme, 'dark');
  assert.equal(withWindow.applyTheme('/settings?tab=1', doc), false, 'no write when unchanged');
  assert.equal(withWindow.applyTheme('/payments', doc), true);
  assert.equal(root.getAttribute('data-theme'), 'light');
  assert.equal(root.hasAttribute('data-theme-fixed'), true, 'a page without modes is marked, so the global light theme leaves it alone');
  assert.equal(withWindow.applyTheme('/bookings', doc), true);
  assert.equal(root.hasAttribute('data-theme-fixed'), false);
});

test('global light theme: one light white (#FAFAFA) for pages with modes; pages without modes and dark mode unchanged', () => {
  const theme = require('./helpers/loadTs').loadTs(path.join(clientRoot, 'lib', 'theme.ts'));
  assert.equal(theme.LIGHT_WHITE, '#FAFAFA');
  const vm = require('node:vm');
  const boot = (pathname) => {
    const root = themeRoot();
    vm.runInNewContext(theme.themeBootScript(), { window: { location: { pathname }, matchMedia: () => ({ matches: false }) }, localStorage: { getItem: () => 'light' }, document: { documentElement: root } });
    return root;
  };
  assert.equal(boot('/').hasAttribute('data-theme-fixed'), true, 'the landing page keeps its own whites');
  assert.equal(boot('/bookings').hasAttribute('data-theme-fixed'), false);

  const appJs = fs.readFileSync(path.join(clientRoot, 'pages', '_app.tsx'), 'utf8');
  assert.match(appJs, /--va-light: \$\{LIGHT_WHITE\};/, 'one global token');
  assert.match(appJs, /html\[data-theme="light"\]:not\(\[data-theme-fixed\]\), html\[data-theme="light"\]:not\(\[data-theme-fixed\]\) body \{\s*background: var\(--va-light\);/);
  const docJs = fs.readFileSync(path.join(clientRoot, 'pages', '_document.tsx'), 'utf8');
  assert.match(docJs, /html\{background:#FAFAFA;color-scheme:light\}html\[data-theme-fixed\]\{background:#FFFFFF\}/, 'first paint: #FAFAFA, or white on pages without modes');

  // Light whites of pages with modes use the token; their dark values are untouched.
  const read = (...p) => fs.readFileSync(path.join(clientRoot, ...p), 'utf8');
  const shell = read('components', 'shell', 'shellStyles.ts');
  assert.match(shell, /--layout-bg: var\(--va-light\);[\s\S]*--layout-bg: #000000;/);
  for (const file of [['components', 'bookings', 'bookingsStyles.ts'], ['components', 'marketplace', 'marketplaceStyles.ts'], ['components', 'profile', 'profileStyles.ts'], ['components', 'notifications', 'notificationsStyles.ts']]) {
    const css = read(...file);
    assert.match(css, /--paper:var\(--va-light\);/, file.join('/'));
    assert.doesNotMatch(css, /--paper:#F7F6F3;/, file.join('/'));
  }
  assert.match(read('public', 'js', 'chats.css'), /--white:var\(--va-light\);/);
  assert.match(read('styles', 'admin.css'), /\.admin-dashboard,\s*\.admin-login \{[^}]*--adm-bg: var\(--va-light, #FAFAFA\);/, 'the admin canvas is the one light white');
  // Pages without modes keep their whites.
  assert.match(read('components', 'onboarding', 'onboardingStyles.ts'), /--card:#FFFFFF/);
});

test('HostLayout and ClientLayout use X Lights Out tokens', () => {
  const hostLayout = fs.readFileSync(path.join(clientRoot, 'components', 'shell', 'shellStyles.ts'), 'utf8');
  assert.match(hostLayout, /--layout-bg:\s*#000000;/, 'HostLayout must use #000000');
  assert.match(hostLayout, /--layout-ink:\s*#FFFFFF;/, 'HostLayout text must be #FFFFFF');
  assert.match(hostLayout, /--layout-popover-bg:\s*#000000;/, 'HostLayout popovers must be #000000');

  const clientLayout = fs.readFileSync(path.join(clientRoot, 'components', 'shell', 'shellStyles.ts'), 'utf8');
  assert.match(clientLayout, /--layout-bg:\s*#000000;/, 'ClientLayout must use #000000');
  assert.match(clientLayout, /--layout-ink:\s*#FFFFFF;/, 'ClientLayout text must be #FFFFFF');
  assert.match(clientLayout, /--layout-popover-bg:\s*#000000;/, 'ClientLayout popovers must be #000000');
});

test('admin.css and the analytics styles support dark mode with #000000 canvas', () => {
  const adminCss = fs.readFileSync(path.join(clientRoot, 'styles', 'admin.css'), 'utf8');
  const adminDark = adminCss.match(/\[data-theme="dark"\] \.admin-dashboard,\s*\[data-theme="dark"\] \.admin-login \{([^}]*)\}/)[1];
  assert.match(adminDark, /--adm-bg:\s*#000000;/, 'admin.css canvas must be #000000');
  assert.match(adminDark, /--adm-surface:\s*#000000;/, 'admin.css surface must be #000000');
  assert.doesNotMatch(adminCss, /--admin-canvas:\s*#120F0F;/, 'Old #120F0F must be removed from admin.css');

  const analyticsCss = fs.readFileSync(path.join(clientRoot, 'components', 'analytics', 'analyticsStyles.ts'), 'utf8');
  assert.match(analyticsCss, /const DARK = `--canvas:#000;/, 'Analytics must use a #000000 canvas in dark mode');
  assert.match(analyticsCss, /:root\[data-theme="dark"\] \.va-analytics[^{]*\{\$\{DARK\}\}/, 'The dark tokens apply under data-theme="dark"');
});

test('Legacy pages define consistent true black tokens', () => {
  const legacyDir = path.join(clientRoot, 'components');
  const pagesToCheck = [
    path.join('booking', 'bookingStyles.ts'),
    path.join('hostHome', 'hostHomeStyles.ts'),
    path.join('listWizard', 'listWizardStyles.ts')
  ];

  for (const pageName of pagesToCheck) {
    const filePath = path.join(legacyDir, pageName);
    assert.ok(fs.existsSync(filePath), `${pageName} must exist`);
    const content = fs.readFileSync(filePath, 'utf8');

    // Confirm that old warm browns are gone from dark token blocks
    assert.doesNotMatch(content, /--paper:\s*#15100F;/, `${pageName} must not contain old --paper: #15100F`);
    assert.doesNotMatch(content, /--white:\s*#241C1A;/, `${pageName} must not contain old --white: #241C1A`);
    assert.doesNotMatch(content, /--paper:\s*#120D0C;/, `${pageName} must not contain old --paper: #120D0C`);
  }
});

test('Light mode tokens remain intact and untouched', () => {

  const appJs = fs.readFileSync(path.join(clientRoot, 'pages', '_app.tsx'), 'utf8');
  assert.match(appJs, /:root\s*\{[\s\S]*--color-bg:\s*#f7f3ec;[\s\S]*--color-surface:\s*#fffdfb;/, 'Light mode design tokens in _app.js must remain intact');

  const clientHomeCss = fs.readFileSync(path.join(clientRoot, 'pages', 'ClientHome.module.css'), 'utf8');
  assert.match(clientHomeCss, /--ink, #0f1419|--muted, #536471/, 'Native Client Home light mode tokens must remain intact');
});

test('Landing page is exempted from global dark mode and CTA buttons have high contrast', () => {
  const { resolveTheme, isForcedLight } = require('./helpers/loadTs').loadTs(path.join(clientRoot, 'lib', 'theme.ts'));
  assert.equal(isForcedLight('/'), true, 'the landing page must stay light');
  assert.equal(resolveTheme('/', 'dark', true), 'light');
  // Property News follows the theme (it has its own dark newspaper).
  assert.equal(resolveTheme('/property-news', 'dark', true), 'dark');
  assert.equal(resolveTheme('/property-news', 'light', true), 'light');
  assert.equal(resolveTheme('/bookings', 'dark', false), 'dark');
  assert.equal(resolveTheme('/bookings', 'system', true), 'dark');

  const appJs = fs.readFileSync(path.join(clientRoot, 'pages', '_app.tsx'), 'utf8');
  assert.match(appJs, /html\[data-theme="dark"\] \.va-button-primary[\s\S]*color:\s*#0F1419 !important;/, 'Dark primary buttons must have dark text');
  assert.match(appJs, /\.landing-cta:not\(\.landing-cta-secondary\),[\s\S]*background:\s*#111111 !important;/, 'Landing CTA must preserve vintage #111111');

  // lib/theme.ts is the only place that decides it: _document applies it before
  // the first paint and _app on every route change, so the page keeps no second
  // copy of the rules to disagree with.
  const indexTsx = fs.readFileSync(path.join(clientRoot, 'pages', 'index.tsx'), 'utf8');
  assert.doesNotMatch(indexTsx, /setAttribute\('data-theme'/, 'one source of truth for the theme');
  const documentTsx = fs.readFileSync(path.join(clientRoot, 'pages', '_document.tsx'), 'utf8');
  assert.match(documentTsx, /themeBootScript/, 'the pre-paint script keeps the landing page light');
});

test('Hero copy is one left-aligned block on every screen size', () => {
  const heroTsx = fs.readFileSync(path.join(clientRoot, 'components', 'landing', 'HeroSection.tsx'), 'utf8');
  assert.match(heroTsx, /hero-animated-content[^"]*items-start text-left md:flex-row/, 'Hero copy must align left');
  assert.doesNotMatch(heroTsx, /max-\[639px\]:(text-center|items-center|justify-center)/, 'Mobile must not re-centre the hero copy');
  for (const part of ['hero-headline', 'hero-subtitle', 'hero-cta']) assert.match(heroTsx, new RegExp(part));

  const indexTsx = fs.readFileSync(path.join(clientRoot, 'pages', 'index.tsx'), 'utf8');
  assert.doesNotMatch(indexTsx, /text-align:\s*center !important/, 'index.tsx must not centre the hero on mobile');
});
