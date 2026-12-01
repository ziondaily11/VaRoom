const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const format = loadTs(path.join(root, 'lib', 'bookings', 'format.ts'));
const data = loadTs(path.join(root, 'lib', 'bookings', 'clientBookings.ts'));
const cache = loadTs(path.join(root, 'lib', 'bookings', 'bookingsCache.ts'));
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');

const booking = (over = {}) => ({
  id: 'b1', status: 'approved', start_date: null, end_date: null, hours: null, lease_start_date: null, lease_months: null,
  total_price: 12500, price_unit: null, created_at: '2026-10-01T10:00:00Z',
  listing: { id: 'l1', title: 'Garden Loft', location_text: 'Kilimani', listing_photos: [] },
  host: { id: 'h1', full_name: 'Amina Wanjiru', avatar_url: null },
  ...over,
});

// A recording stand-in for the Supabase query builder: every call is logged
// and awaiting the chain resolves the queued result.
function fakeClient(results) {
  const calls = [];
  const client = {
    calls,
    from(table) {
      const chain = { table, ops: [] };
      calls.push(chain);
      const builder = new Proxy({}, {
        get(_, prop) {
          if (prop === 'then') {
            const result = results.shift() || { data: null, error: null };
            return (resolve) => resolve(result);
          }
          return (...args) => { chain.ops.push([prop, ...args]); return builder; };
        },
      });
      return builder;
    },
  };
  return client;
}

test('dates and rows: stays, hourly and leases (legacy describeDates / detail rows)', () => {
  assert.equal(format.describeDates(booking({ start_date: '2026-11-03', end_date: '2026-11-06' })), '3 Nov 2026 → 6 Nov 2026');
  assert.equal(format.describeDates(booking({ start_date: '2026-11-03', hours: 1 })), '3 Nov 2026 · 1 hour');
  assert.equal(format.describeDates(booking({ lease_start_date: '2026-12-01', lease_months: 6 })), 'From 1 Dec 2026 · 6 months');
  const stay = format.detailRows(booking({ start_date: '2026-11-03', end_date: '2026-11-06' }));
  assert.deepEqual(stay.map((r) => r.label), ['Check-in', 'Check-out', 'Duration']);
  assert.equal(stay[2].value, '3 nights');
  assert.equal(stay[2].icon, 'clock');
  const lease = format.detailRows(booking({ lease_start_date: '2026-12-01', lease_months: 1 }));
  assert.deepEqual(lease.map((r) => [r.label, r.icon]), [['Move-in date', 'calendar'], ['Lease length', 'clock']]);
  assert.equal(lease[1].value, '1 month');
  assert.equal(format.perUnit(booking({ hours: 2 })), ' / stay');
  assert.equal(format.perUnit(booking({ price_unit: 'month' })), ' / month');
  assert.equal(format.firstName('Zion Daily'), 'Zion');
  assert.equal(format.firstName(null), 'there');
});

test('tabs: pending requests are Upcoming ("Awaiting approval"); declined shows as cancelled', () => {
  const now = new Date('2026-11-02T12:00:00Z');
  assert.equal(format.clientTab(booking({ status: 'pending', end_date: '2026-10-01' }), now), 'upcoming');
  assert.equal(format.clientTab(booking({ end_date: '2026-11-10' }), now), 'upcoming');
  assert.equal(format.clientTab(booking({ end_date: '2026-10-10' }), now), 'past');
  for (const status of ['declined', 'expired', 'cancelled']) assert.equal(format.clientTab(booking({ status }), now), 'cancelled');
  assert.equal(format.statusLabel('pending'), 'Awaiting approval');
  assert.equal(format.statusLabel('declined'), 'cancelled');
  assert.equal(format.isCancellable(booking({ status: 'pending' })), true);
  assert.equal(format.isCancellable(booking({ status: 'expired' })), false);
  assert.deepEqual(format.statusHero('pending'), { tone: 'wait', title: 'Waiting for the host', text: 'Your host hasn’t answered this request yet.', intro: 'You pay only after the host approves. You can still cancel this request.' });
  assert.equal(format.statusHero('approved').tone, 'good');
  assert.equal(format.statusHero('completed').title, 'Stay complete');
  for (const status of ['declined', 'cancelled', 'expired']) assert.equal(format.statusHero(status).tone, 'stop', status);
  assert.equal(format.stayHasEnded(booking({ end_date: '2026-11-01' }), now), true);
  assert.equal(format.stayHasEnded(booking({ end_date: '2026-11-02' }), now), false, 'the last day counts until 23:59:59');
});

