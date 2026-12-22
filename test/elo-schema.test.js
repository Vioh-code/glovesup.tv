// Slice 2d (ELO): the rules the database enforces on elo_ledger
// (02-data-model, section 3; migration 1800576000000_elo_ledger; Matt, Nov 30, 2026):
// append-only, one result or forfeit row per battle and subject, battle_id
// null exactly on adjustments, delta = after - before, battles with ledger
// rows cannot be deleted, and the migration refuses to run over ELO battles
// already finalized or forfeited.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { requireTestDatabase } = require('./helpers/guard'); // refuses a non-test DB on load
const { pool } = require('../db');
const { clearBattles } = require('./helpers/db');

const root = path.join(__dirname, '..');
let alice;
let bob;
let battleId;

const migrate = (direction) => {
  requireTestDatabase();
  return execFileSync(process.execPath, ['--env-file=.env.test', 'scripts/migrate.js', direction], {
    cwd: root, encoding: 'utf8', stdio: 'pipe',
  });
};

async function makeUser(username) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, age_gate_passed, terms_accepted_at)
     VALUES ($1, $2, 'x', true, now()) RETURNING id`,
    [username, `${username}@example.com`],
  );
  return u.id;
}
// A finalized battle; `scoring` elo or fun.
async function finalized(scoring = 'fun') {
  const { rows: [b] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          elo_band_ok, status, accepted_at, submissions_due_at, result, finalized_at)
     VALUES ('single', $3, 'official', $1, $2, $1, 5, $4, 'finalized', now(), now() + interval '120 hours',
             'challenger', now())
     RETURNING id`,
    [alice, bob, scoring, scoring === 'elo' ? true : null],
  );
  return b.id;
}
const row = (over = {}) => ({
  subject_type: 'user', subject_id: alice, battle_id: battleId, rating_before: 1000, rating_after: 1016,
  delta: 16, k_factor: 32, reason: 'result', ...over,
});
function insert(r) {
  const cols = Object.keys(r);
  return pool.query(
    `INSERT INTO elo_ledger (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`,
    Object.values(r),
  );
}
const refused = (p, re, msg) => assert.rejects(p, re, msg);

before(() => migrate('up'));
beforeEach(async () => {
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  alice = await makeUser('alice');
  bob = await makeUser('bob');
  battleId = await finalized('elo');
});
after(async () => {
  migrate('up');
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  await pool.end();
});

// 9
test('elo_ledger exists with its columns; created_at defaults to the clock time', async () => {
  const { rows } = await pool.query(
    "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'elo_ledger'",
  );
  const cols = Object.fromEntries(rows.map((r) => [r.column_name, r]));
  for (const c of ['id', 'subject_type', 'subject_id', 'battle_id', 'rating_before', 'rating_after', 'delta',
    'k_factor', 'reason', 'created_at', 'created_by']) assert.ok(cols[c], c);
  for (const c of ['rating_before', 'rating_after', 'delta', 'k_factor']) assert.equal(cols[c].data_type, 'integer', c);
  for (const c of ['subject_type', 'subject_id', 'rating_before', 'rating_after', 'delta', 'k_factor', 'reason', 'created_at']) {
    assert.equal(cols[c].is_nullable, 'NO', c);
  }
  assert.equal(cols.battle_id.is_nullable, 'YES');
  assert.equal(cols.created_by.is_nullable, 'YES');
  const { rows: [d] } = await pool.query(
    "SELECT column_default FROM information_schema.columns WHERE table_name = 'elo_ledger' AND column_name = 'created_at'",
  );
  assert.match(d.column_default, /clock_timestamp/);
  const { rows: [r] } = await insert(row());
  assert.ok(r.created_at instanceof Date);
  assert.equal(r.created_by, null);
});

// 10
test('subject_type is user or team; reason is one of the four', async () => {
  await insert(row({ subject_type: 'team', subject_id: bob }));
  await refused(insert(row({ subject_type: 'judge' })), /elo_ledger_subject_type/);
  await insert(row({ reason: 'result', subject_id: alice }));
  await insert(row({ reason: 'forfeit', subject_id: bob }));
  await insert(row({ reason: 'appeal_reversal', subject_id: alice }));
  await insert(row({ reason: 'adjustment', battle_id: null }));
  for (const reason of ['void', 'bonus', '']) await refused(insert(row({ reason })), /elo_ledger_reason/, reason);
});

