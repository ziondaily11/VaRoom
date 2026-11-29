const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTs } = require('./helpers/loadTs');

// Host verification, step 1 (docs/host-verification/PLAN.md): who sees the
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
  assert.equal(v.stateOf(status(null)), 'start');
  assert.equal(v.stateOf(status({ status: 'submitted' })), 'review');
  assert.equal(v.stateOf(status({ status: 'rejected', reason: 'Blurred' })), 'rejected');
  assert.equal(v.stateOf(status({ status: 'approved' })), 'start', 'approved, then the seal removed: may apply again');
  assert.equal(v.stateOf(status(null, { verified: true })), null);
  assert.equal(v.stateOf(status(null, { eligible: false })), null);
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
  assert.equal(v.stateOf(v.cachedStatus('U1')), 'review', 'the pill turns to In review at once');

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
  const render = (verify, view = { kind: 'caught-up', live: 2 }) => renderToStaticMarkup(React.createElement(card, { view, onNotNow: () => {}, verify }));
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
