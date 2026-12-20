const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadTs } = require('./helpers/loadTs');

// The Stays / Properties search box (components/marketplace/SearchBox.tsx):
// what it suggests, what it remembers, and the page around it.

const root = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));
const mkt = loadTs(path.join(root, 'lib', 'marketplace', 'marketplace.ts'));

/** A client recording each read's calls, and answering each by the columns it selected. */
function fakeClient(answer) {
  const reads = [];
  return {
    reads,
    from(table) {
      const calls = [['from', table]];
      reads.push(calls);
      const builder = new Proxy({}, {
        get(_, prop) {
          if (prop === 'then') return (resolve, reject) => Promise.resolve(answer(calls.find((call) => call[0] === 'select')[1])).then(resolve, reject);
          return (...args) => { calls.push([prop, ...args]); return builder; };
        },
      });
      return builder;
    },
  };
}

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    keys: () => Array.from(map.keys()),
  };
}

const host = (id, location, profile) => ({ location_text: location, host_id: id, host: profile });
const answers = (columns) => {
  if (columns.includes('host:profiles')) {
    const edy = { full_name: 'Edy Stays', username: 'edystays', avatar_url: null, verified: true };
    return { data: [host('h1', 'Karen, Nairobi', edy), host('h1', 'Ngong, Kajiado', edy), host('h2', 'Diani, Kwale', { full_name: null, username: 'edwin', avatar_url: 'a.jpg', verified: false })], error: null };
  }
  if (columns.includes('title')) return { data: [{ id: 'l1', title: 'Edenville Court', category: 'property', location_text: ' Karen, Nairobi ' }], error: null };
  return { data: [{ location_text: 'Eden Gardens, Nairobi' }, { location_text: 'Karen, Nairobi' }], error: null };
};

test('suggestions: places by name or area, hosts of online places by name, the matching areas; all in the search shown', async () => {
  const client = fakeClient(answers);
  const search = { side: 'properties', q: 'old words', category: 'all', guests: '', path: [] };
  const found = await mkt.fetchSuggestions(client, search, ' ed ');
  assert.deepEqual(plain(found.places), [{ id: 'l1', title: 'Edenville Court', category: 'property', location: 'Karen, Nairobi' }]);
  assert.deepEqual(plain(found.hosts), [
    { id: 'h1', name: 'Edy Stays', username: 'edystays', avatarUrl: null, verified: true, area: 'Karen' },
    { id: 'h2', name: 'edwin', username: 'edwin', avatarUrl: 'a.jpg', verified: false, area: 'Diani' },
  ], 'each host once, named by their username when they have no name');
  assert.deepEqual(plain(found.areas), [{ area: 'Eden Gardens', count: 1 }]);

  const [places, hosts] = client.reads;
  const has = (calls, method, ...args) => calls.some((call) => call[0] === method && JSON.stringify(call.slice(1, 1 + args.length)) === JSON.stringify(args));
  for (const calls of [places, hosts]) {
    // The cards' own query: online, on this side.
    assert.ok(has(calls, 'eq', 'moderation_status', 'active'));
    assert.ok(has(calls, 'in', 'category', ['office', 'shop', 'property']));
    assert.ok(calls.some((call) => call[0] === 'gt' && call[1] === 'live_until'));
  }
  assert.ok(has(places, 'or', 'title.ilike.%ed%,location_text.ilike.%ed%,category.ilike.%ed%'), 'the new words, not the ones shown');
  assert.ok(has(places, 'range', 0, 4), 'five places at most');
  assert.match(hosts.find((call) => call[0] === 'select')[1], /host:profiles!listings_host_id_fkey!inner\(full_name,username,avatar_url,verified\)/);
  assert.ok(has(hosts, 'or', 'full_name.ilike.%ed%,username.ilike.%ed%', { referencedTable: 'host' }));
  assert.ok(!hosts.some((call) => call[0] === 'or' && /title\.ilike/.test(call[1])), 'a host is found by name, not by a listing title');
});

test('suggestions are kept a minute and shared; words that are only punctuation read nothing', async () => {
  const client = fakeClient(answers);
  const search = { side: 'stays', q: '', category: 'hotel', guests: '', path: [] };
  const now = new Date('2026-12-20T10:00:00Z');
  const [first, second] = await Promise.all([mkt.fetchSuggestions(client, search, 'Kar', now), mkt.fetchSuggestions(client, { ...search, q: 'shown' }, 'kar', now)]);
  assert.equal(first, second, 'the same words in the same search: one read');
  const reads = client.reads.length;
  await mkt.fetchSuggestions(client, search, 'kar', new Date(now.getTime() + 30 * 1000));
  assert.equal(client.reads.length, reads, 'still fresh');
  await mkt.fetchSuggestions(client, search, 'kar', new Date(now.getTime() + 61 * 1000));
  assert.ok(client.reads.length > reads, 'read again after a minute');
  assert.deepEqual(plain(await mkt.fetchSuggestions(client, search, '%(),')), { places: [], hosts: [], areas: [] });

  let fail = true;
  const flaky = fakeClient((columns) => (fail ? { data: null, error: new Error('offline') } : answers(columns)));
  const other = { ...search, category: 'venue' };
  await assert.rejects(mkt.fetchSuggestions(flaky, other, 'kar'));
  fail = false;
  assert.equal((await mkt.fetchSuggestions(flaky, other, 'kar')).places.length, 1, 'a failed read is not remembered');
});

