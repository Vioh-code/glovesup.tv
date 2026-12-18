// F-C6, S-B6 forfeit button (Matt, Dec 18, 2026):
// - only the battle's two players, each for their own side;
// - while awaiting_panel, submissions_open or judging, but not once the due
//   date has passed with a video missing (the worker decides that battle);
// - one transaction, locks in the order battle row, slot row, users rows;
// - ELO moves once, through applyForfeit() and applyResult().
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, HOST } = require('../index');
const { pool } = require('../db');
const worker = require('../lib/worker');
const panel = require('../lib/panel');
const { applyForfeit } = require('../lib/forfeit');
const { hashPassword } = require('../lib/passwords');
const { encryptDob, parseKey } = require('../lib/dob-crypto');
const { Browser, listen } = require('./helpers/http');
const { clearBattles } = require('./helpers/db');

const PASSWORD = 'a long passphrase';
const D = 24 * 3600 * 1000;
const ids = {};
let server;
let base;
let hash;

before(async () => {
  ({ server, base } = await listen(app, HOST));
  hash = await hashPassword(PASSWORD);
});
beforeEach(async () => {
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  await pool.query('DELETE FROM session');
  await addUser('Alice');
  await addUser('Bob');
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  await pool.query('DELETE FROM session');
  await pool.end();
});

async function addUser(username, role = null) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, dob_encrypted, age_gate_passed, terms_accepted_at,
                        status, email_verified_at)
     VALUES ($1, $2, $3, $4, true, now(), 'active', now()) RETURNING id`,
    [username, `${username.toLowerCase()}@example.com`, hash, encryptDob('2000-01-01', parseKey(process.env.DOB_ENC_KEY))],
  );
  ids[username] = u.id;
  if (role) await grant(username, role);
  return u.id;
}
const grant = (name, role) => pool.query(
  'INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = $2', [ids[name], role],
);

// An accepted 1v1, Alice (challenger) vs Bob, with its slot. Due `ago` before 5 days from now.
async function accepted({ scoring = 'elo', status = 'submissions_open', ago = 0, dueAt = null } = {}) {
  const acceptedAt = dueAt ? new Date(dueAt.getTime() - 5 * D) : new Date(Date.now() - ago);
  const { rows: [b] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          elo_band_ok, status, accepted_at, submissions_due_at, judging_due_at)
     VALUES ('single', $3, 'official', $1, $2, $1, 5, $4, $5::battle_status, $6, $6::timestamptz + interval '120 hours',
             CASE WHEN $5::battle_status = 'judging' THEN now() + interval '5 days' END)
     RETURNING id`,
    [ids.Alice, ids.Bob, scoring, scoring === 'elo' ? true : null, status, acceptedAt],
  );
  await pool.query(
    'INSERT INTO battle_slots (battle_id, position, challenger_user_id, opponent_user_id) VALUES ($1, 1, $2, $3)',
    [b.id, ids.Alice, ids.Bob],
  );
  return b.id;
}
const battle = async (id) => (await pool.query('SELECT * FROM battles WHERE id = $1', [id])).rows[0];
const slotOf = async (id) => (await pool.query('SELECT * FROM battle_slots WHERE battle_id = $1', [id])).rows[0];
const ledger = async (id) => (await pool.query(
  `SELECT l.*, u.username FROM elo_ledger l JOIN users u ON u.id = l.subject_id WHERE l.battle_id = $1 ORDER BY u.username`, [id],
)).rows;

// --- applyForfeit guard (lib/forfeit.js) ---

test('applyForfeit: throws when `by` is neither player of the slot, and nothing is written', async () => {
  const stranger = await addUser('Sam');
  const id = await accepted();
  const before = await battle(id);
  for (const by of [stranger, null, undefined]) {
    await assert.rejects(panel.withBattle(id, async (client, b) => {
      const { rows: [slot] } = await client.query('SELECT * FROM battle_slots WHERE battle_id = $1 FOR UPDATE', [id]);
      await applyForfeit(client, b, slot, { by, reason: 'explicit', at: new Date() });
    }), /not a player/, String(by));
  }
  assert.deepEqual(await battle(id), before);
  assert.equal((await slotOf(id)).result, null);
  assert.equal((await ledger(id)).length, 0);
});