test('stats count bookings awaiting approval too, apart; money counts confirmed bookings only', () => {
  const now = new Date('2026-11-02T12:00:00Z');
  const stats = format.computeStats([
    booking({ id: 'a', end_date: '2026-12-01', total_price: 1000 }),
    booking({ id: 'b', end_date: '2026-10-01', total_price: '2500' }),
    booking({ id: 'c', status: 'pending', end_date: '2026-11-20', total_price: 9999 }),
    booking({ id: 'd', status: 'completed', end_date: '2026-09-01', total_price: 500 }),
    booking({ id: 'e', status: 'declined', end_date: '2026-11-25', total_price: 7000 }),
    booking({ id: 'f', status: 'cancelled', end_date: '2026-11-25', total_price: 7000 }),
  ], now);
  assert.deepEqual({ ...stats }, { total: 4, awaiting: 1, upcoming: 2, upcomingAwaiting: 1, invested: 4000 });
});

test('list page: own bookings, newest first, one extra row decides hasMore; reviews looked up once', async () => {
  const rows = Array.from({ length: 9 }, (_, i) => booking({ id: `b${i}` }));
  const client = fakeClient([{ data: rows, error: null }, { data: [{ booking_id: 'b2' }], error: null }]);
  const page = await data.fetchClientBookingPage(client, 'u1', 8);
  assert.equal(page.bookings.length, 8);
  assert.equal(page.hasMore, true);
  assert.deepEqual(page.reviewedIds, ['b2']);
  const [list, reviews] = client.calls;
  assert.deepEqual(list.ops.find((op) => op[0] === 'eq'), ['eq', 'client_id', 'u1']);
  assert.deepEqual(list.ops.find((op) => op[0] === 'range'), ['range', 8, 16]);
  assert.equal(reviews.table, 'reviews');
  assert.deepEqual(reviews.ops.find((op) => op[0] === 'in')[2].length, 8);
});

test('unanswered requests older than 48 hours show as expired', () => {
  const now = Date.parse('2026-11-02T12:00:00Z');
  const [old, fresh, approved] = data.applyExpiry([
    booking({ id: 'o', status: 'pending', created_at: '2026-10-30T11:00:00Z' }),
    booking({ id: 'f', status: 'pending', created_at: '2026-11-01T12:00:00Z' }),
    booking({ id: 'a', created_at: '2026-10-01T00:00:00Z' }),
  ], now);
  assert.equal(old.status, 'expired');
  assert.equal(fresh.status, 'pending');
  assert.equal(approved.status, 'approved');
});

test('cancel: only the guest\'s own pending/approved booking becomes "cancelled" (the database tells the host)', async () => {
  const client = fakeClient([{ data: { id: 'b1' }, error: null }]);
  await data.cancelClientBooking(client, { booking: booking(), userId: 'u1' });
  const ops = client.calls[0].ops;
  assert.deepEqual(ops.find((op) => op[0] === 'update'), ['update', { status: 'cancelled' }]);
  assert.deepEqual(ops.filter((op) => op[0] === 'eq'), [['eq', 'id', 'b1'], ['eq', 'client_id', 'u1']]);
  assert.deepEqual(ops.find((op) => op[0] === 'in'), ['in', 'status', ['pending', 'approved']]);
  await assert.rejects(data.cancelClientBooking(fakeClient([{ data: null, error: null }]), { booking: booking(), userId: 'u1' }), /can no longer be cancelled/);
});

