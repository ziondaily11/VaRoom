const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const photos = loadTs(path.join(root, 'components', 'resolveStoredPhotoUrl.ts'));

test('a client without a photo gets the default picture; a host keeps their initial; real photos win', () => {
  const DEFAULT = '/assets/avatar-default.webp';
  assert.equal(photos.DEFAULT_CLIENT_AVATAR, DEFAULT);
  assert.equal(photos.personAvatarUrl(null, 'client'), DEFAULT);
  assert.equal(photos.personAvatarUrl('', 'client'), DEFAULT);
  assert.equal(photos.personAvatarUrl(null, 'host'), null, 'hosts keep their initial');
  assert.equal(photos.personAvatarUrl(null, null), null);
  assert.equal(photos.personAvatarUrl('https://lh3.googleusercontent.com/a/x', 'client'), 'https://lh3.googleusercontent.com/a/x', 'a Google photo as it is');
  assert.equal(photos.personAvatarUrl('photos/production/avatars/u1.jpg', 'client'), '/api/photos/avatars/photos/production/avatars/u1.jpg?w=192');
  const file = path.join(root, 'public', 'assets', 'avatar-default.webp');
  assert.ok(fs.statSync(file).size < 4 * 1024, 'the default picture stays tiny');
});

test('every place a client can appear uses it', () => {
  const uses = {
    'components/shell/ClientSidebar.tsx': [/resolveAvatar\(user\?\.avatar_url\) \|\| DEFAULT_CLIENT_AVATAR/, /\(acct\.role === 'client' \? DEFAULT_CLIENT_AVATAR : null\)/],
    'components/shell/HostSidebar.tsx': [/personAvatarUrl\(acct\.avatar_url, acct\.role, supabaseClient\)/],
    'components/profile/ProfileTopbar.tsx': [/personAvatarUrl\(account\.avatar_url, account\.role, client\)/],
    'pages/profile.tsx': [/personAvatarUrl\(own\.avatar_url, own\.role, getSupabaseClient\(\), PHOTO_WIDTH\.thumb\)/],
    'components/bookings/HostBookingsView.tsx': [/personAvatarUrl\(guest\.avatar_url, 'client', getSupabaseClient\(\)\)/],
    'components/calendar/TimeGrid.tsx': [/personAvatarUrl\(src, 'client', getSupabaseClient\(\)\)/],
    'components/calendar/DetailsPanel.tsx': [/personAvatarUrl\(src, 'client', getSupabaseClient\(\)\)/],
    'components/settings/SettingsSections.tsx': [/personAvatarUrl\(account\.avatar_url, account\.role, getSupabaseClient\(\)\)/],
    'lib/reviews/varoomReviews.ts': [/personAvatarUrl\(row\.author_avatar_url\?\.trim\(\) \|\| null, row\.author_role === 'host' \? 'host' : 'client', client\)/],
    'components/chat/ConversationAvatar.tsx': [/resolveChatAvatarUrl\(url\) \|\| \(role === 'client' \? DEFAULT_CLIENT_AVATAR : null\)/],
  };
  for (const [file, patterns] of Object.entries(uses)) for (const pattern of patterns) assert.match(read(...file.split('/')), pattern, file);
  // Chats: in a host's chat the other person is the guest.
  const chats = read('pages', 'chats.tsx');
  assert.equal((chats.match(/role=\{(c|activeConversation\??)\.role === 'host' \? 'client' : null\}/g) || []).length, 3);
});

test('migration 000110 gives existing Google clients their Google photo, once, and nothing else', () => {
  const sql = read('..', 'server', 'migrations', '20261202_000110_client_google_avatars.sql');
  const update = sql.split('\n').filter((line) => !line.startsWith('--')).join('\n');
  assert.match(update, /^update public\.profiles p\nset avatar_url = /m);
  assert.match(update, /and p\.role = 'client'/);
  assert.match(update, /and nullif\(btrim\(p\.avatar_url\), ''\) is null/, 'only an empty photo');
  assert.match(update, /like 'https:\/\/%\.googleusercontent\.com\/%';/, 'only a Google-hosted https photo');
  assert.equal((update.match(/^update /gm) || []).length, 1);
  assert.match(sql, /-- Check first \(must work/);
  assert.match(sql, /-- Undo/);
});
