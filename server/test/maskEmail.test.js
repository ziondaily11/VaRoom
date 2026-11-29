const test = require('node:test');
const assert = require('node:assert/strict');
const { maskEmail, maskEmailsIn, maskEmailsDeep, maskTicket, maskReply } = require('../lib/maskEmail');

test('an email keeps its first two letters and its domain', () => {
  assert.equal(maskEmail('marywanjiku254@gmail.com'), 'ma***@gmail.com');
  assert.equal(maskEmail('jo@yahoo.com'), 'j***@yahoo.com');
  assert.equal(maskEmail('a@b.co'), 'a***@b.co');
  assert.equal(maskEmail(null), null);
  assert.equal(maskEmail('not an email'), 'not an email');
});

test('emails written inside text are masked, the rest is left alone', () => {
  assert.equal(maskEmailsIn('Write to me at jane.doe+work@mail.example.co.ke, thanks.'), 'Write to me at ja***@mail.example.co.ke, thanks.');
  assert.equal(maskEmailsIn('VaRoom Support <support@varoom.co.ke>'), 'VaRoom Support <su***@varoom.co.ke>');
  assert.equal(maskEmailsIn(null), null);
  assert.deepEqual(maskEmailsDeep({ role: 'support', email: 'elvis@varoom.co.ke', nested: ['x@y.com'] }), { role: 'support', email: 'el***@varoom.co.ke', nested: ['x***@y.com'] });
});

test('a ticket emailed without a name hides the address it was named after', () => {
  const ticket = { email: 'marywanjiku254@gmail.com', name: 'marywanjiku254', subject: 'Help', message: 'I am marywanjiku254, also at other@site.com' };
  const shown = maskTicket(ticket);
  assert.equal(shown.email, 'ma***@gmail.com');
  assert.equal(shown.name, 'ma***@gmail.com');
  assert.equal(shown.nameless, true);
  assert.equal(shown.message, 'I am ma***, also at ot***@site.com');
  const reply = maskReply({ message: 'Hi marywanjiku254,\n\nThanks.', recipient: 'marywanjiku254@gmail.com', sender: 'VaRoom Support <support@varoom.co.ke>', provider_error: null }, ticket);
  assert.equal(reply.message, 'Hi ma***,\n\nThanks.');
  assert.equal(reply.recipient, 'ma***@gmail.com');
  assert.equal(reply.provider_error, null);
});

test('a named ticket keeps its name', () => {
  const shown = maskTicket({ email: 'jane@x.com', name: 'Jane Wanjiru', subject: 'Re: jane@x.com', message: 'jane is my nickname' });
  assert.deepEqual([shown.name, shown.subject, shown.message, shown.nameless], ['Jane Wanjiru', 'Re: ja***@x.com', 'jane is my nickname', false]);
});