test('review: posts rating and comment with the session token; server errors are shown', async () => {
  let request;
  const ok = async (url, init) => { request = { url, init }; return { ok: true, json: async () => ({ review: { id: 'r1', rating: 4, comment: 'Lovely' } }) }; };
  const saved = await data.submitBookingReview({ bookingId: 'b 1', rating: 4, comment: 'Lovely', token: 'tok' }, ok);
  assert.equal(saved.id, 'r1');
  assert.equal(request.url, '/api/bookings/b%201/review');
  assert.equal(request.init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(JSON.parse(request.init.body), { rating: 4, comment: 'Lovely' });
  await assert.rejects(data.submitBookingReview({ bookingId: 'b1', rating: 4, comment: 'x', token: 't' }, async () => ({ ok: false, json: async () => ({ error: 'Already reviewed' }) })), /Already reviewed/);
  await assert.rejects(data.submitBookingReview({ bookingId: 'b1', rating: 4, comment: 'x', token: 't' }, async () => ({ ok: false, json: async () => { throw new Error('html'); } })), /couldn’t submit your review/);
});

test('detail page fetch: another account\'s booking is refused', async () => {
  const theirs = fakeClient([{ data: { ...booking(), client_id: 'someone-else' }, error: null }]);
  assert.equal((await data.fetchOwnBooking(theirs, 'b1', 'u1')).kind, 'not-yours');
  const mine = fakeClient([{ data: { ...booking(), client_id: 'u1' }, error: null }]);
  assert.equal((await data.fetchOwnBooking(mine, 'b1', 'u1')).kind, 'ok');
  assert.equal((await data.fetchOwnBooking(fakeClient([{ data: null, error: null }]), 'b1', 'u1')).kind, 'missing');
});

test('cache: per account, updated in place, cleared on sign-out', () => {
  cache.clearBookingsCache();
  cache.setClientBookings({ userId: 'u1', bookings: [booking()], reviewedIds: [], offset: 1, hasMore: false, fetchedAt: 1 });
  assert.equal(cache.getClientBookings('u2'), null, 'another account never sees it');
  cache.updateCachedBooking('u1', 'b1', { status: 'cancelled' });
  assert.equal(cache.findCachedBooking('u1', 'b1').status, 'cancelled');
  cache.markCachedReviewed('u1', 'b1', { rating: 5, comment: 'Great' });
  assert.deepEqual(cache.getClientBookings('u1').reviewedIds, ['b1']);
  assert.equal(cache.getCachedReview('b1').rating, 5);
  cache.clearBookingsCache();
  assert.equal(cache.getClientBookings('u1'), null);
  assert.equal(cache.getCachedReview('b1'), undefined);
  assert.match(read('lib', 'auth', 'clearUserData.ts'), /clearBookingsCache\(\);/);
});

test('detail: every status shows the details, Contact Support opens /support in a new tab, cancel asks first, payment is a preview', () => {
  const detail = read('components', 'bookings', 'BookingDetail.tsx');
  // One layout for every status; payment and its protection note only once approved; the map once accepted.
  assert.doesNotMatch(detail, /statusMessage|booking-detail-status"><h2>/);
  assert.match(detail, /const hero = statusHero\(booking\.status\);/);
  assert.match(detail, /\{approved && \(\s*<div className="booking-detail-protection">/);
  assert.match(detail, /\{stayed && <MapLink className="booking-detail-map"/);
  assert.match(detail, /const showReview = stayed && \(reviewed \|\| booking\.status === 'completed' \|\| stayHasEnded\(booking\)\);/);
  for (const text of ['View on map</MapLink>', 'Hosted by', 'Total Amount', 'Your payment is protected by VaRoom.', 'Need help?', 'Contact Support ›', 'Cancel this booking?', 'This can’t be undone. The host will be told.', 'Your stay is complete. Share your verified experience with future guests.']) {
    assert.ok(detail.includes(text), text);
  }
  assert.match(detail, /href="\/support" target="_blank" rel="noopener noreferrer">Contact Support ›/);
  // Cancelling asks first, in the app's own dialog (no window.confirm).
  assert.doesNotMatch(detail, /window\.confirm\(/);
  assert.match(detail, /onClick=\{\(\) => setConfirmingCancel\(true\)\}/);
  assert.match(detail, /<ConfirmSheet\s+open=\{confirmingCancel\}/);
  const pay = read('components', 'bookings', 'PayDialog.tsx');
  assert.ok(pay.includes("Online payment isn&apos;t connected yet"));
  assert.match(pay, /clearTimeout/);
});

test('phones open the details page; larger screens hand it to the Bookings rail', () => {
  const layout = read('components', 'bookings', 'usePhoneLayout.ts');
  assert.match(layout, /PHONE_QUERY = '\(max-width: 860px\)'/);
  assert.match(layout, /addEventListener\('change', update\)/);
  assert.match(layout, /removeEventListener\('change', update\)/);
  const page = read('pages', 'booking-approved.tsx');
  assert.match(page, /router\.replace\(bookingId \? `\/bookings\?booking=\$\{encodeURIComponent\(bookingId\)\}` : '\/bookings'\)/);
  for (const text of ['No booking specified', "Couldn't load this booking", "This isn't your booking", 'Loading your booking…', 'aria-label="Back to bookings"', '<h1 className="ba-title">Booking details</h1>']) {
    assert.ok(page.includes(text), text);
  }
  assert.doesNotMatch(page, /appNavigation/);
  const styles = read('components', 'bookings', 'bookingsStyles.ts');
  assert.match(styles, /@media \(min-width:861px\) and \(max-width:1320px\)\{\s*\.bookings-page \.content-row\{ grid-template-columns:minmax\(0, 1fr\) clamp\(320px, 36vw, 460px\); \}/);
  assert.match(styles, /@media \(min-width:521px\)\{\s*@container bookings-feed \(max-width:520px\)\{/, 'laptops keep the row card');
  assert.doesNotMatch(styles, /@container bookings-feed[^{]*\{\s*\.bookings-page #client-bookings-view \.booking-card\{ display:block/, 'no full-width image card outside phones');
  assert.match(styles, /@container booking-detail \(max-width:400px\)/);
  assert.doesNotMatch(styles, /#sidebar|\.nav-item/, 'the shell renders the sidebar');
  assert.match(read('lib', 'notificationsCache.ts'), /matchMedia\('\(min-width: 861px\)'\)/);
});

test('legacy booking-approved.html is retired; old URLs reach the native page', () => {
  assert.equal(fs.existsSync(path.join(root, 'legacy-pages', 'booking-approved.html')), false);
  const config = read('next.config.js');
  assert.match(config, /source: '\/booking-approved\.html',\s*destination: '\/booking-approved'/);
  assert.match(config, /source: '\/legacy-pages\/booking-approved\.html',\s*destination: '\/booking-approved'/);
  const server = fs.readFileSync(path.join(root, '..', 'server', 'server.js'), 'utf8');
  assert.match(server, /app\.get\(\['\/booking-approved', '\/booking-approved\.html', '\/legacy-pages\/booking-approved\.html'\]/);
  assert.doesNotMatch(server, /'\/booking-approved': 'booking-approved\.html'/);
});

test('client view: legacy tabs and wording; pending shown in Upcoming; review only on Past', () => {
  const view = read('components', 'bookings', 'ClientBookingsView.tsx');
  for (const text of ['My Bookings', 'Manage your verified stays, event venues, and workstations in Kenya.', 'Upcoming Bookings', 'Past Stays', 'Cancelled',
    'No upcoming bookings — your next confirmed stay will show up here.', 'No past stays yet.', 'Nothing cancelled or expired.',
    'Stats Summary', 'Total Bookings', 'Total Invested', 'Active Month', 'Back to summary', '★ Reviewed', 'Leave a review', 'View Details',
    'This booking could not be found in your bookings.', 'Loading more bookings...']) {
    assert.ok(view.includes(text), text);
  }
  assert.match(view, /const canReview = tab === 'past' && endMoment\(booking\) < now;/);
  assert.match(view, /tab === 'upcoming' && isCancellable\(booking\)/);
  assert.doesNotMatch(view, /window\.confirm\(/);
  assert.match(view, /const confirmCancel = \(booking: Booking\) => setCancelAsk\(booking\);/);
  assert.match(view, /<ConfirmSheet\s+open=\{cancelAsk !== null\}/);
  assert.match(view, /href=\{`\/booking-approved\?id=\$\{encodeURIComponent\(booking\.id\)\}`\}/);
  assert.match(view, /new IntersectionObserver\(/);
  assert.doesNotMatch(view, /addEventListener\('scroll'/, 'no scroll listeners');
  assert.match(view, /router\.push\(`\/booking-approved\?id=\$\{encodeURIComponent\(selectedId\)\}`\)/, 'narrowing moves open details to their page');
  const hook = read('components', 'bookings', 'useClientBookings.ts');
  assert.match(hook, /BOOKINGS_STALE_MS/);
  assert.match(hook, /if \(inFlight\.current\) return inFlight\.current;/, 'no duplicate page requests');
  const modal = read('components', 'bookings', 'ReviewModal.tsx');
  for (const text of ['How was your experience?', 'Please select a rating.', 'Please write a review before submitting.', 'Thank you for sharing your experience.']) assert.ok(modal.includes(text), text);
});

const host = loadTs(path.join(root, 'lib', 'bookings', 'hostBookings.ts'));

test('host: tabs, month filter, dates and request age (legacy rules)', () => {
  assert.equal(host.hostTabFor('approved'), 'confirmed');
  assert.equal(host.hostTabFor('cancelled'), null);
  const b = { ...booking({ start_date: '2026-10-28', end_date: '2026-10-31' }), client_id: 'c1', client: { full_name: 'Mentor Zion' } };
  assert.equal(host.isBookingInMonth(b, new Date(2026, 9, 1)), true);
  assert.equal(host.isBookingInMonth(b, new Date(2026, 10, 1)), false);
  assert.equal(host.hostDateText(b), '28 Oct 2026 → 31 Oct 2026');
  assert.equal(host.hostDurationText(b), '3 nights');
  assert.equal(host.hostDateText({ ...b, start_date: null, end_date: null }), 'Dates to be confirmed');
  const now = Date.parse('2026-11-02T12:00:00Z');
  assert.equal(host.requestedTime('2026-11-02T11:59:50Z', now), 'Requested 1 min ago');
  assert.equal(host.requestedTime('2026-11-02T09:00:00Z', now), 'Requested 3 hours ago');
  assert.equal(host.requestedTime('2026-10-28T12:00:00Z', now), 'Requested 5 days ago');
  assert.equal(host.requestedTime(null, now), 'Request received recently');
  assert.equal(host.telHref('+254 700-123 456'), 'tel:+254700123456');
});

test('host: approve/decline goes through the server (it checks the host and tells the guest); who can be messaged', async () => {
  const calls = [];
  const viaServer = loadTs(path.join(root, 'lib', 'bookings', 'hostBookings.ts'), {
    mocks: { '../api': { apiFetch: async (url, init) => { calls.push([url, init]); return { status: 'approved' }; } } },
  });
  assert.deepEqual({ ...(await viaServer.respondToBooking('b 1', 'approve')) }, { status: 'approved' });
  await viaServer.respondToBooking('b 1', 'decline');
  assert.deepEqual(calls.map(([url, init]) => [url, init.method, init.body.decision]), [['/api/bookings/b%201/respond', 'POST', 'approve'], ['/api/bookings/b%201/respond', 'POST', 'decline']]);
  for (const status of ['pending', 'approved', 'completed']) assert.equal(host.canMessageGuest({ status }), true, status);
  for (const status of ['declined', 'cancelled', 'expired']) assert.equal(host.canMessageGuest({ status }), false, status);
});

test('host: listing video loads once per listing; videos are kept for less than their 5-minute URL', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.endsWith('/media')) return { ok: true, json: async () => ({ media: [{ id: 'm1', type: 'video' }] }) };
    return { ok: true, json: async () => ({ url: 'https://v/1.mp4', thumbnailUrl: 'https://v/1.jpg' }) };
  };
  assert.deepEqual({ ...(await host.fetchListingVideo('l 1', 't', fetchFn)) }, { videoUrl: 'https://v/1.mp4', thumbnailUrl: 'https://v/1.jpg' });
  assert.deepEqual(calls, ['/api/properties/l%201/media', '/api/media/m1/playback']);
  assert.equal(await host.fetchListingVideo('l1', 't', async () => ({ ok: true, json: async () => ({ media: [{ id: 'p', type: 'photo' }] }) })), null);
  cache.setCachedVideo('l1', null, 0);
  assert.equal(cache.getCachedVideo('l1', cache.VIDEO_TTL_MS - 1), null);
  assert.equal(cache.getCachedVideo('l1', cache.VIDEO_TTL_MS), undefined);
  assert.ok(cache.VIDEO_TTL_MS < 5 * 60 * 1000);
  const view = read('components', 'bookings', 'HostBookingsView.tsx');
  assert.match(view, /new Set\(bookings\.map\(\(b\) => b\.listing && b\.listing\.id\)/, 'deduplicated by listing');
  for (const text of ['Booking request', 'Review this guest request before taking action.', 'Approve booking', 'Location unavailable', 'Date to be confirmed', 'No pending requests', 'No table reservations yet.', 'Call Client', 'This month', 'Booking approved!', 'Booking declined.']) {
    assert.ok(view.includes(text) || read('lib', 'bookings', 'hostBookings.ts').includes(text), text);
  }
});

test('/bookings is the native page inside the app shell', () => {
  const page = read('pages', 'bookings.tsx');
  assert.match(page, /<HostBookingsView key=\{hostId\} hostId=\{hostId\} showToast=\{toast\.show\} switcher=\{switcher\}/);
  assert.match(page, /<ClientBookingsView showToast=\{toast\.show\} switcher=\{switcher\} \/>/);
  assert.match(page, /<MenuButton className="topbar-avatar-btn">/, 'opens the shell drawer');
  assert.equal(fs.existsSync(path.join(root, 'legacy-pages', 'bookings.html')), false);
});

test('bookings.html and its notification widget are retired; old URLs reach the native page', () => {
  const config = read('next.config.js');
  assert.match(config, /source: '\/bookings\.html',\s*destination: '\/bookings'/);
  assert.match(config, /source: '\/legacy-pages\/bookings\.html',\s*destination: '\/bookings'/);
  const server = fs.readFileSync(path.join(root, '..', 'server', 'server.js'), 'utf8');
  assert.match(server, /app\.get\(\['\/bookings', '\/bookings\.html', '\/legacy-pages\/bookings\.html'\]/);
  assert.doesNotMatch(server, /'\/bookings': 'bookings\.html'/);
  assert.doesNotMatch(server, /pageTemplates/, 'the server serves no legacy templates');
  assert.equal(fs.existsSync(path.join(root, 'public', 'js', 'notifications-widget.js')), false);
  const dark = read('public', 'js', 'varoom-dark-theme.css');
  assert.doesNotMatch(dark, /\.rail-card|\.booking-card|booking-approved\.html|bookings\.html/);
  const styles = read('components', 'bookings', 'bookingsStyles.ts');
  assert.match(styles, /html\[data-theme="dark"\] \.bookings-page \.rail-card\{/);
});

test('one date format on both views; booked days for the guest calendar', () => {
  assert.equal(format.formatDate('2026-11-21'), '21 Nov 2026', 'a date-only value is that local day');
  assert.equal(format.formatDate(null), '');
  assert.equal(format.formatDate('not a date'), '');
  const now = new Date(2026, 10, 18);
  const days = format.bookedDays([
    booking({ status: 'approved', start_date: '2026-11-20', end_date: '2026-11-22' }),
    booking({ status: 'pending', start_date: '2026-10-30', end_date: '2026-11-02' }),
    booking({ status: 'declined', start_date: '2026-11-25', end_date: '2026-11-26' }),
    booking({ status: 'approved', lease_start_date: '2026-11-28', lease_months: 6 }),
  ], now);
  assert.deepEqual([...days].sort((a, b) => a - b), [1, 2, 20, 21, 22, 28], 'approved and pending only; this month only; a lease marks its start');
});

test('host: declining asks first; an answer shows its result, then the request leaves', () => {
  const view = read('components', 'bookings', 'HostBookingsView.tsx');
  assert.match(view, /if \(decision === 'decline'\) setDeclineAsk\(booking\);\s+else void respond\(booking, 'approve'\);/);
  assert.match(view, /<ConfirmSheet\s+open=\{declineAsk !== null\}/);
  assert.match(view, /setAnswer\(\{ id: booking\.id, decision, done: true \}\);/);
  assert.match(view, /await collapseCard\(/);
  assert.match(view, /if \(!node \|\| prefersReducedMotion\(\)/, 'no collapse with reduced motion');
  const sheet = read('components', 'bookings', 'ConfirmSheet.tsx');
  assert.match(sheet, /usePresence\(open, EXIT_MS\)/, 'the dialog plays its exit');
  assert.match(sheet, /@media \(prefers-reduced-motion:reduce\)/);
});

test('hosts book stays too: Hosting | My trips on their own account, linked as ?view=trips', () => {
  const links = loadTs(path.join(root, 'lib', 'bookings', 'links.ts'));
  assert.equal(links.ownBookingHref(null, false), '/bookings');
  assert.equal(links.ownBookingHref('a b', false), '/bookings?booking=a%20b');
  assert.equal(links.ownBookingHref(null, true), '/bookings?view=trips');
  assert.equal(links.ownBookingHref('b1', true), '/bookings?view=trips&booking=b1');
  assert.equal(links.bookingsView('trips'), 'trips');
  assert.equal(links.bookingsView(undefined), 'hosting');
  assert.equal(links.bookingsView(['trips']), 'hosting');

  const page = read('pages', 'bookings.tsx');
  assert.match(page, /const ownHost = role === 'host' && hostId === userId;/, 'not while working as a company');
  assert.match(page, /\{ key: 'hosting', label: 'Hosting' \},\s+\{ key: 'trips', label: 'My trips' \},/);
  assert.match(page, /\{\(role === 'client' \|\| view === 'trips'\) && <ClientBookingsView showToast=\{toast\.show\} switcher=\{switcher\} \/>\}/);
  assert.match(page, /onMissingBooking=\{ownHost \? openTrip : undefined\}/, "a linked stay that isn't a request opens under My trips");
  assert.match(read('components', 'bookings', 'HostBookingsView.tsx'), /if \(!booking\) \{ onMissingBooking\?\.\(requestedId\); return; \}/);
  assert.match(read('components', 'bookings', 'ClientBookingsView.tsx'), /router\.query\.view === 'trips' \? \{ view: 'trips' \} : \{\}/, 'selecting a stay keeps My trips');
  assert.match(read('pages', 'booking-approved.tsx'), /const listHref = ownBookingHref\(null, profile\?\.role === 'host'\);/);
  assert.match(read('components', 'booking', 'BookingWidget.tsx'), /href=\{ownBookingHref\(null, profile\?\.role === 'host'\)\}/);
});

test('a venue booked by the day shows its first and last day and counts both', () => {
  const rows = format.detailRows(booking({ start_date: '2026-12-05', end_date: '2026-12-06', price_unit: 'day' }));
  assert.deepEqual(rows.map((r) => r.label), ['First day', 'Last day', 'Duration']);
  assert.equal(rows[2].value, '2 days');
  assert.equal(format.detailRows(booking({ start_date: '2026-12-05', end_date: '2026-12-05', price_unit: 'day' }))[2].value, '1 day');
  assert.equal(format.perUnit(booking({ start_date: '2026-12-05', end_date: '2026-12-05', price_unit: 'day' })), ' / day');
});

test('approved booking: the guest can message the host or use their Reach Out channels; not before approval', () => {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  const auth = { useAuth: () => ({ user: { id: 'g1' }, session: null }) };
  const Detail = loadTs(path.join(root, 'components', 'bookings', 'BookingDetail.tsx'), {
    mocks: {
      'next/link': { __esModule: true, default: ({ href, children, ...rest }) => React.createElement('a', { href, ...rest }, children) },
      '../../lib/auth/AuthProvider': auth,
      '../../lib/supabase/client': { getSupabaseClient: () => null },
      '../maps/LocationCard': { MapLink: ({ children }) => React.createElement('a', null, children) },
    },
  }).default;
  const actions = { onCancel: async () => {}, onMessageHost: () => {}, onReviewed: () => {} };
  const html = (status) => renderToStaticMarkup(React.createElement(Detail, { booking: booking({ status, start_date: '2026-12-21', end_date: '2026-12-24' }), viewerName: 'Wanjiku', reviewed: false, actions }));
  assert.match(html('approved'), /<div class="booking-detail-contact" role="group" aria-label="Contact the host"><button type="button" class="bk-btn booking-detail-contact-msg">.*Message host<\/button><\/div>/, 'channels follow once the host\'s are loaded');
  assert.doesNotMatch(html('pending'), /booking-detail-contact/);
});

// A booking's dates are Postgres `date` columns ("2026-11-21"). new Date()
// reads those as UTC midnight, which is the small hours of that day east of
// UTC and the day before west of it, so a stay used to count as over from
// 03:00 on its own last day in Nairobi. These are written from local parts, so
// they hold wherever the tests run.
const localAt = (year, month, day, hour = 12, minute = 0) => new Date(year, month - 1, day, hour, minute);

test('a booking is over at the end of its last day where the person is, not at UTC midnight', () => {
  const stay = booking({ start_date: '2026-11-20', end_date: '2026-11-21' });

  assert.equal(format.clientTab(stay, localAt(2026, 11, 21, 0, 1)), 'upcoming', 'just after midnight on the last day');
  assert.equal(format.clientTab(stay, localAt(2026, 11, 21, 3, 30)), 'upcoming', 'the old bug: past from 03:00 in Nairobi');
  assert.equal(format.clientTab(stay, localAt(2026, 11, 21, 23, 59)), 'upcoming', 'the last day counts to its end');
  assert.equal(format.clientTab(stay, localAt(2026, 11, 22, 0, 1)), 'past', 'the next day it is past');

  // An hours booking has no end_date, so it falls back to its start day.
  const hours = booking({ start_date: '2026-11-21', hours: 3, start_time: '14:00:00', end_time: '17:00:00' });
  assert.equal(format.clientTab(hours, localAt(2026, 11, 21, 10)), 'upcoming', 'it has not happened yet');
  assert.equal(format.clientTab(hours, localAt(2026, 11, 22, 1)), 'past');

  // endMoment and stayHasEnded now agree, and canReview follows the tab.
  assert.equal(format.stayHasEnded(stay, localAt(2026, 11, 21, 3, 30)), false);
  assert.equal(format.endMoment(stay) < localAt(2026, 11, 21, 3, 30), false, 'no review before the stay is over');
  assert.equal(format.stayHasEnded(stay, localAt(2026, 11, 22, 1)), true);
  assert.equal(format.endMoment(stay) < localAt(2026, 11, 22, 1), true);

  // The rail's "upcoming" count uses the same rule.
  assert.equal(format.computeStats([stay], localAt(2026, 11, 21, 3, 30)).upcoming, 1);
  assert.equal(format.computeStats([stay], localAt(2026, 11, 22, 1)).upcoming, 0);
});

test('a lease ends on the clamped day, so one month after 31 January is 28 February', () => {
  const lease = (over) => booking({ lease_start_date: '2026-01-31', lease_months: 1, ...over });
  const end = format.endMoment(lease());
  assert.deepEqual([end.getFullYear(), end.getMonth() + 1, end.getDate()], [2026, 2, 28], 'not 3 March');
  assert.equal(format.clientTab(lease(), localAt(2026, 2, 28, 12)), 'upcoming');
  assert.equal(format.clientTab(lease(), localAt(2026, 3, 1, 12)), 'past', 'the old bug gave three more days');

  const sixMonths = format.endMoment(booking({ lease_start_date: '2026-12-01', lease_months: 6 }));
  assert.deepEqual([sixMonths.getFullYear(), sixMonths.getMonth() + 1, sixMonths.getDate()], [2027, 6, 1]);
  // A lease with no length still ends on its start day rather than NaN.
  const noMonths = format.endMoment(booking({ lease_start_date: '2026-12-01', lease_months: null }));
  assert.deepEqual([noMonths.getMonth() + 1, noMonths.getDate()], [12, 1]);
});

test('one date-only parser serves the whole file, and a booking with no dates falls back to when it was made', () => {
  assert.deepEqual(
    [format.localDay('2026-11-21').getFullYear(), format.localDay('2026-11-21').getMonth() + 1, format.localDay('2026-11-21').getDate()],
    [2026, 11, 21],
  );
  assert.equal(format.localDay('2026-11-21T10:00:00Z'), null, 'a full timestamp is an instant, not a day');
  assert.equal(format.localDay(''), null);
  assert.equal(format.localDay(null), null);
  assert.equal(format.endOfLocalDay('2026-11-21').getHours(), 23);
  assert.equal(format.endOfLocalDay('not a date'), null);

  // Unchanged: a booking with no dates at all sorts by when it was created.
  assert.equal(format.endMoment(booking()).toISOString(), '2026-10-01T10:00:00.000Z');
  // Unchanged: the dots on the rail calendar still cover the whole stay.
  assert.deepEqual([...format.bookedDays([booking({ start_date: '2026-11-20', end_date: '2026-11-22' })], localAt(2026, 11, 15))], [20, 21, 22]);
});
