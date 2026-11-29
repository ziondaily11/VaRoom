const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTs } = require('./helpers/loadTs');

// Host verification, steps 1 to 3 (docs/host-verification/PLAN.md): who sees the
// "Get verified" pill, what it says, the status cache, sending an
// application, the attention-card row, and where its notifications lead.

const root = path.join(__dirname, '..');
const link = { __esModule: true, default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children) };
const memoryStorage = () => { const items = {}; return { getItem: (k) => (k in items ? items[k] : null), setItem: (k, v) => { items[k] = String(v); } }; };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

function verification(fetch, storage = memoryStorage()) {
  return loadTs(path.join(root, 'lib', 'verification', 'hostVerification.ts'), {
    mocks: { '../listWizard/photoQuality': { shrinkPhoto: async (file) => file } },
    globals: { window: { sessionStorage: storage }, fetch },
  });
}

const host = (extra = {}) => ({ role: 'host', verified: false, listing_categories: ['venue', 'property'], ...extra });
const status = (application, extra = {}) => ({ eligible: true, verified: false, application, ...extra });

test('who sees the pill and what it says', () => {
  const v = verification(async () => json(200, {}));
  assert.equal(v.canApply(host()), true);
  assert.equal(v.canApply(host({ listing_categories: ['airbnb', 'hotel'] })), true);
  assert.equal(v.canApply(host({ listing_categories: ['property', 'shop'] })), false, 'not open to these niches yet');
  assert.equal(v.canApply(host({ verified: true })), false);
  assert.equal(v.canApply({ role: 'client', verified: false, listing_categories: ['venue'] }), false);
  const stateOf = (s) => (v.promptOf(s) ? v.promptOf(s).state : null);
  assert.equal(stateOf(status(null)), 'start');
  assert.equal(stateOf(status({ status: 'submitted' })), 'review');
  assert.equal(stateOf(status({ status: 'rejected', reason: 'Blurred' })), 'rejected');
  assert.equal(stateOf(status({ status: 'approved' })), 'start', 'approved, then the seal removed: may apply again');
  assert.equal(stateOf(status(null, { verified: true, listings: [] })), null, 'verified, nothing to prove');
  assert.equal(stateOf(status(null, { eligible: false })), null);
  assert.deepEqual([...v.requiredKinds('person', 'passport')], ['id_front', 'selfie']);
  assert.deepEqual([...v.requiredKinds('business', 'alien_id')], ['id_front', 'id_back', 'selfie', 'registration_certificate', 'kra_pin']);
});

test('the status is asked once per account, cached, and refreshed on demand', async () => {
  const calls = [];
  const v = verification(async (url, init) => { calls.push([url, init.headers.Authorization]); return json(200, status(null)); });
  const [a, b] = await Promise.all([v.loadStatus('T1', 'U1'), v.loadStatus('T1', 'U1')]);
  assert.deepEqual(a, b);
  assert.equal(calls.length, 1, 'two callers share one request');
  await v.loadStatus('T1', 'U1');
  assert.equal(calls.length, 1, 'cached');
  await v.loadStatus('T2', 'U2');
  assert.equal(calls.length, 2, 'another account asks for its own');
  await v.loadStatus('T1', 'U1', true);
  assert.deepEqual(calls[2], ['/api/host-verification', 'Bearer T1']);
  assert.equal(v.cachedStatus('U2').eligible, true);
});

test('sending: each needed file is uploaded in order, then the application with their ids', async () => {
  const calls = [];
  let next = 0;
  const v = verification(async (url, init = {}) => {
    calls.push([init.method || 'GET', url, init.body && typeof init.body === 'string' ? JSON.parse(init.body) : init.body]);
    if (url === '/api/host-verification/files') { next += 1; return json(200, { id: `F${next}`, uploadUrl: `https://r2.example/${next}` }); }
    if (url.startsWith('https://r2.example/')) return json(200, {});
    return json(201, { application: { id: 'V1', subject: 'person', status: 'submitted', reason: null, submitted_at: '2026-11-29T10:00:00Z', decided_at: null } });
  });
  const file = (name, type = 'image/jpeg') => ({ name, type, size: 1234 });
  const progress = [];
  const application = await v.sendApplication('T', 'U1', { subject: 'person', idType: 'national_id', legalName: 'Achieng Otieno', businessName: 'ignored' },
    { id_front: file('front.jpg'), id_back: file('back.jpg'), selfie: file('selfie.jpg') }, (done, total) => progress.push(`${done}/${total}`));
  assert.equal(application.id, 'V1');
  assert.deepEqual(progress, ['1/3', '2/3', '3/3']);
  assert.deepEqual(calls.filter(([, url]) => url === '/api/host-verification/files').map(([, , body]) => body.kind), ['id_front', 'id_back', 'selfie']);
  const sent = calls[calls.length - 1];
  assert.deepEqual([sent[0], sent[1]], ['POST', '/api/host-verification']);
  assert.deepEqual(sent[2].files, { id_front: 'F1', id_back: 'F2', selfie: 'F3' });
  assert.equal(sent[2].consent, true);
  assert.equal(sent[2].businessName, undefined, 'a person sends no business name');
  assert.equal(v.promptOf(v.cachedStatus('U1')).state, 'review', 'the pill turns to In review at once');

  await assert.rejects(v.sendApplication('T', 'U1', { subject: 'person', idType: 'passport', legalName: 'A B', businessName: '' }, { id_front: file('front.heic', 'image/heic'), selfie: file('s.jpg') }, () => {}),
    /JPEG, PNG or WebP/);
});

