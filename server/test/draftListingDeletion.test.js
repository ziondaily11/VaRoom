'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repositoryRoot = path.join(__dirname, '..', '..');
const migration = fs.readFileSync(
  path.join(__dirname, '..', 'migrations', '20261014_000039_delete_draft_listings.sql'),
  'utf8'
);
const lifecycleMigration = fs.readFileSync(
  path.join(__dirname, '..', 'migrations', '20261018_000040_draft_media_lifecycle.sql'),
  'utf8'
);
const route = fs.readFileSync(path.join(__dirname, '..', 'routes', 'listingRoutes.js'), 'utf8');
// The owner's listing menu (host-listing-controls.js is retired).
const controls = ['components/listings/HostListingMenu.tsx', 'components/listings/listingMenuStyles.ts', 'lib/listings/hostListingActions.ts']
  .map((file) => fs.readFileSync(path.join(repositoryRoot, 'client', file), 'utf8')).join('\n');
// The native profile (legacy profile.html is retired): its menu, the shared
// listing events and the page's own state.
const profile = ['components/listings/HostListingMenu.tsx', 'components/listings/listingMenuStyles.ts', 'lib/listings/hostListingActions.ts', 'pages/profile.tsx']
  .map((file) => fs.readFileSync(path.join(repositoryRoot, 'client', file), 'utf8')).join('\n');

test('draft deletion SQL is service-only and rejects non-drafts and retained history', () => {
  assert.match(migration, /availability_status in \('available', 'booked', 'unavailable', 'paused', 'draft'\)/);
  assert.match(migration, /v_status <> 'draft'/);
  assert.match(migration, /public\.bookings b where b\.listing_id = p_listing_id/);
  assert.match(migration, /public\.table_reservations r where r\.listing_id = p_listing_id/);
  assert.match(migration, /public\.billing_payments bp where bp\.listing_id = p_listing_id/);
  assert.match(migration, /grant execute on function public\.varoom_delete_draft_listing\(uuid, uuid\) to service_role/);
  assert.match(migration, /on delete set null/);
});

test('host deletion endpoint verifies ownership and gathers media in the deletion transaction', () => {
  assert.match(route, /const user = await authenticatedHost\(req, res\);[\s\S]*?router\.delete\('\/listings\/:id'/);
  assert.match(route, /rpc\('varoom_discard_draft_listing'/);
  assert.match(route, /cleanup: 'queued'/);
  assert.match(lifecycleMigration, /create table if not exists public\.draft_media_cleanup_jobs/);
  assert.match(lifecycleMigration, /create or replace function public\.claim_draft_media_cleanup/);
});

test('host controls label draft deletion explicitly and remove deleted listings from profile tabs', () => {
  assert.match(controls, /Delete draft permanently/);
  assert.match(controls, /including Discover and all profiles/);
  assert.match(controls, /LISTING_DELETED_MEDIA_CLEANUP_FAILED/);
  // The menu opens in a portal on the page body, scrolling when it is taller than the screen.
  assert.match(controls, /createPortal\([\s\S]*?document\.body,/);
  assert.match(controls, /\.vr-listing-menu\{ position:fixed;[^}]*overflow-y:auto;/);
  assert.match(profile, /\.vr-listing-menu\{ position:fixed;/);
  assert.match(profile, /overscroll-behavior:contain/);
  assert.match(profile, /varoom:listing-deleted/);
  assert.match(profile, /listingIds: category\.listingIds\.filter\(\(listingId\) => listingId !== id\)/);
});
