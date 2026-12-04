const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// What the host is told about each photo and video they have picked, and how
// the wizard works out what is true after a reload, a tab switch or a closed
// browser (docs/listing-media/PLAN.md parts E and F).

const root = path.join(__dirname, '..');
const status = loadTs(path.join(root, 'lib', 'listWizard', 'mediaStatus.ts'));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

test('every state says what is happening and whose turn it is', () => {
  assert.equal(status.mediaNote({ stage: 'waiting', progress: 0 }, true), null, 'nothing started, nothing said');

  const uploading = status.mediaNote({ stage: 'uploading', progress: 0.46 }, true);
  assert.equal(uploading.label, 'Uploading 46%');
  assert.match(uploading.detail, /You can carry on filling in the listing/);
  assert.equal(uploading.tone, 'working');
  // Never 0% or 100% while it is still going: both read as "stuck".
  assert.equal(status.mediaNote({ stage: 'uploading', progress: 0 }, true).label, 'Uploading');
  assert.equal(status.mediaNote({ stage: 'uploading', progress: 0.999 }, true).label, 'Uploading 99%');

  const preparing = status.mediaNote({ stage: 'preparing', progress: 1 }, true);
  assert.equal(preparing.label, 'Getting it ready');
  assert.match(preparing.detail, /You can leave this page; it goes on the listing when it is done/);

  assert.equal(status.mediaNote({ stage: 'ready', progress: 1 }, true).label, 'Ready');
  assert.equal(status.mediaNote({ stage: 'ready', progress: 1 }, false).label, 'Uploaded');
});

test('a failure says what to do, and offers another go only when one could help', () => {
  const tooLong = status.mediaNote({ stage: 'failed', progress: 0, reason: 'too-long' }, true);
  assert.match(tooLong.detail, /longer than 90 seconds\. Trim it and add it again\./);
  assert.equal(tooLong.retry, false, 'the same file would fail the same way');

  const unreadable = status.mediaNote({ stage: 'failed', progress: 0, reason: 'unreadable' }, true);
  assert.match(unreadable.detail, /could not be read as a video/);
  assert.equal(unreadable.retry, false);

  for (const reason of ['upload', 'preparing', null]) {
    const again = status.mediaNote({ stage: 'failed', progress: 0, reason }, true);
    assert.equal(again.retry, true, String(reason));
    assert.equal(again.tone, 'failed');
    assert.ok(again.detail.length > 20, String(reason));
  }
  // The words the old wizard used are gone from what a host reads.
  const words = Object.values(status).filter((value) => typeof value === 'function');
  for (const reason of ['too-long', 'unreadable', 'no-duration', 'preparing', 'upload', null]) {
    for (const video of [true, false]) {
      assert.doesNotMatch(status.failureWords(reason, video), /could not be prepared/, String(reason));
    }
  }
  assert.ok(words.length >= 2);
});

test('the picker shows each file\'s state, and lets a failed one be sent again', () => {
  const picker = read('components', 'listWizard', 'MediaPicker.tsx');
  assert.match(picker, /const note = noteFor \? noteFor\(file\) : null;/);
  assert.match(picker, /note\.retry && onRetry \?/, 'another go only where it could help');
  assert.match(picker, /\{note\.label\} · Try again/);
  assert.match(picker, /className=\{`media-state is-\$\{note\.tone\}`\} role="status"/);
  const page = read('pages', 'list.tsx');
  // Another go starts the upload afresh; the server decides whether the earlier
  // one can be cleared out of the way (videoRoutes upload-init).
  assert.match(page, /uploadStore\(\)\?\.drop\(file\);\s*void startMediaUploads\(\[file\]\);/);
  assert.match(read('components', 'listWizard', 'listWizardStyles.ts'), /\.media-state\{/);
});

test('a restored draft is reconciled against the listing, and the rest uploads at once', () => {
  const page = read('pages', 'list.tsx');
  // The listing is asked what it has: photo rows, and the videos' real states.
  assert.match(page, /const \[onListing, videos\] = await Promise\.all\(\[\s*listingPhotoFingerprints\(client, listingId\),\s*listingVideos\(accessToken, listingId\),\s*\]\);/);
  assert.match(page, /if \(onListing\.has\(fileFingerprint\(file\)\)\) known\.set\(file, \{ stage: 'ready', progress: 1 \}\);/);
  assert.match(page, /else known\.set\(file, \{ stage: 'preparing', progress: 1, mediaId: video\.mediaId \}\);/);
  assert.match(page, /store\.adopt\(known, listingId\);/);
  // And what the listing does not have goes up now, not at Publish: this is
  // what made a reload drop the host back onto the slow path.
  assert.match(page, /const left = files\.filter\(\(file\) => !known\.has\(file\)\);\s*if \(left\.length\) void startMediaUploads\(left\);/);
  assert.match(page, /void reconcileMedia\(outcome\.media\.mediaFiles\);/);
});

test('a video still being prepared is followed, and the page is not polled while nobody is looking', () => {
  const uploads = read('lib', 'listWizard', 'mediaUploads.ts');
  assert.match(uploads, /if \(state\.stage === 'preparing' && state\.mediaId\) \{/);
  assert.match(uploads, /const ready = await waitForVideoReady\(token, listingId, mediaId\);/);
  const api = read('lib', 'listWizard', 'api.ts');
  assert.match(api, /if \(typeof document === 'undefined' \|\| document\.visibilityState !== 'hidden'\) return;/);
  assert.match(api, /document\.addEventListener\('visibilitychange', onVisible\);/);
  // Soon at first, then less often.
  assert.match(api, /const askAgainIn = \(attempt\) =>|const askAgainIn = \(attempt: number\) =>/);
  assert.match(api, /attempt < 3 \? 2000 : attempt < 8 \? 5000 : attempt < 20 \? 15000 : 30000/);
});

test('the host\'s own view of a listing\'s videos is owner-only and says why', () => {
  const routes = fs.readFileSync(path.join(root, '..', 'server', 'routes', 'videoRoutes.js'), 'utf8');
  const start = routes.indexOf("router.get('/properties/:propertyId/videos',");
  const handler = routes.slice(start, routes.indexOf('router.get', start + 10));
  assert.match(handler, /\.eq\('host_id', user\.id\)/, 'only the host sees their unfinished media');
  assert.match(handler, /sourceFingerprint: item\.source_fingerprint \|\| null/, 'so a picked file can be matched to it');
  assert.match(handler, /reason: item\.processing_error_code \|\| null/);
  assert.match(handler, /retrying: item\.status === 'processing'/);
});