test('the pill and the attention-card row', () => {
  const marks = loadTs(path.join(root, 'components', 'ui', 'VerifiedMarks.tsx'), { mocks: { 'next/link': link } });
  const pill = (state) => renderToStaticMarkup(React.createElement(marks.GetVerifiedLink, { state }));
  assert.match(pill('start'), /href="\/get-verified".*Get verified/s);
  assert.match(pill('review'), /In review/);
  assert.match(pill('rejected'), /Fix and resend/);
  assert.equal(pill(null), '');

  const card = loadTs(path.join(root, 'components', 'hostHome', 'AttentionCard.tsx'), { mocks: { 'next/link': link } }).default;
  const render = (state, view = { kind: 'caught-up', live: 2 }) => renderToStaticMarkup(React.createElement(card, { view, onNotNow: () => {}, verify: state && { state, count: 0 } }));
  assert.match(render('start'), /<a href="\/get-verified" class="attention-row attention-row--link attention-verify">.*Verify your account.*Get verified<\/span><\/a>/s);
  assert.match(render('review'), /<div class="attention-row attention-verify">.*Verification in review/s);
  assert.doesNotMatch(render('review'), /get-verified/, 'nothing to do while in review');
  assert.doesNotMatch(render(null), /attention-verify/);
  assert.match(render('rejected', { kind: 'first-listing' }), /Fix and resend/, 'shown with every state of the card');
  assert.doesNotMatch(render('start', { kind: 'loading' }), /attention-verify/);
});

test('routes: /get-verified is a host page; its notifications lead there', () => {
  const layout = loadTs(path.join(root, 'lib', 'accountRoleLayout.ts'));
  assert.equal(layout.getAccountLayout('/get-verified', '/get-verified', 'host'), 'host');
  assert.equal(layout.getAccountLayout('/get-verified', '/get-verified', 'client'), 'none');
  const { notificationTarget } = loadTs(path.join(root, 'lib', 'notificationsCache.ts'), { globals: { window: undefined } });
  assert.equal(notificationTarget({ type: 'host_verification_rejected', related_entity_type: 'verification', related_entity_id: 'V1' }, 'host'), '/get-verified');
  assert.equal(notificationTarget({ type: 'host_verified', related_entity_type: 'profile', related_entity_id: 'H1' }, 'host'), '/profile');
});

// ---------- Step 2: the right to list ----------

const read = (...parts) => require('node:fs').readFileSync(path.join(root, ...parts), 'utf8');

test('step 2: verified hosts see their listings to prove; the roof needs the host and the listing checked', () => {
  const v = verification(async () => json(200, {}));
  const listing = (id, extra = {}) => ({ id, title: id, category: 'airbnb', location_text: 'Nyali', rights_verified: false, check: null, ...extra });
  const verified = status(null, { eligible: false, verified: true, listings: [
    listing('A'), listing('B', { check: { status: 'rejected', reason: 'Old bill' } }),
    listing('C', { check: { status: 'submitted' } }), listing('D', { rights_verified: true }),
  ] });
  assert.deepEqual(v.promptOf(verified), { state: 'rights', count: 2 }, 'not sent and sent back; not in review or done');
  assert.deepEqual([...v.rightsKinds('airbnb', 'owner')], ['title_document', 'utility_bill']);
  assert.deepEqual([...v.rightsKinds('venue', 'tenant')], ['lease_agreement', 'owner_consent', 'business_permit']);
  assert.equal(v.canApply(host({ verified: true })), false);

  const marks = loadTs(path.join(root, 'components', 'ui', 'VerifiedMarks.tsx'), { mocks: { 'next/link': link } });
  assert.match(renderToStaticMarkup(React.createElement(marks.GetVerifiedLink, { state: 'rights' })), /Verify your spaces/);
  const card = loadTs(path.join(root, 'components', 'hostHome', 'AttentionCard.tsx'), { mocks: { 'next/link': link } }).default;
  const html = renderToStaticMarkup(React.createElement(card, { view: { kind: 'caught-up', live: 4 }, onNotNow: () => {}, verify: { state: 'rights', count: 2 } }));
  assert.match(html, /href="\/get-verified".*Show you can list 2 spaces.*Add proof/s);

  const roofs = [['components', 'booking', 'ListingDetails.tsx'], ['components', 'bookings', 'BookingDetail.tsx'], ['components', 'bookings', 'ClientBookingsView.tsx'],
    ['components', 'hostHome', 'FeedCard.tsx'], ['components', 'marketplace', 'MarketplaceCard.tsx'], ['pages', 'client-home.tsx']];
  for (const file of roofs) assert.match(read(...file), /<VerifiedListingMark verified=\{[^}]*verified && listing\.rights_verified\}/, file.join('/'));
  const queries = [['lib', 'booking', 'bookingListing.ts'], ['lib', 'hostHome', 'hostHome.ts'], ['lib', 'marketplace', 'marketplace.ts'], ['lib', 'profile', 'hostProfile.ts'],
    ['pages', 'client-home.tsx'], ['lib', 'bookmarks', 'bookmarks.ts'], ['lib', 'bookings', 'clientBookings.ts']];
  for (const file of queries) assert.match(read(...file), /rights_verified/, file.join('/') + ' reads rights_verified');
});

