const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// The Discover feeds' photo state. It used to live in Client Home's own
// Gallery; both feeds now share components/media/MediaCarousel.tsx, so the
// contracts that Gallery held are checked there.
const pagePath = path.join(__dirname, '..', 'pages', 'client-home.tsx');
const source = fs.readFileSync(pagePath, 'utf8');
const galleryStart = source.indexOf('function Gallery(');
const galleryEnd = source.indexOf('function ListingCard(', galleryStart);
const gallery = source.slice(galleryStart, galleryEnd);
const carousel = fs.readFileSync(path.join(__dirname, '..', 'components', 'media', 'MediaCarousel.tsx'), 'utf8');

test('the carousel reveals images already complete on commit without a replayed load event', () => {
  // A photo served from cache can finish before React attaches onLoad, so the
  // ref checks the element it is given instead of waiting for an event.
  assert.match(carousel, /ref=\{\(element\) => \{[\s\S]*?element\.complete && element\.getAttribute\('src'\)/);
  assert.match(carousel, /setTimeout\(\(\) => markLoaded\(photo\.url\), 0\)/);
  assert.match(carousel, /data-photo-url=\{photo\.url\}/);
});

test('the carousel scopes loaded state to the photo URL, not the slide', () => {
  assert.match(carousel, /const \[loaded, setLoaded\] = useState<ReadonlySet<string>>\(new Set\(\)\);/);
  assert.match(carousel, /onLoad=\{\(\) => markLoaded\(photo\.url\)\}/);
  assert.match(carousel, /const markLoaded = \(url: string\) => setLoaded\(\(set\) => \(set\.has\(url\) \? set : new Set\(set\)\.add\(url\)\)\);/);
  assert.match(carousel, /!loaded\.has\(photo\.url\) && !isFailed && <div className="varoom-media-skeleton"/);
});

test('the carousel keeps photo failures by URL identity', () => {
  assert.match(carousel, /const \[failed, setFailed\] = useState<ReadonlySet<string>>\(new Set\(\)\);/);
  assert.match(carousel, /const isFailed = failed\.has\(photo\.url\);/);
  assert.match(carousel, /onError=\{\(\) => \{ markLoaded\(photo\.url\); setFailed\(\(set\) => \(set\.has\(photo\.url\) \? set : new Set\(set\)\.add\(photo\.url\)\)\); \}\}/);
  assert.match(carousel, /className="varoom-media-unavailable" role="status">Photo unavailable/);
});

test('a card reused for another listing starts at its first slide, keeping photo state', () => {
  const reset = carousel.match(/useEffect\(\(\) => \{ setActive\(0\); \}, \[listingId\]\);/);
  assert.ok(reset, 'the shown slide resets with the listing');
  // Load and failure state is keyed by URL, so it is never cleared on the way:
  // a photo that is still in the card keeps what is known about it.
  assert.doesNotMatch(carousel, /setLoaded\(new Set\(\)\)|setFailed\(new Set\(\)\)/);
});

test('replacing or reordering media keeps each image status attached to its URL', () => {
  assert.match(carousel, /key=\{photo\.url\}/, "a photo slide's key is its URL");
  assert.match(carousel, /loaded\.has\(photo\.url\)/);
  assert.match(carousel, /failed\.has\(photo\.url\)/);
  // Photos are cropped by CSS, so no natural size is measured or remembered.
  assert.doesNotMatch(source, /naturalSizes/);
  assert.doesNotMatch(carousel, /naturalSizes/);
});

test('Client Home hands the carousel its photos and keeps the lightbox to the shown one', () => {
  assert.match(gallery, /<MediaCarousel/);
  // With no photos — a listing whose only media is a video — there is no
  // lightbox to open, so the slide does not offer one.
  assert.match(gallery, /onOpenPhoto=\{media\.length > 0 \? \(photoIndex\) => open\(urls, photoIndex\) : undefined\}/);
  // Every photo opens it, the peek included, as both feeds have always done.
  // The slide in hand carries a button so the keyboard can reach it; the peek
  // keeps a plain image, since it is hidden from assistive technology.
  assert.match(carousel, /isActive && onOpenPhoto/);
  assert.match(carousel, /onClick=\{!isActive && onOpenPhoto \? \(\) => \{ if \(!dragged\.current\) onOpenPhoto\(photoIndex\); \} : undefined\}/);
  // A swipe that happens to end over the photo is not a tap on it.
  assert.match(carousel, /onClick=\{\(\) => \{ if \(!dragged\.current\) onOpenPhoto\(photoIndex\); \}\}/);
});

test('the photo preview carries the card’s own Book, Chat, Like and Save', () => {
  const overlays = fs.readFileSync(path.join(__dirname, '..', 'components', 'clientHome', 'ClientHomeOverlays.tsx'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'pages', 'ClientHome.module.css'), 'utf8');
  // One definition of the four controls serves the card and the preview.
  assert.match(source, /function ListingActions\(\{ listing, ownListing, unavailable, like, saved, onLike, onSave, onChat, preview \}/);
  assert.equal(source.split('<ListingActions').length - 1, 2, 'the card and the preview, and nothing else, draw them');
  assert.match(source, /<ListingActions[\s\S]*?listing=\{lightboxListing\}[\s\S]*?preview\s*\/>/);
  // The preview reads the live listing, so a like there is the card's like.
  assert.match(source, /const lightboxListing = lightbox \? visibleItems\.find\(\(item\) => item\.id === lightbox\.listingId\) : undefined;/);
  assert.match(source, /setLightbox\(\{ urls, index: photoIndex, listingId: listing\.id \}\)/);
  assert.match(overlays, /\{actions\}/);
  // They float over the backdrop; the counter moves out of their way.
  assert.match(css, /\.lightboxActions \{[\s\S]*?position: absolute;[\s\S]*?bottom: 1\.1rem;/);
  assert.match(css, /\.lightboxCounter \{[\s\S]*?top: 1\.35rem;\n  left: 1\.2rem;/);
});
