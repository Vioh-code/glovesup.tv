// F-A1: password hashing (bcrypt cost 12).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const pw = require('../lib/passwords');

// --- Passwords ---

test('hashPassword uses bcrypt cost 12 and a fresh salt', async () => {
  const a = await pw.hashPassword('a long passphrase');
  const b = await pw.hashPassword('a long passphrase');
  assert.match(a, /^\$2b\$12\$/);
  assert.notEqual(a, b);
});

test('verifyPassword accepts the right password and refuses a wrong one', async () => {
  const hash = await pw.hashPassword('a long passphrase');
  assert.equal(await pw.verifyPassword('a long passphrase', hash), true);
  assert.equal(await pw.verifyPassword('a long passphrasE', hash), false);
  assert.equal(await pw.verifyPassword('', hash), false);
});

test('hashPassword refuses over 72 bytes instead of silently truncating', async () => {
  await assert.rejects(pw.hashPassword('a'.repeat(73)));
  await assert.rejects(pw.hashPassword(undefined));
});

test('verifyPassword returns false (not an error) for bad input or a missing hash', async () => {
  assert.equal(await pw.verifyPassword(undefined, '$2b$12$abc'), false);
  assert.equal(await pw.verifyPassword('a'.repeat(73), '$2b$12$abc'), false);
  assert.equal(await pw.verifyPassword('a long passphrase', null), false);
});

test('dummyVerify always returns false and takes real bcrypt time', async () => {
  const t0 = process.hrtime.bigint();
  assert.equal(await pw.dummyVerify('a long passphrase'), false);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms > 20, `took ${ms.toFixed(1)} ms; a cost-12 compare should not be instant`);
});