test('step 2: sending a listing proof uploads its files, then puts that listing in review at once', async () => {
  const calls = [];
  let next = 0;
  const v = verification(async (url, init = {}) => {
    calls.push([url, typeof init.body === 'string' ? JSON.parse(init.body) : null]);
    if (url === '/api/host-verification/files') { next += 1; return json(200, { id: 'F' + next, uploadUrl: 'https://r2.example/' + next }); }
    if (url.startsWith('https://r2.example/')) return json(200, {});
    return json(201, { check: { id: 'C1', listing_id: 'L1', status: 'submitted', reason: null, submitted_at: '2026-11-29T10:00:00Z', decided_at: null } });
  });
  const listing = { id: 'L1', title: 'Garden Hall', category: 'venue', location_text: 'Karen', rights_verified: false, check: null };
  const before = { eligible: false, verified: true, application: null, listings: [listing] };
  const file = (name) => ({ name, type: 'application/pdf', size: 99 });
  const after = await v.sendRightsCheck('T', 'U1', before, listing, 'tenant',
    { lease_agreement: file('lease.pdf'), owner_consent: file('consent.pdf'), business_permit: file('permit.pdf') }, () => {});
  assert.deepEqual(calls.filter(([url]) => url === '/api/host-verification/files').map(([, body]) => body.kind), ['lease_agreement', 'owner_consent', 'business_permit']);
  const sent = calls[calls.length - 1];
  assert.equal(sent[0], '/api/host-verification/rights');
  assert.deepEqual(sent[1], { listingId: 'L1', holding: 'tenant', consent: true, files: { lease_agreement: 'F1', owner_consent: 'F2', business_permit: 'F3' } });
  assert.equal(after.listings[0].check.status, 'submitted');
  assert.equal(v.promptOf(v.cachedStatus('U1')), null, 'nothing left to prove');
});

test('step 3: a paused host sees why on the pill, the Home row and /get-verified; Host Home reports reach admins', () => {
  const fs = require('node:fs');
  const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
  const v = verification(async () => json(200, {}));
  const paused = status({ status: 'approved' }, { eligible: false, holds: [{ cause: 'report', reason: 'A report about your listing was upheld.', until: '2027-02-27T10:00:00Z' }], listings: [] });
  assert.deepEqual(v.promptOf(paused), { state: 'paused', count: 0 }, 'paused comes before anything else');

  const marks = loadTs(path.join(root, 'components', 'ui', 'VerifiedMarks.tsx'), { mocks: { 'next/link': link } });
  assert.match(renderToStaticMarkup(React.createElement(marks.GetVerifiedLink, { state: 'paused' })), /href="\/get-verified".*Verification paused/s);
  const card = loadTs(path.join(root, 'components', 'hostHome', 'AttentionCard.tsx'), { mocks: { 'next/link': link } }).default;
  const html = renderToStaticMarkup(React.createElement(card, { view: { kind: 'caught-up', live: 1 }, onNotNow: () => {}, verify: { state: 'paused', count: 0 } }));
  assert.match(html, /href="\/get-verified".*Your verified marks are paused.*See why/s);

  const page = read('components', 'verification', 'GetVerified.tsx');
  assert.match(page, /if \(status\.holds\?\.length\) \{[\s\S]*title="Your verified marks are paused"[\s\S]*holdEnds\(hold\)/);
  assert.ok(page.indexOf('status.holds?.length') < page.indexOf('if (status.verified) return <RightsHub'), 'paused before the hub');
  assert.match(read('pages', 'get-verified.tsx'), /if \(status\.verified !== \(profile\.verified === true\)\) void refreshProfile\(\);/);

  // Reports from Host Home go where admins and the automatic rule see them.
  const home = read('lib', 'hostHome', 'hostHome.ts');
  assert.match(home, /apiFetch\('\/api\/listing-reports', \{ method: 'POST', body: \{ listing_id: report\.listingId, reason: report\.reason/);
  assert.doesNotMatch(home, /from\('reports'\)/);
  assert.match(read('pages', 'host-home.tsx'), /submitReport\(\{ listingId: reportTarget\.listingId, reason, details \}\)/);
});
