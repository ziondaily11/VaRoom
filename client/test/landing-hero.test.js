const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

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
  assert.match(hero, /text-\[clamp\(30px,3\.6vw,56px\)\] text-white tracking-\[-0\.045em\] leading-\[1\]/);
  assert.match(read('pages', 'index.tsx'), /\.landing-page \.hero-headline \{\s*font-family: var\(--font-landing-display\)[^}]*!important/, 'beats the page-wide serif rule');
  assert.match(hero, />\s*Every kind of space, one place to book&nbsp;it\.\s*</);
  assert.match(hero, /VaRoom brings homes, venues and workspaces across Kenya into one place\. Compare real listings, then book with confidence\./);
  assert.match(hero, /md:flex-row md:items-end md:justify-between/, 'copy left, support line right');
  const page = read('pages', 'index.tsx');
  assert.match(page, /Bricolage_Grotesque\(\{ subsets: \['latin'\], variable: '--font-landing-display' \}\)/);
  assert.match(page, /html \{ scrollbar-width: none; \}\s*html::-webkit-scrollbar \{ display: none; \}/, 'no page scrollbar');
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
