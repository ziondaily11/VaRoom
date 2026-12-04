'use strict';

// Client Home listing videos: discovery batching, the compatibility route,
// response validation, terminal card states and frame sizing
// (lib/clientHome/video.ts, used by pages/client-home.tsx).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const quietConsole = { warn() {}, error() {}, log() {} };
const video = loadTs(path.join(__dirname, '..', 'lib', 'clientHome', 'video.ts'), { globals: { console: quietConsole } });

const source = fs.readFileSync(path.join(__dirname, '..', 'pages', 'client-home.tsx'), 'utf8');
const styles = fs.readFileSync(path.join(__dirname, '..', 'pages', 'ClientHome.module.css'), 'utf8');
const gallery = source.slice(source.indexOf('function Gallery('), source.indexOf('function ListingCard('));
const player = fs.readFileSync(path.join(__dirname, '..', 'components', 'media', 'VideoPlayer.tsx'), 'utf8');
const carousel = fs.readFileSync(path.join(__dirname, '..', 'components', 'media', 'MediaCarousel.tsx'), 'utf8');
const carouselStyles = fs.readFileSync(path.join(__dirname, '..', 'components', 'media', 'mediaCarouselStyles.ts'), 'utf8');
const hostStyles = fs.readFileSync(path.join(__dirname, '..', 'components', 'hostHome', 'hostHomeStyles.ts'), 'utf8');
const requestVideoMedia = source.slice(source.indexOf('const requestVideoMedia = useCallback('), source.indexOf('}, [videoStates, videos]);'));

const ids = (count, prefix = 'listing') => Array.from({ length: count }, (_, index) => `${prefix}-${index}`);
const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test('video discovery divides queued listings into the server-supported batch limit', async () => {
  assert.equal(video.VIDEO_DISCOVERY_BATCH_SIZE, 24);
  assert.deepEqual(video.chunkListingIds(ids(50)).map((batch) => batch.length), [24, 24, 2]);
  assert.deepEqual(video.chunkListingIds([]), []);

  const requested = [];
  await video.discoverVideoMetadata(ids(30), {
    requestBatch: async (batch) => { requested.push(batch); return response(200, { videoMedia: {} }); },
    loadCompatibility: async () => assert.fail('the batch endpoint is available'),
  });
  assert.deepEqual(requested.map((batch) => batch.length), [24, 6]);
  assert.deepEqual(requested[1], ids(30).slice(24));
});

test('successful discovery maps each listing to its media id and dimensions; listings without video get none', async () => {
  const metadata = await video.discoverVideoMetadata(['a', 'b', 'c', 'd'], {
    requestBatch: async () => response(200, {
      videoMedia: { a: 'media-a', b: null, c: '' },
      videoDimensions: { a: { width: 1080, height: 1920, duration: 13 } },
      videoPositions: { a: 2 },
    }),
    loadCompatibility: async () => assert.fail('not needed'),
  });
  assert.deepEqual(metadata, {
    a: { mediaId: 'media-a', width: 1080, height: 1920, duration: 13, position: 2 },
    b: { mediaId: null },
    c: { mediaId: null },
    d: { mediaId: null },
  });
});

test('only an unavailable batch endpoint (404/405) falls back to per-listing compatibility lookups', async () => {
  for (const status of [404, 405]) {
    const fallbackBatches = [];
    const metadata = await video.discoverVideoMetadata(['a', 'b'], {
      requestBatch: async () => response(status, null),
      loadCompatibility: async (batch) => { fallbackBatches.push(batch); return { a: { mediaId: 'm-a' }, b: { mediaId: null } }; },
    });
    assert.deepEqual(fallbackBatches, [['a', 'b']], `status ${status}`);
    assert.deepEqual(metadata, { a: { mediaId: 'm-a' }, b: { mediaId: null } });
  }
  for (const status of [400, 401, 429, 500]) {
    let fallbackCalled = false;
    await assert.rejects(video.discoverVideoMetadata(['a'], {
      requestBatch: async () => response(status, null),
      loadCompatibility: async () => { fallbackCalled = true; return {}; },
    }), new RegExp(`returned ${status}`));
    assert.equal(fallbackCalled, false, `status ${status} must not use the compatibility route`);
  }
});

test('malformed discovery responses fail the batch instead of being read as "no video"', async () => {
  for (const body of [null, {}, { videoMedia: null }, { videoMedia: [] }, { videoMedia: 'media' }]) {
    await assert.rejects(video.discoverVideoMetadata(['a'], {
      requestBatch: async () => response(200, body),
      loadCompatibility: async () => ({}),
    }), /Video media response was invalid\./);
  }
});

