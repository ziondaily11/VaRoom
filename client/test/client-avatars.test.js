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
    'components/shell/ClientSidebar.tsx': [/resolveAvatar\(user\?\.avatar_url\) \|\| DEFAULT_CLIENT_AVATAR/],
    // The account menu in both sidebars and the top bar.
    'components/shell/AccountMenuList.tsx': [/personAvatarUrl\(account\.avatar_url, account\.role, supabaseClient\)/],
    'components/shell/TopBar.tsx': [/personAvatarUrl\(user\.avatar_url, variant, supabaseClient\)/],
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

const google = loadTs(path.join(root, 'lib', 'auth', 'googlePicture.ts'));

// A 24x24 RGBA picture: a plain colour with a block "letter" whose edges blend into it.
function drawn(back, front) {
  const px = [];
  for (let y = 0; y < 24; y += 1) for (let x = 0; x < 24; x += 1) {
    const t = x >= 8 && x <= 15 && y >= 6 && y <= 17 ? (x === 8 || x === 15 ? 0.5 : 1) : 0;
    px.push(...back.map((c, k) => Math.round(c + t * (front[k] - c))), 255);
  }
  return px;
}
function photo() {
  const px = [];
  for (let y = 0; y < 24; y += 1) for (let x = 0; x < 24; x += 1) px.push((x * 37 + y * 11) % 256, (x * 7 + y * 53) % 256, (x * y * 13) % 256, 255);
  return px;
}

test("a picture Google drew (a letter on a plain colour) is told apart from a photo", () => {
  assert.equal(google.isFlatPicture(drawn([0, 137, 123], [255, 255, 255])), true, 'a white letter on teal');
  assert.equal(google.isFlatPicture(drawn([161, 194, 250], [68, 117, 225])), true, "Google's blue figure");
  assert.equal(google.isFlatPicture(drawn([200, 200, 200], [200, 200, 200])), true, 'one colour');
  assert.equal(google.isFlatPicture(photo()), false, 'a photo');
  const noisy = drawn([0, 137, 123], [255, 255, 255]);
  for (const p of [50, 90, 130, 170, 210, 250, 290]) noisy.splice(p * 4, 3, 255, 0, 0);
  assert.equal(google.isFlatPicture(noisy), false, 'more than a few stray pixels is a photo');
  assert.equal(google.googleHostedUrl('https://lh3.googleusercontent.com/a/x=s96-c'), 'https://lh3.googleusercontent.com/a/x=s96-c');
  for (const bad of ['http://lh3.googleusercontent.com/a/x', 'https://googleusercontent.com.evil.example/a', 'photos/production/avatars/u1.jpg', null]) assert.equal(google.googleHostedUrl(bad), null, String(bad));
});

test('a saved Google picture is cleared only when Google drew it, and only that same picture', async () => {
  const updates = [];
  const client = { from: (table) => ({ update: (row) => ({ eq: (a, x) => ({ eq: async (b, y) => { updates.push({ table, row, [a]: x, [b]: y }); return { error: null }; } }) }) }) };
  // No browser here: the picture cannot be checked, so nothing changes.
  assert.equal(await google.clearDrawnGooglePicture(client, 'u1', 'https://lh3.googleusercontent.com/a/x'), false);
  assert.equal(await google.clearDrawnGooglePicture(client, 'u1', 'photos/production/avatars/u1.jpg'), false, 'an uploaded photo is never checked');
  assert.deepEqual(updates, []);
  const source = read('lib', 'auth', 'googlePicture.ts');
  assert.match(source, /update\(\{ avatar_url: null \}\)\.eq\('id', userId\)\.eq\('avatar_url', avatarUrl as string\)/, 'only clears the picture it checked');
  const provider = read('lib', 'auth', 'AuthProvider.tsx');
  assert.equal((provider.match(/clearDrawnPicture\((user\.id|userId), (result\.data|profile)\);/g) || []).length, 2, 'checked on every profile load');
});

test("your own sidebar shows your saved photo, not the Google sign-in picture", () => {
  const identity = loadTs(path.join(root, 'lib', 'shell', 'shellIdentity.ts'));
  const base = { hasMounted: true, stored: null, initial: { full_name: 'i' }, fallback: { full_name: 'f', username: 'f' } };
  const authUser = { id: 'u1', email: 'z@example.com', user_metadata: { avatar_url: 'https://lh3.googleusercontent.com/a/letter' } };
  assert.equal(identity.resolveShellIdentity({ ...base, authUser, profile: { id: 'u1', role: 'client', avatar_url: null } }).avatar_url, null);
  assert.equal(identity.resolveShellIdentity({ ...base, authUser, profile: { id: 'u1', role: 'client', avatar_url: 'photos/a.jpg' } }).avatar_url, 'photos/a.jpg');
});
