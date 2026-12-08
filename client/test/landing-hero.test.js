const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('the hero has one "Find a place" button to the marketplace, and no search fields', () => {
  const hero = read('components', 'landing', 'HeroSection.tsx');
  assert.match(hero, /<Link\s+href="\/marketplace"\s+data-magnetic/, 'client-side, no full reload');
  assert.match(hero, /<span>Find a place<\/span>/);
  for (const gone of [/Type of space/, /<span className=\{fieldLabel\}>Where/, /<select/, /AnimatedMenu/, /GPS-verified/, /<form/]) assert.doesNotMatch(hero, gone);
  assert.match(hero, /<h1\s+className="hero-headline /);
});

test('the headline is large, light and tight in the display face; the support line sits bottom-right', () => {
  const hero = read('components', 'landing', 'HeroSection.tsx');
  assert.match(hero, /text-\[clamp\(40px,7\.4vw,76px\)\] text-white tracking-\[-0\.045em\] leading-\[1\]/);
  assert.match(hero, /fontFamily: 'var\(--font-landing-display\)/);
  assert.match(hero, />\s*Every kind of space, one place to book&nbsp;it\.\s*</);
  assert.match(hero, /VaRoom brings homes, venues and workspaces across Kenya into one place\. Compare real listings, then book with confidence\./);
  assert.match(hero, /md:flex-row md:items-end md:justify-between/, 'copy left, support line right');
  const page = read('pages', 'index.tsx');
  assert.match(page, /Bricolage_Grotesque\(\{ subsets: \['latin'\], variable: '--font-landing-display' \}\)/);
  assert.match(page, /html:hover::-webkit-scrollbar-thumb \{ background: rgba/, 'the scrollbar shows only on hover');
  assert.match(page, /html::-webkit-scrollbar \{ width: 5px/);
});

test('the phone menu button is visible without hover (its own transparent background)', () => {
  const nav = read('components', 'landing', 'Navbar.tsx');
  assert.match(nav, /className="flex h-10 w-10 items-center justify-center rounded-full border border-white\/15 bg-white\/5 p-0 text-\[#f5efe7\]/);
  assert.match(nav, /aria-label="Open navigation menu"/);
});

test('the top bar has no shade; the phone menu stays outside it', () => {
  const nav = read('components', 'landing', 'Navbar.tsx');
  assert.match(nav, /className="hero-header-bar relative flex items-center justify-between py-1\.5/);
  assert.doesNotMatch(nav, /hero-header-bar[^"]*(?:bg-\[|shadow-|backdrop-blur)/, 'no black shade behind the logo, links and buttons');
  // The bar closes before the menu: a blurred ancestor would hold the fixed, full-screen menu inside it.
  assert.match(nav, /<Menu size=\{20\} \/>\s*<\/button>\s*<\/div>\s*<\/div>[\s\S]*id="mobile-navigation-menu"/, 'menu after the bar');
  assert.match(nav, /landing-cta-secondary landing-cta-compact/);
  assert.match(read('pages', 'index.tsx'), /\.hero-header \.landing-cta,\s*\.hero-header \.landing-cta-secondary \{\s*border-radius: 12px !important;/);
});

test('the night hero: light top bar, dark fallback colour, phone crop', () => {
  const page = read('pages', 'index.tsx');
  assert.match(page, /\.hero-nav-link \{[\s\S]*?color: #f5efe7;/);
  assert.match(page, /\.hero-header \.landing-cta\.landing-cta-primary \{\s*background: #f5efe7 !important;/);
  assert.match(page, /overflow-hidden z-0 bg-\[#12141c\]"/, 'white text is readable before the photo arrives');
  assert.match(page, /<source media="\(max-width: 767px\)" srcSet=\{heroPhone\.src\} \/>/);
  assert.match(read('components', 'landing', 'Navbar.tsx'), /className="text-\[#f5efe7\]"[\s\S]*?Room/);
  for (const name of ['hero-desktop.webp', 'hero-phone.webp']) {
    assert.ok(fs.statSync(path.join(root, 'assets', 'landing', name)).size < 150 * 1024, `${name} stays small`);
  }
});

test('the two main CTAs are magnetic, only with a fine pointer and no reduced-motion setting', () => {
  assert.match(read('components', 'landing', 'Navbar.tsx'), /data-magnetic className="landing-cta landing-cta-primary landing-cta-compact text-\[13px\]/);
  assert.match(read("components", "landing", "HeroSection.tsx"), /href="\/marketplace"\s+data-magnetic/);
  assert.match(read('lib', 'landing', 'useMagneticCtas.ts'), /hover: hover\) and \(pointer: fine\) and \(prefers-reduced-motion: no-preference/);
  assert.match(read('pages', 'index.tsx'), /useMagneticCtas\(\);/);
});

test('a visitor signed in on this browser gets one button into the app, named by role, instead of Sign in / Get started', () => {
  const { accountCta } = loadTs(path.join(root, 'lib', 'landing', 'accountCta.ts'));
  assert.equal(accountCta(null), null, 'signed out: Sign in / Get started stay');
  assert.equal(accountCta({ role: null, onboarding_completed: true }), null, 'no role yet: nothing to go to');
  assert.deepEqual(accountCta({ role: 'client', onboarding_completed: true, start_page: null }), { label: 'Go to Marketplace', href: '/marketplace', listHref: '/client-home?setup=host' });
  assert.deepEqual(accountCta({ role: 'host', onboarding_completed: true, start_page: null }), { label: 'Go to dashboard', href: '/host-home', listHref: '/list' });
  assert.equal(accountCta({ role: 'host', onboarding_completed: true, start_page: '/bookings' }).href, '/bookings', "a host's pinned start page");
  // Not finished: the setup step, which sends a finished account on.
  assert.equal(accountCta({ role: 'client', onboarding_completed: false }).href, '/marketplace?setup=interests');
  assert.equal(accountCta({ role: 'client', onboarding_completed: null }).listHref, '/marketplace?setup=interests');
  assert.equal(accountCta({ role: 'host', onboarding_completed: false }).href, '/onboarding');
  // Not known yet (the cached stub): the start page. Aiming at onboarding on a
  // guess sent every finished account through it and straight back.
  assert.equal(accountCta({ role: 'host', onboarding_completed: null, partial: true, start_page: null }).href, '/host-home');
  assert.equal(accountCta({ role: 'host', onboarding_completed: null, partial: true, start_page: null }).listHref, '/list');
  assert.equal(accountCta({ role: 'client', onboarding_completed: null, partial: true }).href, '/marketplace');

  const page = read('pages', 'index.tsx');
  assert.match(page, /const account = useMemo\(\(\) => \(status === 'signed-in' \? accountCta\(profile\) : null\), \[status, profile\]\);/, 'from the session this browser keeps; no server call');
  assert.match(page, /if \(account\) \{ void router\.push\(account\.listHref\); return; \}/, 'List your space never asks a signed-in visitor to sign up');
  assert.match(read('components', 'landing', 'HeroSection.tsx'), /<Navbar [^>]*account=\{account\} \/>/);
  const nav = read('components', 'landing', 'Navbar.tsx');
  assert.equal((nav.match(/<Link href=\{account\.href\}/g) || []).length, 3, 'desktop, phone bar and phone menu');
  assert.equal((nav.match(/\{account \? \(/g) || []).length, 3);
});