test('the compatibility route picks the listing video, reports none without one, and rejects malformed media', async () => {
  assert.deepEqual(video.parseCompatibilityMediaResponse({ media: [
    { id: 'photo-1', type: 'photo' },
    { id: 'video-1', type: 'video', sortOrder: 1, width: 640, height: 640 },
  ] }), { mediaId: 'video-1', width: 640, height: 640, duration: undefined, position: 1 });
  assert.deepEqual(video.parseCompatibilityMediaResponse({ media: [{ id: 'photo-1', type: 'photo' }, null] }), { mediaId: null });
  assert.throws(() => video.parseCompatibilityMediaResponse({ media: 'nope' }), /Video media response was invalid\./);
  assert.throws(() => video.parseCompatibilityMediaResponse(null), /Video media response was invalid\./);

  const requested = [];
  const metadata = await video.loadCompatibilityVideoMetadata(['a', 'b'], async (id) => {
    requested.push(id);
    return response(200, { media: id === 'a' ? [{ id: 'va', type: 'video' }] : [] });
  });
  assert.deepEqual(requested, ['a', 'b']);
  assert.deepEqual(metadata, { a: { mediaId: 'va', width: undefined, height: undefined, duration: undefined, position: undefined }, b: { mediaId: null } });
  await assert.rejects(video.loadCompatibilityVideoMetadata(['a', 'b'], async (id) => response(id === 'b' ? 500 : 200, { media: [] })), /returned 500/);
});

function runBatches(batchIds, { discover, playback = async () => {}, isCurrent = () => true }) {
  const settled = [];
  const played = [];
  const discovered = [];
  return video.settleVideoBatches(batchIds, {
    isCurrent,
    settle: (listingIds, state) => settled.push([listingIds, state]),
    loadPlayback: async (id, mediaId, dimensions) => { played.push([id, mediaId, dimensions]); await playback(id); },
    discover: async (batch) => { discovered.push(batch); return discover(batch); },
  }).then(() => ({ settled, played, discovered }));
}

test('listings without a video settle as none while listings with one load playback', async () => {
  const { settled, played } = await runBatches(['a', 'b', 'c'], {
    discover: async () => ({ a: { mediaId: 'ma', width: 300, height: 400 }, b: { mediaId: null } }),
  });
  assert.deepEqual(played, [['a', 'ma', { mediaId: 'ma', width: 300, height: 400 }]]);
  assert.deepEqual(settled, [[['b'], 'none'], [['c'], 'none']]);
});

test('a failed batch settles every card in it as unavailable, without retrying, and later batches still run', async () => {
  const listingIds = ids(30);
  const { settled, discovered } = await runBatches(listingIds, {
    discover: async (batch) => {
      if (batch[0] === 'listing-0') throw new Error('lookup failed');
      return {};
    },
  });
  assert.equal(discovered.length, 2, 'one discovery per batch, no retry');
  assert.deepEqual(settled[0], [listingIds.slice(0, 24), 'unavailable']);
  assert.deepEqual(settled.slice(1).map(([batch, state]) => [batch[0], state]), listingIds.slice(24).map((id) => [id, 'none']));
});

test('discovery results for a replaced account or session are dropped', async () => {
  const { settled, played, discovered } = await runBatches(ids(30), {
    isCurrent: () => false,
    discover: async () => ({ 'listing-0': { mediaId: 'm' } }),
  });
  assert.equal(discovered.length, 1, 'stops after the first stale batch');
  assert.deepEqual(settled, []);
  assert.deepEqual(played, []);
});

test('card states change only for the listings named', () => {
  const current = { a: 'loading', b: 'none' };
  const next = video.markVideoStates(current, ['a', 'c'], 'unavailable');
  assert.deepEqual(next, { a: 'unavailable', b: 'none', c: 'unavailable' });
  assert.deepEqual(current, { a: 'loading', b: 'none' }, 'the previous state is not mutated');
});

test('playback responses map to the card video and a response without a URL is a failure', () => {
  assert.deepEqual(
    video.toListingVideo({ url: 'https://cdn/v.mp4', thumbnailUrl: 'https://cdn/t.jpg' }, { width: 720, height: 1280, position: 2, duration: 13 }),
    { url: 'https://cdn/v.mp4', thumbnailUrl: 'https://cdn/t.jpg', width: 720, height: 1280, position: 2, duration: 13 },
  );
  // A video with no place of its own is the cover, which is where the wizard puts one.
  assert.deepEqual(video.toListingVideo({ url: 'u' }, { width: null, height: 0 }), { url: 'u', thumbnailUrl: null, width: undefined, height: undefined, position: 0, duration: undefined });
  assert.throws(() => video.toListingVideo({ url: '' }, {}), /did not include a URL/);
  assert.throws(() => video.toListingVideo(null, {}), /did not include a URL/);
});

