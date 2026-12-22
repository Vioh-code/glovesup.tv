// Slice elo-pair-guard: migration 1801440000000_elo_pair_guard (Matt, Dec 21, 2026).
// - battles.elo_unrated_reason: null, or why an ELO battle's result moved no
//   rating (pair_forfeit_limit or pair_battle_limit);
// - CHECK battles_elo_unrated: only on ELO battles that have ended:
//   finalized, forfeited, or voided. Voided is allowed so a later void (a
//   reversal, F-H6) never fails on it: the reason stays as the record of how the
//   result was settled when it landed;
// - index battles_elo_pair for the pair lookups;
// - down refuses while any battle has a reason (it would lose that record).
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
// A battle in `status`; ended ones carry a result.
async function battleIn(status, scoring = 'elo') {
  const ended = ['finalized', 'forfeited', 'voided'].includes(status);
  const accepted = status !== 'proposed';
  const { rows: [b] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          elo_band_ok, status, accepted_at, submissions_due_at, judging_due_at, result, finalized_at,
                          forfeited_by, forfeit_reason)
     VALUES ('single', $3, 'official', $1, $2, $1, 5, $4, $5::battle_status,
             CASE WHEN $6 THEN now() END, CASE WHEN $6 THEN now() + interval '120 hours' END,
             CASE WHEN $5::battle_status = 'judging' THEN now() + interval '5 days' END,
             CASE WHEN $5::battle_status = 'voided' THEN 'void' WHEN $7 THEN 'challenger' END::battle_result,
             CASE WHEN $7 THEN now() END,
             CASE WHEN $5::battle_status = 'forfeited' THEN $2::uuid END,
             CASE WHEN $5::battle_status = 'forfeited' THEN 'explicit' END::forfeit_reason)
     RETURNING id`,
    [alice, bob, scoring, scoring === 'elo' ? true : null, status, accepted, ended],
  );
  return b.id;
}
const setReason = (id, reason) => pool.query('UPDATE battles SET elo_unrated_reason = $2 WHERE id = $1', [id, reason]);

before(() => migrate('up'));
beforeEach(async () => {
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  alice = await makeUser('alice');
  bob = await makeUser('bob');
});
after(async () => {
  await clearBattles(pool);
  migrate('up');
  await pool.query('DELETE FROM users');
  await pool.end();
});

test('battles.elo_unrated_reason is a nullable text column with no default; new battles have null', async () => {
  const { rows: [c] } = await pool.query(
    `SELECT data_type, is_nullable, column_default FROM information_schema.columns
     WHERE table_name = 'battles' AND column_name = 'elo_unrated_reason'`,
  );
  assert.deepEqual(c, { data_type: 'text', is_nullable: 'YES', column_default: null });
  const id = await battleIn('proposed');
  const { rows: [b] } = await pool.query('SELECT elo_unrated_reason FROM battles WHERE id = $1', [id]);
  assert.equal(b.elo_unrated_reason, null);
});

test('the CHECK allows both reasons on finalized and forfeited ELO battles', async () => {
  for (const status of ['finalized', 'forfeited']) {
    for (const reason of ['pair_forfeit_limit', 'pair_battle_limit']) {
      const id = await battleIn(status);
      await setReason(id, reason);
    }
  }
});

test('the CHECK refuses an unknown reason, a Just for fun battle, and any battle that has not ended', async () => {
  const fin = await battleIn('finalized');
  for (const reason of ['', 'other', 'PAIR_FORFEIT_LIMIT']) {
    await assert.rejects(setReason(fin, reason), /battles_elo_unrated/, reason);
  }
  await assert.rejects(setReason(await battleIn('finalized', 'fun'), 'pair_battle_limit'), /battles_elo_unrated/);
  for (const status of ['proposed', 'awaiting_panel', 'submissions_open', 'judging']) {
    await assert.rejects(setReason(await battleIn(status), 'pair_battle_limit'), /battles_elo_unrated/, status);
  }
});

test('change 1: an unrated battle can later be voided (a reversal); the reason stays on it', async () => {
  const id = await battleIn('forfeited');
  await setReason(id, 'pair_forfeit_limit');
  await pool.query(
    `UPDATE battles SET status = 'voided', result = 'void', forfeited_by = NULL, forfeit_reason = NULL WHERE id = $1`, [id],
  );
  const { rows: [b] } = await pool.query('SELECT status, elo_unrated_reason FROM battles WHERE id = $1', [id]);
  assert.deepEqual(b, { status: 'voided', elo_unrated_reason: 'pair_forfeit_limit' });
  // A result reversed the other way stays finalized or forfeited: also fine.
  const fin = await battleIn('finalized');
  await setReason(fin, 'pair_battle_limit');
  await pool.query("UPDATE battles SET result = 'opponent' WHERE id = $1", [fin]);
});

test('the pair index exists: least and greatest of the two players, then finalized_at, ELO 1v1 only', async () => {
  const { rows: [i] } = await pool.query("SELECT indexdef FROM pg_indexes WHERE indexname = 'battles_elo_pair'");
  assert.ok(i, 'battles_elo_pair');
  assert.match(i.indexdef, /LEAST\(challenger_user_id, opponent_user_id\), GREATEST\(challenger_user_id, opponent_user_id\), finalized_at\)/);
  assert.match(i.indexdef, /scoring = 'elo'/);
  assert.match(i.indexdef, /kind = 'single'/);
});

test('down refuses while any battle has a reason and changes nothing; without one it reverts cleanly; up reapplies', async () => {
  const id = await battleIn('finalized');
  await setReason(id, 'pair_battle_limit');
  migrate('down'); // dob and last login sits on top
  assert.throws(() => migrate('down'), /unrated battles exist \(1\)/);
  const { rows: still } = await pool.query("SELECT 1 FROM pgmigrations WHERE name = '1801440000000_elo_pair_guard'");
  assert.equal(still.length, 1);
  await setReason(id, null);
  migrate('down');
  const { rows: col } = await pool.query(
    "SELECT 1 FROM information_schema.columns WHERE table_name = 'battles' AND column_name = 'elo_unrated_reason'",
  );
  assert.equal(col.length, 0);
  const { rows: chk } = await pool.query("SELECT 1 FROM pg_constraint WHERE conname = 'battles_elo_unrated'");
  assert.equal(chk.length, 0);
  const { rows: idx } = await pool.query("SELECT 1 FROM pg_indexes WHERE indexname = 'battles_elo_pair'");
  assert.equal(idx.length, 0);
  migrate('up');
  const { rows: back } = await pool.query("SELECT 1 FROM pg_constraint WHERE conname = 'battles_elo_unrated'");
  assert.equal(back.length, 1);
});

test('up is safe over existing battles: every row starts with null and passes the CHECK', async () => {
  await clearBattles(pool);
  migrate('down'); // dob and last login sits on top
  migrate('down');
  for (const s of ['proposed', 'judging', 'finalized', 'forfeited', 'voided']) {
    await pool.query(
      `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                            elo_band_ok, status, accepted_at, submissions_due_at, judging_due_at, result, finalized_at,
                            forfeited_by, forfeit_reason)
       VALUES ('single', 'elo', 'official', $1, $2, $1, 5, true, $3::battle_status,
               CASE WHEN $3 <> 'proposed' THEN now() END, CASE WHEN $3 <> 'proposed' THEN now() + interval '120 hours' END,
               CASE WHEN $3 = 'judging' THEN now() + interval '5 days' END,
               CASE WHEN $3 = 'voided' THEN 'void' WHEN $3 IN ('finalized', 'forfeited') THEN 'challenger' END::battle_result,
               CASE WHEN $3 IN ('finalized', 'forfeited', 'voided') THEN now() END,
               CASE WHEN $3 = 'forfeited' THEN $2::uuid END,
               CASE WHEN $3 = 'forfeited' THEN 'explicit' END::forfeit_reason)`,
      [alice, bob, s],
    );
  }
  migrate('up');
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM battles WHERE elo_unrated_reason IS NULL');
  assert.equal(rows[0].n, 5);
});
