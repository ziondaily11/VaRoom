'use strict';

// A video goes to storage in parts, so a connection that drops costs one part
// instead of the whole file, and R2 — not the browser — is what says how far
// the upload got (docs/listing-media/PLAN.md part B).

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || 'test-service-role-key';
process.env.R2_ACCOUNT_ID = process.env.R2_ACCOUNT_ID || 'test-account';
process.env.R2_BUCKET_NAME = process.env.R2_BUCKET_NAME || 'test-bucket';
process.env.R2_ACCESS_KEY_ID = process.env.R2_ACCESS_KEY_ID || 'test-access-key';
process.env.R2_SECRET_ACCESS_KEY = process.env.R2_SECRET_ACCESS_KEY || 'test-secret';
process.env.VIDEO_UPLOADS_ENABLED = 'true';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mediaStorageService = require('../lib/mediaStorageService');

const routes = fs.readFileSync(path.join(__dirname, '..', 'routes', 'videoRoutes.js'), 'utf8');
const api = fs.readFileSync(path.join(__dirname, '..', '..', 'client', 'lib', 'listWizard', 'api.ts'), 'utf8');
const migration = fs.readFileSync(path.join(__dirname, '..', 'migrations', '20261204_000115_video_uploads_in_parts.sql'), 'utf8');

test('a part is at least the 5 MB R2 requires, and a file is cut into whole parts', () => {
  assert.ok(mediaStorageService.UPLOAD_PART_SIZE >= 5 * 1024 * 1024,
    'R2 refuses a part under 5 MB unless it is the last one');
  // What the route works out, and what the browser slices, must agree exactly.
  assert.match(routes, /const partCount = \(fileSize, partSize\) => Math\.max\(1, Math\.ceil\(fileSize \/ partSize\)\);/);
  assert.match(api, /const total = Math\.max\(1, Math\.ceil\(file\.size \/ upload\.partSize\)\);/);
  assert.match(api, /const start = \(part\.partNumber - 1\) \* upload\.partSize;/);
  assert.match(api, /file\.slice\(start, Math\.min\(start \+ upload\.partSize, file\.size\)\)/);
});

test('only a file worth carrying on goes up in parts; a small one still goes in one request', () => {
  assert.match(routes, /const inParts = fileSize > mediaStorageService\.UPLOAD_PART_SIZE;/);
  assert.match(routes, /const uploadAuthorization = inParts \? null : await mediaStorageService\.generateR2UploadAuthorization\(/);
  // And the browser follows whichever the server chose.
  assert.match(api, /if \(init\.multipart\) \{/);
});

test('the upload is tied to its row, so a reload or a new tab finds it', () => {
  assert.match(migration, /add column if not exists multipart_upload_id text/);
  assert.match(migration, /add column if not exists multipart_part_size integer/);
  assert.match(routes, /multipart_upload_id: multipart\.uploadId, multipart_part_size: multipart\.partSize/);
  // Asked for again with the same picked file: it carries on rather than starting over.
  assert.match(routes, /if \(known\.multipart_upload_id\) \{\s*const carry = await partsToSend\(known, fileSize\);/);
  // And there is a route to ask directly.
  assert.match(routes, /router\.get\('\/properties\/:propertyId\/videos\/:mediaId\/upload-parts'/);
});

test('R2 is asked what it holds, and only the missing parts are signed again', () => {
  const carry = routes.slice(routes.indexOf('async function partsToSend'), routes.indexOf('/** Fresh signed URLs'));
  assert.match(carry, /listUploadedParts\(media\.storage_key, media\.multipart_upload_id\)/);
  assert.match(carry, /\.filter\(\(partNumber\) => !have\.has\(partNumber\)\)/);
  // An upload R2 has forgotten is not resumable, and says so rather than hanging.
  assert.match(carry, /if \(error\.name === 'NoSuchUpload'\) return null;/);
  assert.match(routes, /code: 'UPLOAD_GONE'/);
  // Signed URLs expire, so carrying on gets fresh ones.
  assert.match(routes, /signUploadPart\(objectKey, uploadId, partNumber\)/);
  assert.match(api, /\/upload-parts`, \{ headers: bearer\(token\) \}/);
});

test('a part that fails is sent again on its own, and the file is never sent twice', () => {
  const sending = api.slice(api.indexOf('async function sendParts'), api.indexOf('export async function uploadListingVideo'));
  assert.match(sending, /for \(let attempt = 0; attempt < 3; attempt \+= 1\)/, 'each part is retried');
  assert.match(sending, /await pause\(1000 \* \(attempt \+ 1\) \*\* 2\)/, 'and waits longer each time');
  assert.match(sending, /if \(response\.status === 403\) break;/, 'an expired signature needs a new URL, not another try');
  assert.match(sending, /Math\.min\(3, queue\.length\)/, 'a few at a time, so a phone is not swamped');
  assert.match(sending, /done = \(fresh\.uploaded \|\| \[\]\)\.length;/, 'what R2 already holds is not sent again');
});

test('completion joins the parts, and says which are missing instead of failing the upload', () => {
  const joining = routes.slice(routes.indexOf('async function joinParts'), routes.indexOf('* GET /api/properties/:propertyId/videos/:mediaId/upload-parts'));
  // Before the row is claimed: a missing part must not put a video with no
  // file into the finalization queue.
  assert.ok(routes.indexOf('const joined = await joinParts(mediaRecord, res);')
    < routes.indexOf("'claim_property_video_finalization',"), 'the parts are joined before the claim');
  assert.match(joining, /if \(held\.length < expected\) \{/);
  assert.match(joining, /code: 'PARTS_MISSING'/);
  assert.match(joining, /completeMultipartUpload\(media\.storage_key, media\.multipart_upload_id, held\)/);
  assert.match(joining, /\.update\(\{ multipart_upload_id: null \}\)/, 'the upload is over');
  // Joined already by an earlier call: the object is what matters.
  assert.match(joining, /if \(error\.name !== 'NoSuchUpload'\) throw error;\s*\/\/[^\n]*\n\s*return true;/);
});

test('parts nobody came back for are let go of, and a live upload is left alone', () => {
  const cleanup = fs.readFileSync(path.join(__dirname, '..', 'lib', 'videoCleanup.js'), 'utf8');
  const sweep = cleanup.slice(cleanup.indexOf('async function cleanupAbandonedPartedUploads'), cleanup.indexOf('async function runFullCleanup'));
  assert.match(sweep, /listIncompleteUploads\('''?\)|listIncompleteUploads\(''\)/);
  assert.match(sweep, /if \(!startedAt \|\| Date\.now\(\) - startedAt < keepMs\) continue;/);
  assert.match(sweep, /\.eq\('multipart_upload_id', upload\.uploadId\)[\s\S]{0,120}\.in\('status', \['pending', 'uploading'\]\)/);
  assert.match(sweep, /if \(live\) continue;/, 'an upload still going keeps its parts');
  assert.match(sweep, /abortMultipartUpload\(upload\.key, upload\.uploadId\)/);
  assert.match(cleanup, /results\.partedUploads = await cleanupAbandonedPartedUploads\(\);/);
});
