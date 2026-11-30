'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Notifications are written only by the server and security-definer database
// functions (migration 000107): no API lets a user create one for someone
// else, and the table grants signed-in users only marking read and deleting.

const root = path.join(__dirname, '..');

test('no route lets a user create a notification', () => {
  assert.equal(fs.existsSync(path.join(root, 'routes', 'notificationRoutes.js')), false);
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert.doesNotMatch(server, /notificationRoutes/);
  for (const file of fs.readdirSync(path.join(root, 'routes'))) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'routes', file), 'utf8'), /\.post\(\s*['"]\/notifications['"]/, file);
  }
});

test('migration 000107: users only mark read and delete their own notifications', () => {
  const sql = fs.readFileSync(path.join(root, 'migrations', '20261130_000107_notifications_server_only_writes.sql'), 'utf8');
  for (const policy of ['"Any logged-in user can create a notification for someone else"', 'notifications_insert_own_or_actor', '"Users can mark their own notifications read"']) {
    assert.ok(sql.includes(`drop policy if exists ${policy} on public.notifications;`), policy);
  }
  assert.match(sql, /^revoke insert, update on public\.notifications from authenticated;$/m);
  assert.match(sql, /^grant update \(read\) on public\.notifications to authenticated;$/m);
});
