'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('the legacy video player is retired; VideoPlayer keeps its blocked-autoplay events and styles', () => {
  for (const file of ['varoom-video-player.js', 'varoom-video-player.css']) assert.equal(fs.existsSync(path.join(root, 'public', 'js', file)), false, file);
  const player = read('components', 'media', 'VideoPlayer.tsx');
  const playerCss = read('components', 'media', 'videoPlayerStyles.ts');
  assert.match(player, /new CustomEvent\('varoomautoplayblocked', \{ bubbles: true \}\)/);
  assert.match(player, /new CustomEvent\('varoomvideoplaying', \{ bubbles: true \}\)/);
  assert.match(playerCss, /\.varoom-video-player\.is-autoplay-blocked \.varoom-video-play-retry\s*\{\s*display:\s*grid;/);
  assert.match(playerCss, /\.varoom-video-play-retry\s*\{[\s\S]*?pointer-events:\s*auto;/);
});

test('neither feed keeps an overlay of its own: blocked, failed and loading belong to the player', () => {
  const hostHomeCss = read('components', 'hostHome', 'hostHomeStyles.ts');
  const card = read('components', 'hostHome', 'FeedCard.tsx');
  const player = read('components', 'media', 'VideoPlayer.tsx');
  const playerCss = read('components', 'media', 'videoPlayerStyles.ts');
  // Host Home mirrored the player's states onto a wrapper of its own, which is
  // the drift the one-carousel work set out to end. The wrapper is gone.
  assert.doesNotMatch(card, /addEventListener\('varoomautoplayblocked'|is-autoplay-blocked|media-loading-indicator|card-video/);
  assert.doesNotMatch(hostHomeCss, /card-video|media-loading-indicator/);
  // The player holds them instead, and says so over the picture.
  assert.match(player, /dispatchEvent\(new CustomEvent\('varoomautoplayblocked'/);
  assert.match(player, /state\.blocked \? \(coarse \? 'Tap play to start' : 'Click to play'\)/);
  assert.match(playerCss, /\.varoom-video-player\.is-autoplay-blocked \.varoom-video-status \{/);
  // Until the player's code arrives, both feeds show the slide's own spinner.
  assert.match(card, /if \(!Player\) return <div className="varoom-media-skeleton"/);
  assert.match(read('pages', 'client-home.tsx'), /if \(!Player\) return <div className="varoom-media-skeleton"/);
});

test('the phone viewer repeats the card\'s actions', () => {
  assert.match(read('lib', 'media', 'videoPlayback.ts'), /actions\?: ReactNode;/);
  assert.match(read('components', 'media', 'VideoPlayer.tsx'), /<div className="varoom-video-viewer-actions">\{details\.actions\}<\/div>/);
  assert.match(read('components', 'hostHome', 'FeedCard.tsx'), /extraClass=" varoom-video-viewer-action"/);
});
