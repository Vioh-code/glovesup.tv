// F-A2: the app refuses to start without SESSION_SECRET.
// These tests clear the variables themselves and never print real values.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { loadConfig } = require('../lib/config');

const good = {
  SESSION_SECRET: crypto.randomBytes(32).toString('hex'), // 64 chars
  NODE_ENV: 'test',
};

test('a full config loads', () => {
  const c = loadConfig(good);
  assert.equal(c.sessionSecret, good.SESSION_SECRET);
  assert.deepEqual(Object.keys(c).sort(), ['isProduction', 'sessionSecret']);
  assert.equal(c.isProduction, false);
  assert.equal(loadConfig({ ...good, NODE_ENV: 'production' }).isProduction, true);
});

test('missing SESSION_SECRET is refused', () => {
  assert.throws(() => loadConfig({ ...good, SESSION_SECRET: undefined }), /SESSION_SECRET/);
  assert.throws(() => loadConfig({ ...good, SESSION_SECRET: '' }), /SESSION_SECRET/);
});

test('a SESSION_SECRET under 32 characters is refused', () => {
  assert.throws(() => loadConfig({ ...good, SESSION_SECRET: 'x'.repeat(31) }), /SESSION_SECRET/);
  assert.ok(loadConfig({ ...good, SESSION_SECRET: 'x'.repeat(32) }));
});

test('DOB_ENC_KEY is no longer needed or read (dates of birth are not stored)', () => {
  assert.ok(loadConfig({ ...good, DOB_ENC_KEY: undefined }));
  assert.ok(loadConfig({ ...good, DOB_ENC_KEY: 'left over in an old .env' }));
  assert.throws(() => loadConfig({}), (err) => !err.message.includes('DOB_ENC_KEY'));
});

test('config errors never contain the values', () => {
  const short = 'short-secret-value';
  assert.throws(() => loadConfig({ SESSION_SECRET: short }), (err) => !err.message.includes(short));
});

test('node index.js exits with code 1 and a plain message when SESSION_SECRET is missing', () => {
  const env = { ...process.env };
  delete env.SESSION_SECRET;
  const r = spawnSync(process.execPath, ['index.js'], {
    cwd: path.join(__dirname, '..'), env, encoding: 'utf8', timeout: 10000,
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /refused to start/);
  assert.match(r.stderr, /SESSION_SECRET/);
  assert.ok(!/\n\s+at /.test(r.stderr), 'no stack trace');
  assert.ok(!r.stdout.includes('listening'), 'never started listening');
});