test('the crop rule is the same for one video alone as for one among photos', () => {
  const feedMedia = loadTs(path.join(__dirname, '..', 'lib', 'discover', 'feedMedia.ts'));
  // 4:5 is the stage; a crop may take a third of either dimension, which keeps
  // every shape a phone records and shows 4:3 and wider whole.
  assert.equal(feedMedia.FEED_MEDIA_RATIO, 0.8);
  for (const [width, height] of [[1080, 1920], [720, 1280], [1080, 1080], [1200, 1000]]) {
    assert.equal(feedMedia.videoCropFits(width, height), true, `${width}x${height} is cropped`);
  }
  for (const [width, height] of [[1920, 1080], [1024, 768], [1920, 816]]) {
    assert.equal(feedMedia.videoCropFits(width, height), false, `${width}x${height} is shown whole`);
  }
  // An unknown shape is never cropped on a guess.
  assert.equal(feedMedia.videoCropFits(null, null), false);
  assert.equal(feedMedia.videoCropFits(0, 0), false);
});

// Wiring and rendering kept as source checks: the session/epoch guard, the
// authenticated endpoints and the <video> element are exercised only in the
// browser.

test('video requests use the active account session and stop when the account changes', () => {
  assert.match(requestVideoMedia, /const sessionResult = await client\.auth\.getSession\(\)/);
  assert.match(requestVideoMedia, /Authorization: `Bearer \$\{sessionResult\.data\.session\.access_token\}`/);
  assert.match(requestVideoMedia, /\/api\/properties\/\$\{encodeURIComponent\(id\)\}\/media/);
  assert.match(requestVideoMedia, /settleVideoBatches\(ids, \{/);
  assert.match(requestVideoMedia, /catch \(lookupError\) \{[\s\S]*?setVideoStates\(\(current\) => markVideoStates\(current, ids, 'unavailable'\)\)/);
  assert.doesNotMatch(requestVideoMedia, /if \(!client\) return|while\s*\(|setTimeout\([^)]*requestVideoMedia/);
  // Cards ask for their video as the feed window brings them near (lib/discover/feedWindow.ts).
  assert.match(source, /useFeedWindow\(\{ root: scrollRoot, onNear: onCardNear \}\)/);
  assert.match(source, /const onCardNear = useCallback\(\(listingId: string\) => requestVideoMediaRef\.current\(listingId\), \[\]\)/);
});

test('Client Home shows a listing video through the shared player, not the browser\'s own controls', () => {
  // One player across both feeds: Client Home no longer renders a <video> of
  // its own, so the chrome, the retry and the viewer are the same everywhere.
  assert.match(gallery, /const \{ Player, failed: playerFailed \} = useVideoPlayer\(\);/);
  assert.doesNotMatch(gallery, /<video\b/, 'the page renders no <video> of its own');
  assert.doesNotMatch(gallery, /playsInline|preload=/, 'and none of a raw <video>\'s attributes');
  // The file waits for the viewer: nothing is fetched until it plays.
  assert.match(player, /preload="none"/);
  assert.match(player, /video\.preload = 'metadata';\s*\n\s*play\(\);/);
  // Its length is shown from the stored value, so a video that has not loaded
  // never advertises itself as 0:00 long.
  assert.match(gallery, /duration=\{video\.duration\}/);
  // A video with no thumbnail borrows the listing's first photo rather than
  // showing a black panel.
  assert.match(gallery, /poster=\{video\.thumbnailUrl \|\| media\[0\]\?\.url \|\| null\}/);
  // The slide's own placeholder, shared by both feeds, follows the theme:
  // white in light, black in dark. The page no longer keeps a copy.
  assert.match(gallery, /if \(!Player\) return <div className="varoom-media-skeleton"/);
  assert.doesNotMatch(styles, /videoLoadingOverlay|photoUnavailable/);
  assert.match(carouselStyles, /\.varoom-media-skeleton \{[\s\S]*?background: var\(--va-light, #f7f9f9\);/);
  assert.match(carouselStyles, /html\[data-theme="dark"\] \.varoom-media-skeleton \{ background: #000; \}/);
  assert.match(styles, /:global\(html\[data-theme="dark"\]\) \.mediaLoading \{\s*background: #000;/);
});

test('a video that fails is the player\'s own state, not a timer on the page', () => {
  // The page used to call a video unavailable after 20s, which raced the
  // player's own loading. The player reports failure and offers Retry.
  assert.doesNotMatch(gallery, /setTimeout/, 'no readiness timer on the page');
  assert.doesNotMatch(gallery, /videoLoadTimeout|setVideoReady|setVideoFailed/);
  assert.match(player, /patch\(\{ blocked: false, error: true, buffering: false \}\)/);
  assert.match(player, /className="varoom-video-error-retry"/);
  // A player whose code cannot be fetched still says so in the card.
  assert.match(gallery, /if \(playerFailed\) return <div className="varoom-media-unavailable" role="status">Video unavailable<\/div>;/);
});

test('a video takes the slide the host left it in, whether or not photos sit beside it', () => {
  // The wizard puts a video first, so position 0 is the cover; dragging a photo
  // in front of it moves the video on, and a place past the photos puts it last.
  assert.equal(video.videoSlide(0, 5), 0);
  assert.equal(video.videoSlide(3, 5), 3);
  assert.equal(video.videoSlide(9, 5), 5);
  assert.equal(video.videoSlide(undefined, 5), 0);
  assert.equal(video.videoSlide(-2, 5), 0);
  assert.equal(video.videoSlide(2, 0), 0);
  // The carousel is handed the video and the place it belongs in.
  assert.match(gallery, /video=\{video \? \{ at: videoSlide\(video\.position, media\.length\), render: videoNode \} : null\}/);
  // The counter and dots cover every slide, the video's included.
  assert.match(carousel, /\{active \+ 1\}\/\{count\}/);
  assert.match(carousel, /const count = photos\.length \+ \(video \? 1 : 0\);/);
  // Its slide is the same 4:5 box as the photos'. What fills it is decided by
  // the crop rule, and the fill behind it follows the theme.
  assert.match(carouselStyles, /\.varoom-media-slide\.is-video \{ background: var\(--va-light, #f7f9f9\); \}/);
  assert.match(carouselStyles, /html\[data-theme="dark"\] \.varoom-media-slide\.is-video \{ background: #000; \}/);
  // The player fills the slide, so any letterbox is even on both sides.
  assert.match(carouselStyles, /\.varoom-media-slide\.is-video \.varoom-video-player \{[\s\S]*?width: 100%;\s*height: 100%;/);
  assert.match(carouselStyles, /\.varoom-media-slide\.is-video \.varoom-video-player > video \{[\s\S]*?object-fit: var\(--feed-video-fit, contain\);/);
  // The fit travels as a variable, so a page's own rule for the video inside
  // its card cannot out-rank it by being more specific.
  assert.match(carouselStyles, /\.varoom-video-player\.is-cover \{ --feed-video-fit: cover; \}/);
  // Host Home no longer wraps a feed video in a box of its own, so the slide
  // is the only thing that sizes it and the fit has one definition.
  assert.doesNotMatch(hostStyles, /card-video/);
  const feedCard = fs.readFileSync(path.join(__dirname, '..', 'components', 'hostHome', 'FeedCard.tsx'), 'utf8');
  assert.match(feedCard, /return \(\s*<Player/);
  assert.doesNotMatch(feedCard, /card-video|media-loading-indicator|is-autoplay-blocked/);
});

test('a lone video renders through the carousel, on the same slide it would take beside photos', () => {
  // The branch that measured a stage for it, and the stage itself, are gone:
  // only a listing with no media at all leaves the carousel now.
  assert.doesNotMatch(gallery, /if \(video && media\.length === 0\)/);
  assert.match(gallery, /if \(media\.length === 0 && !video\)/);
  assert.match(gallery, /<MediaCarousel[\s\S]*?video=\{video \? \{ at: videoSlide\(video\.position, media\.length\)/);
  assert.doesNotMatch(gallery, /videoFrame|resolveVideoFrameSize|availableWidth/);
  assert.doesNotMatch(styles, /\.videoStage/);
  // With no photos there is no lightbox to open, so no slide pretends to have one.
  assert.match(gallery, /onOpenPhoto=\{media\.length > 0 \?/);
});

test('Retry asks for a new playback URL, since the one the player holds has expired', () => {
  const refresh = source.slice(source.indexOf('const refreshVideo = useCallback('), source.indexOf('  // The feed window'));
  assert.match(refresh, /readClientHomeVideoMetadata\(getSessionStorageSafe\(\), accountId, \[listingId\]\)/);
  assert.match(refresh, /fetch\(`\/api\/media\/\$\{encodeURIComponent\(stored\.mediaId\)\}\/playback`/);
  assert.match(refresh, /Authorization: `Bearer \$\{session\.access_token\}`/);
  // A reply that arrives after the account changed is dropped, as elsewhere.
  assert.match(refresh, /if \(resolvedSessionUserId\.current !== accountId\) return null;/);
  assert.match(refresh, /setVideos\(\(current\) => \(\{ \.\.\.current, \[listingId\]: video \}\)\)/);
  // And it reaches the player, which is what was missing on this feed.
  assert.match(gallery, /refreshSrc=\{refreshVideo\}/);
  assert.match(source, /refreshVideo=\{refreshVideo\(listing\.id\)\}/);
});
