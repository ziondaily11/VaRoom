'use strict';

// VaRoom's verification marks (components/ui/VerifiedMarks.tsx): the crimson
// seal after a verified host's name, and the roof mark on a listing VaRoom
// checked they may list (host verified and listing rights_verified), the same
// everywhere.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const marks = loadTs(path.join(root, 'components', 'ui', 'VerifiedMarks.tsx'));
const html = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));

test('the seal and the roof mark show only when verified is true, labelled "Verified by VaRoom"', () => {
  for (const verified of [undefined, null, false]) {
    assert.equal(html(marks.VerifiedBadge, { verified }), '', `no seal for ${verified}`);
    assert.equal(html(marks.VerifiedListingMark, { verified }), '', `no roof for ${verified}`);
  }
  const seal = html(marks.VerifiedBadge, { verified: true, size: 18 });
  assert.match(seal, /^<svg width="18" height="18" viewBox="0 0 24 24" role="img" aria-label="Verified by VaRoom"/);
  assert.match(seal, /<title>Verified by VaRoom<\/title><polygon points="12,1 /);
  assert.match(seal, /fill="#C41E3A"/);
  const roof = html(marks.VerifiedListingMark, { verified: true });
  assert.match(roof, /aria-label="Verified by VaRoom: the host may list this space"/);
  assert.match(roof, /<path d="M12 2\.2 21\.6 9\.9V20/);
});

test('every place a host is named or their listing shown uses the shared marks with the host flag', () => {
  const uses = {
    'pages/client-home.tsx': ['<VerifiedBadge verified={host.verified} />', '<VerifiedListingMark verified={host.verified && listing.rights_verified} size={14} />'],
    'components/hostHome/FeedCard.tsx': ['<VerifiedBadge verified={host.verified} />', 'hostVerified={Boolean(host.verified)}'],
    'components/media/VideoPlayer.tsx': ['<VerifiedBadge verified={details.hostVerified} size={15} />'],
    'components/booking/ListingDetails.tsx': ['<VerifiedListingMark verified={listing.host.verified && listing.rights_verified} size={22} />', '<VerifiedBadge verified={listing.host.verified} size={17} />'],
    'components/bookings/ClientBookingsView.tsx': ['<VerifiedBadge verified={host.verified} size={14} />', '<VerifiedListingMark verified={host.verified && listing.rights_verified} size={14} />'],
    'components/bookings/BookingDetail.tsx': ['<VerifiedBadge verified={host.verified} size={15} />', '<VerifiedListingMark verified={host.verified && listing.rights_verified} size={16} />'],
    'pages/chats.tsx': ['<VerifiedBadge verified={participant?.verified} size={14} />', '<VerifiedBadge verified={activeConversation?.participant?.verified} size={15} />'],
    'components/chat/ConversationInfo.tsx': ['<VerifiedBadge verified={person?.verified} size={17} />'],
    'components/hostProfile/ProfileHero.tsx': ['<VerifiedBadge verified={host.verified} size={20} />'],
    'components/profile/ProfileHeader.tsx': ['<VerifiedBadge verified={profile.verified} size={22} />'],
    'components/marketplace/MarketplaceCard.tsx': ['<VerifiedListingMark verified={listing.host?.verified && listing.rights_verified} size={14} />'],
    'components/shell/HostSidebar.tsx': ['<VerifiedBadge verified={user?.verified} size={14} />'],
    'components/settings/TeamSection.tsx': ['<VerifiedBadge verified={row.host.verified} size={14} />'],
  };
  for (const [file, snippets] of Object.entries(uses)) {
    const text = read(...file.split('/'));
    for (const snippet of snippets) assert.ok(text.includes(snippet), `${file}: ${snippet}`);
  }
  // The data carries the flag.
  assert.match(read('lib', 'bookings', 'clientBookings.ts'), /host:profiles!bookings_host_id_fkey\(id,full_name,avatar_url,username,verified\)/);
  assert.match(read('lib', 'profile', 'hostProfile.ts'), /host:profiles!listings_host_id_fkey\(verified\)'/);
  assert.match(read('lib', 'bookmarks', 'bookmarks.ts'), /host:profiles!listings_host_id_fkey\(verified\)\)'/);
  assert.match(read('lib', 'team', 'team.ts'), /const PERSON = 'id,full_name,username,avatar_url,verified';/);
  assert.match(read('..', 'server', 'routes', 'chatRoutes.js'), /\.select\('id,full_name,username,avatar_url,phone,deactivated_at,verified'\)/);
  // The old ticks are gone, and feeds saved before the flag showed are dropped.
  for (const file of ['pages/client-home.tsx', 'components/hostHome/FeedCard.tsx', 'components/hostHome/hostHomeStyles.ts', 'pages/ClientHome.module.css', 'components/hostProfile/HostProfile.tsx', 'components/hostProfile/ProfileHero.tsx', 'lib/booking/bookingIcons.ts']) {
    assert.doesNotMatch(read(...file.split('/')), /✔|verified-tick|BadgeCheck|ICON_VERIFIED|\.verified \{/, file);
  }
  assert.match(read('lib', 'listingFeedCache.ts'), /const ENTRY_VERSION = 5;/);
});

test('a long title or name is cut with "…" while its mark stays visible after it (MarkedText)', () => {
  const roof = React.createElement(marks.VerifiedListingMark, { verified: true, size: 14 });
  const out = html(marks.MarkedText, { mark: roof, children: 'Modern Two-Bedroom Apartment with a very long title' });
  // Only the text is cut; the mark sits outside the cut and never shrinks.
  assert.match(out, /^<span style="display:flex;align-items:center;min-width:0;max-width:100%" data-marked-text=""><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="Modern Two-Bedroom Apartment with a very long title">Modern Two-Bedroom Apartment with a very long title<\/span><svg /);
  assert.match(out, /<\/span><svg[^>]*style="display:inline-block;flex:none;/);
  assert.doesNotMatch(html(marks.MarkedText, { mark: null, children: React.createElement('b', null, 'x') }), /title=/, 'hover text only for plain text');

  // Every element that cuts its text with an ellipsis puts the mark outside the cut.
  const uses = {
    'components/marketplace/MarketplaceCard.tsx': '<div className="card-title"><MarkedText mark={<VerifiedListingMark verified={listing.host?.verified && listing.rights_verified} size={14} />}>{title}</MarkedText></div>',
    'components/bookings/BookingDetail.tsx': '<h3 className="booking-detail-property-title"><MarkedText mark={<VerifiedListingMark verified={host.verified && listing.rights_verified} size={16} />}>{title}</MarkedText></h3>',
    'components/shell/HostSidebar.tsx': '<span className="account-menu-row-name"><MarkedText mark={<VerifiedBadge verified={user?.verified} size={14} />}>{displayName}</MarkedText></span>',
  };
  for (const [file, use] of Object.entries(uses)) assert.ok(read(file).includes(use), file);
  assert.ok(read('components/bookings/BookingDetail.tsx').includes('<div className="booking-detail-host-name"><MarkedText mark={<VerifiedBadge verified={host.verified} size={15} />}>{hostName}</MarkedText></div>'));
  assert.match(read('components/shell/HostSidebar.tsx'), /<span className="account-identity-name" id="acct-name-collapsed">\s*<MarkedText mark=\{<VerifiedBadge verified=\{user\?\.verified\} size=\{14\} \/>\}>\{displayName\}<\/MarkedText>/);
  assert.match(read('pages/chats.tsx'), /<div className="contact-name"><MarkedText mark=/);
});