// 11
test('delta must equal rating_after minus rating_before', async () => {
  await refused(insert(row({ delta: 15 })), /elo_ledger_delta/);
  await refused(insert(row({ rating_after: 984, delta: 16 })), /elo_ledger_delta/);
  await insert(row({ rating_after: 984, delta: -16 }));
});

// 12
test('battle_id is null exactly on adjustment rows', async () => {
  await refused(insert(row({ battle_id: null })), /elo_ledger_battle/);
  await refused(insert(row({ reason: 'adjustment' })), /elo_ledger_battle/);
  await refused(insert(row({ reason: 'appeal_reversal', battle_id: null })), /elo_ledger_battle/);
  await insert(row({ reason: 'adjustment', battle_id: null }));
});

// 13
test('idempotency: a second result or forfeit row for the same battle and subject is refused', async () => {
  await insert(row());
  await refused(insert(row()), /elo_ledger_one_result/);
  await refused(insert(row({ reason: 'forfeit' })), /elo_ledger_one_result/);
  await insert(row({ subject_id: bob, rating_after: 984, delta: -16 })); // the other player is fine
  const other = await finalized('elo');
  await insert(row({ battle_id: other })); // and another battle
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM elo_ledger');
  assert.equal(rows[0].n, 3);
});

// 14
test('reversal and adjustment rows are not limited by the one-result rule', async () => {
  await insert(row());
  await insert(row({ reason: 'appeal_reversal', rating_before: 1016, rating_after: 984, delta: -32 }));
  await insert(row({ reason: 'appeal_reversal', rating_before: 984, rating_after: 1016, delta: 32 }));
  await insert(row({ reason: 'adjustment', battle_id: null }));
  await insert(row({ reason: 'adjustment', battle_id: null }));
});

// 15
test('append-only: UPDATE and DELETE are refused by the trigger', async () => {
  const { rows: [r] } = await insert(row());
  await refused(pool.query('UPDATE elo_ledger SET k_factor = 16 WHERE id = $1', [r.id]), /append-only/);
  await refused(pool.query('DELETE FROM elo_ledger WHERE id = $1', [r.id]), /append-only/);
  await refused(pool.query('DELETE FROM elo_ledger'), /append-only/);
  const { rows } = await pool.query('SELECT k_factor FROM elo_ledger WHERE id = $1', [r.id]);
  assert.equal(rows[0].k_factor, 32);
});

// 16
test('a battle with ledger rows cannot be deleted; a user named in created_by cannot either', async () => {
  await insert(row({ created_by: bob }));
  await refused(pool.query('DELETE FROM battles WHERE id = $1', [battleId]), /foreign key/);
  await refused(pool.query('DELETE FROM users WHERE id = $1', [bob]), /foreign key/);
  await refused(insert(row({ battle_id: '00000000-0000-0000-0000-000000000000' })), /foreign key/);
});

// 17
test('migration guard: up refuses over a finalized or forfeited ELO battle and changes nothing; down and up round-trip', async () => {
  migrate('down'); // dob and last login sits on top
  migrate('down'); // elo pair guard
  migrate('down');
  const exists = async () => (await pool.query("SELECT to_regclass('public.elo_ledger') AS t")).rows[0].t !== null;
  assert.ok(!(await exists()));
  // battleId (finalized, ELO) is still there: up must refuse.
  assert.throws(() => migrate('up'), /ELO battles finalized before slice 2d exist \(1\)/);
  assert.ok(!(await exists()));
  const { rows: mig } = await pool.query("SELECT 1 FROM pgmigrations WHERE name = '1800576000000_elo_ledger'");
  assert.equal(mig.length, 0);
  // A forfeited ELO battle is refused too.
  await pool.query("UPDATE battles SET status = 'forfeited', forfeited_by = $2, forfeit_reason = 'missed_deadline' WHERE id = $1", [battleId, bob]);
  assert.throws(() => migrate('up'), /\(1\)/);
  // Just for fun battles and ELO battles still in play are fine.
  await clearBattles(pool);
  await finalized('fun');
  await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days, elo_band_ok)
     VALUES ('single', 'elo', 'official', $1, $2, $1, 5, true)`, [alice, bob],
  );
  migrate('up');
  assert.ok(await exists());
  const { rows: trg } = await pool.query("SELECT 1 FROM pg_trigger WHERE tgname = 'elo_ledger_append_only'");
  assert.equal(trg.length, 1);
});