const recentFor = (localStorage) => loadTs(path.join(root, 'lib', 'marketplace', 'recentSearches.ts'), { globals: { window: { localStorage } } });

test('recent searches: per account, newest first, five at most, the same words once', () => {
  const local = memoryStorage();
  const recent = recentFor(local);
  ['kilimani', 'Karen', 'KILIMANI ', 'a', 'b', 'c', 'd', '   '].forEach((q) => recent.rememberSearch('u1', q));
  assert.deepEqual(plain(recent.readRecentSearches('u1')), ['d', 'c', 'b', 'a', 'KILIMANI']);
  assert.deepEqual(plain(recent.readRecentSearches('u2')), [], 'another account has its own');
  recent.rememberSearch(null, 'westlands');
  assert.deepEqual(plain(recent.readRecentSearches(null)), ['westlands'], 'a visitor has their own');
  assert.deepEqual(local.keys().sort(), ['varoom:marketplace-recent:v1:guest', 'varoom:marketplace-recent:v1:u1']);
  local.setItem('varoom:marketplace-recent:v1:u3', '{not json');
  assert.deepEqual(plain(recent.readRecentSearches('u3')), []);
  const refused = recentFor({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } });
  assert.doesNotThrow(() => refused.rememberSearch('u1', 'karen'));
  assert.deepEqual(plain(refused.readRecentSearches('u1')), []);
});

test('signing out forgets that account’s searches, not another’s', async () => {
  const { clearUserData } = loadTs(path.join(root, 'lib', 'auth', 'clearUserData.ts'), { globals: { window: undefined, sessionStorage: undefined } });
  const local = memoryStorage({
    'varoom:marketplace-recent:v1:u1': '["a"]', 'varoom:marketplace-recent:v1:u2': '["b"]', 'varoom:marketplace-recent:v1:guest': '["c"]',
  });
  await clearUserData('u1', { localStorage: local, sessionStorage: memoryStorage() });
  assert.deepEqual(local.keys().sort(), ['varoom:marketplace-recent:v1:guest', 'varoom:marketplace-recent:v1:u2']);
  await clearUserData(null, { localStorage: local, sessionStorage: memoryStorage() });
  assert.deepEqual(local.keys(), []);
});

test('the box suggests and Enter searches: typing leaves the cards alone', () => {
  const page = read('components', 'marketplace', 'MarketplacePage.tsx');
  const box = read('components', 'marketplace', 'SearchBox.tsx');
  assert.doesNotMatch(page, /SEARCH_DELAY_MS|<input\b/, 'no typing timer, and no box of the page’s own');
  assert.match(page, /if \(!value\.trim\(\) && active\.q\) runSearch\(\{ \.\.\.active, q: '' \}\);/, 'an emptied box shows everything again');
  assert.match(page, /if \(pick\.kind === 'search'\) \{ setDraft\(pick\.q\); runSearch\(\{ \.\.\.active, q: pick\.q \}\); \}/);
  assert.match(page, /else if \(pick\.kind === 'place'\) openListing\(`\/booking\?listing=\$\{pick\.id\}`\);/, 'a place opens as a card does (visitors sign in first)');
  assert.match(page, /router\.push\(hostProfilePath\(pick\.id, pick\.username\)\)/);
  assert.match(page, /areas: \[pick\.area\] \} \}, \{ step: true \}\);/, 'an area filters to it, as the panel’s Location does');
  assert.equal((box.match(/<input\b/g) || []).length, 1);
  assert.match(box, /role="combobox"/);
  assert.match(box, /aria-activedescendant=/);
  assert.match(box, /onMouseDown=\{\(event\) => event\.preventDefault\(\)\}/, 'a click in the list keeps the focus, so it lands on its row');
  assert.match(box, /if \(!\(event\.metaKey \|\| event\.ctrlKey\) \|\| event\.altKey \|\| event\.shiftKey \|\| event\.key\.toLowerCase\(\) !== 'k'\) return;/);
  assert.match(box, /if \(pick\.kind === 'search'\) rememberSearch\(userId, pick\.q\);/);
  assert.match(box, /<VerifiedBadge verified=\{host\.verified\} size=\{14\} \/>/, 'a verified host keeps the seal');
});

test('laptops: the list scrolls as one under the top bar; the map and the custom filter keep their columns', () => {
  const styles = read('components', 'marketplace', 'marketplaceStyles.ts');
  assert.match(styles, /\.marketplace-page:not\(\.map-open\):not\(\.filters-open\)\{ overflow-y:auto; overflow-x:hidden; overscroll-behavior:contain; \}/);
  assert.match(styles, /\.marketplace-page:not\(\.map-open\):not\(\.filters-open\) \.mkt-body\{ flex:none; overflow:visible; \}/);
  assert.match(styles, /\.marketplace-page:not\(\.map-open\):not\(\.filters-open\) > \.mkt-visitor\{ position:sticky; top:0;/, 'visitors keep their bar');
  assert.match(styles, /\.mkt-header\{ position:relative; z-index:5;/, 'the list lies over the cards');
  assert.match(read('components', 'shell', 'shellStyles.ts'), /--shell-top: 62px;/);
});
