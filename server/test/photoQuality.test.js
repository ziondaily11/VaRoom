'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');
const { photoProblem, sharpness, MIN_SHORT_SIDE, BLURRY } = require('../lib/photoQuality');

// The server's check of an uploaded listing photo: too small or too blurry is
// refused, with the same measures and limits as the browser's check.

const client = path.join(__dirname, '..', '..', 'client');
const realPhoto = path.join(client, 'public', 'assets', 'apartment-interior.png');

test('a real photo passes; too small, too blurry or not a photo is refused', async () => {
  const photo = await sharp(realPhoto).resize(2000).jpeg().toBuffer();
  assert.equal(await photoProblem(photo), null);
  assert.match(await photoProblem(await sharp(photo).resize(800).toBuffer()), /too small \(800×450\)\. Use a photo at least 600 pixels/);
  assert.match(await photoProblem(await sharp(photo).blur(16).toBuffer()), /too blurry/);
  assert.match(await photoProblem(Buffer.from('not a photo')), /not a photo we can read/);
  // A portrait phone photo is judged on its shortest side: 1125×2000 passes.
  assert.equal(await photoProblem(await sharp(photo).rotate(90).toBuffer()), null);
  // The feed crops to the stage width, so a photo wide enough but not tall enough is refused
  // even though its longest side is far over the floor.
  assert.match(await photoProblem(await sharp(photo).resize(1600, 500, { fit: 'fill' }).toBuffer()),
    /too small \(1600×500\)\. Use a photo at least 600 pixels on its shortest side/);
  // A WhatsApp-forwarded photo, which is what hosts mostly have, is kept: 736x1308 is the
  // largest on the platform and a 1080 floor refused every one of them.
  assert.equal(await photoProblem(await sharp(photo).resize(736, 1308, { fit: 'fill' }).toBuffer()), null);
});

test('the server and the browser use the same measure and limits', () => {
  const browser = fs.readFileSync(path.join(client, 'lib', 'listWizard', 'photoQuality.ts'), 'utf8');
  assert.match(browser, new RegExp(`minShortSide: ${MIN_SHORT_SIDE},`));
  assert.match(browser, new RegExp(`blurry: ${BLURRY},`));
  // A flat image has no edges; a checkerboard is all edges.
  assert.equal(sharpness(new Uint8Array(100).fill(128), 10, 10), 0);
  const checker = Uint8Array.from({ length: 100 }, (_, i) => ((i % 10) + Math.floor(i / 10)) % 2 ? 255 : 0);
  assert.ok(sharpness(checker, 10, 10) > 100000);
});

test('the upload refuses a poor listing photo and removes it; listings need 5 photos (3 for a restaurant) on first publication', () => {
  const photoRoutes = fs.readFileSync(path.join(__dirname, '..', 'routes', 'photoRoutes.js'), 'utf8');
  assert.match(photoRoutes, /const bytes = await mediaStorageService\.downloadR2Object\(key\);/, 'the photo is downloaded once for every check');
  assert.match(photoRoutes, /if \(category === 'listing-photos'\) \{\s*const problem = await photoProblem\(bytes\);/);
  assert.match(photoRoutes, /await mediaStorageService\.deleteR2Object\(key\)[\s\S]{0,200}return res\.status\(422\)\.json\(\{ error: problem, code: 'PHOTO_QUALITY' \}\);/);
  const listingRoutes = fs.readFileSync(path.join(__dirname, '..', 'routes', 'listingRoutes.js'), 'utf8');
  assert.match(listingRoutes, /const MIN_PHOTOS = 5;\s*const MIN_PHOTOS_RESTAURANT = 3;/);
  assert.match(listingRoutes, /const needed = listing\.category === 'hotel' && listing\.supports_stay === false \? MIN_PHOTOS_RESTAURANT : MIN_PHOTOS;/);
  assert.match(listingRoutes, /code: 'PHOTOS_REQUIRED'/);
  // A video shows the space on its own, so the photo minimum asks for one instead.
  assert.match(listingRoutes, /\.eq\('media_type', 'video'\)\.eq\('status', 'ready'\)\.is\('deleted_at', null\);\s*if \(videoCountError\)[\s\S]{0,140}if \(!videos\) \{/);
  assert.match(listingRoutes, /Add at least \$\{needed\} photos, or a video, before publishing\./);
  // Publishing waits for no media at all now: media still in flight is what
  // tells the route to remember the publication and let the finalizer carry it
  // out, instead of refusing and calling it "still processing".
  assert.match(listingRoutes, /\.in\('status', IN_FLIGHT_VIDEO_STATUSES\)\.is\('deleted_at', null\);/);
  assert.match(listingRoutes, /code: 'PUBLISH_WHEN_READY'/);
  assert.doesNotMatch(listingRoutes, /LISTING_MEDIA_NOT_READY/);
  assert.doesNotMatch(listingRoutes, /not\('status', 'in', '\("ready","deleted"\)'\)/);
  assert.match(listingRoutes, /\.eq\('property_id', req\.params\.id\)\.eq\('status', 'failed'\)\.is\('deleted_at', null\);/,
    'a failed upload is cleared out of the way at publish');
  const entitlement = fs.readFileSync(path.join(__dirname, '..', 'lib', 'videoEntitlement.js'), 'utf8');
  assert.match(entitlement, /const IN_FLIGHT_VIDEO_STATUSES = \['pending', 'uploading', 'processing'\];/);
  assert.match(entitlement, /const ACTIVE_VIDEO_STATUSES = \[\.\.\.IN_FLIGHT_VIDEO_STATUSES, 'ready'\];/);
  // The same rule in the database, for the niches that publish through the RPC.
  const migration = fs.readFileSync(path.join(__dirname, '..', 'migrations', '20261203_000112_publish_waits_only_for_media_in_flight.sql'), 'utf8');
  assert.match(migration, /and status in \('pending', 'uploading', 'processing'\)/);
  assert.doesNotMatch(migration.split('-- Undo:')[0], /status not in \('ready', 'deleted'\)/);
  // A listing with a video goes online only with a free video place on the plan.
  // Putting a listing online, wherever it is asked for, checks the plan's video places.
  const activation = fs.readFileSync(path.join(__dirname, '..', 'lib', 'listingActivation.js'), 'utf8');
  assert.match(activation, /const videoCount = await getPropertyVideoCount\(supabaseAdmin, listingId\);[\s\S]*if \(allowance\.used >= allowance\.limit\)[\s\S]*'VIDEO_LIMIT_REACHED'/);
});
