const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { requireTestDatabase } = require('./helpers/guard'); // refuses a non-test DB on load
const { pool } = require('../db');
const { clearBattles } = require('./helpers/db');

const root = path.join(__dirname, '..');

after(() => pool.end());

// Same command the npm migrate scripts run, pointed at the test env file.
function migrate(direction) {
  requireTestDatabase();
  return execFileSync(
    process.execPath,
    ['--env-file=.env.test', 'scripts/migrate.js', direction],
    { cwd: root, encoding: 'utf8', stdio: 'pipe' },
  );
}

async function tableExists(name) {
  const { rows } = await pool.query('SELECT to_regclass($1) AS t', [`public.${name}`]);
  return rows[0].t !== null;
}

test('migrate script runs down and up cleanly on glovesup_test', () => {
  migrate('up'); // make sure we start fully migrated
  assert.match(migrate('down'), /glovesup_test/);
  assert.match(migrate('up'), /glovesup_test/);
  assert.match(migrate('up'), /No migrations to run/); // up is idempotent
});

async function typeExists(name) {
  const { rows } = await pool.query('SELECT 1 FROM pg_type WHERE typname = $1', [name]);
  return rows.length > 0;
}

async function columnExists(table, column) {
  const { rows } = await pool.query(
    'SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2', [table, column],
  );
  return rows.length > 0;
}

test('dob and last login, elo pair guard, elo ledger, worker, judgments, judge panel, submissions, battles, session and users migrations each revert cleanly, then reapply', async () => {
  migrate('up');
  await clearBattles(pool);
  assert.ok(await columnExists('users', 'last_login_at'));
  assert.ok(!(await columnExists('users', 'dob_encrypted')));
  migrate('down'); // dob and last login: users.last_login_at goes, users.dob_encrypted comes back
  assert.ok(!(await columnExists('users', 'last_login_at')));
  assert.ok(await columnExists('users', 'dob_encrypted'));

  assert.ok(await columnExists('battles', 'elo_unrated_reason'));
  migrate('down'); // elo pair guard: battles.elo_unrated_reason, its check, the pair index
  assert.ok(!(await columnExists('battles', 'elo_unrated_reason')));
  assert.ok(await tableExists('elo_ledger'));
  assert.ok(await tableExists('judgments'));
  assert.ok(await columnExists('judge_assignments', 'recused_at'));

  migrate('down'); // elo ledger: the table, its trigger and trigger function
  assert.ok(!(await tableExists('elo_ledger')));
  const { rows: fn } = await pool.query("SELECT 1 FROM pg_proc WHERE proname = 'elo_ledger_append_only'");
  assert.equal(fn.length, 0);
  assert.ok(await columnExists('judge_assignments', 'replaced_at'));

  migrate('down'); // worker: replaced_at, the forfeit and void checks, the sweep indexes
  assert.ok(!(await columnExists('judge_assignments', 'replaced_at')));
  assert.ok(await tableExists('judgments'));
  migrate('down'); // judgments, judgment_pick, recused_at, the finalized check, the judge.judgment.submit seed
  assert.ok(!(await tableExists('judgments')));
  assert.ok(!(await typeExists('judgment_pick')));
  assert.ok(!(await columnExists('judge_assignments', 'recused_at')));
  const { rows: perm } = await pool.query("SELECT 1 FROM permissions WHERE key = 'judge.judgment.submit'");
  assert.equal(perm.length, 0);
  const { rows: chk } = await pool.query("SELECT 1 FROM pg_constraint WHERE conname = 'battles_finalized_result'");
  assert.equal(chk.length, 0);
  for (const t of ['roles', 'permissions', 'role_permissions', 'user_roles', 'judge_assignments']) {
    assert.ok(await tableExists(t), t);
  }
  assert.ok(await tableExists('users'));
  assert.ok(await tableExists('session'));
  assert.ok(await tableExists('battles'));
  assert.ok(await tableExists('battle_slots'));
  assert.ok(await tableExists('submissions'));

  migrate('down'); // roles tables, judge_assignments and their enums
  for (const t of ['roles', 'permissions', 'role_permissions', 'user_roles', 'judge_assignments']) {
    assert.ok(!(await tableExists(t)), t);
  }
  for (const t of ['role_scope', 'permission_effect', 'judge_assignment_status']) {
    assert.ok(!(await typeExists(t)), t);
  }
  assert.ok(await tableExists('submissions'));

  migrate('down'); // battle_slots, submissions and submission_status
  assert.ok(!(await tableExists('submissions')));
  assert.ok(!(await tableExists('battle_slots')));
  assert.ok(!(await typeExists('submission_status')));
  assert.ok(await tableExists('battles'));

  migrate('down'); // battles and its enums
  assert.ok(!(await tableExists('battles')));
  for (const t of ['battle_kind', 'battle_scoring', 'battle_judging', 'battle_status', 'battle_result', 'forfeit_reason']) {
    assert.ok(!(await typeExists(t)), t);
  }
  assert.ok(await tableExists('session'));

  migrate('down'); // session
  assert.ok(!(await tableExists('session')));
  assert.ok(await tableExists('users'));

  migrate('down'); // users and its enum
  assert.ok(!(await tableExists('users')));
  assert.ok(!(await typeExists('user_status')));

  migrate('up');
  assert.ok(await tableExists('users'));
  assert.ok(await tableExists('session'));
  assert.ok(await tableExists('battles'));
  assert.ok(await tableExists('battle_slots'));
  assert.ok(await tableExists('submissions'));
  assert.ok(await tableExists('judge_assignments'));
  assert.ok(await tableExists('judgments'));
  assert.ok(await tableExists('elo_ledger'));
  assert.ok(await columnExists('battles', 'elo_unrated_reason'));
});

// Battles accepted before slice 2b have no slot. The migration adds one to
// each accepted 1v1 battle, and none to call outs that were never accepted.
test('the submissions migration backfills one slot per accepted 1v1 battle', async () => {
  migrate('up');
  await clearBattles(pool);
  await pool.query("DELETE FROM users WHERE username IN ('mig_a', 'mig_b')");
  const { rows: [a] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, age_gate_passed, terms_accepted_at)
     VALUES ('mig_a', 'mig_a@example.com', 'x', true, now()) RETURNING id`);
  const { rows: [b] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, age_gate_passed, terms_accepted_at)
     VALUES ('mig_b', 'mig_b@example.com', 'x', true, now()) RETURNING id`);
  migrate('down'); // dob and last login
  migrate('down'); // elo pair guard
  migrate('down'); // elo ledger
  migrate('down'); // worker
  migrate('down'); // judgments
  migrate('down'); // judge panel
  migrate('down'); // drop slots and submissions, as on the Linode before 2b
  const insert = (status, accepted) => pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          status, accepted_at, submissions_due_at)
     VALUES ('single', 'fun', 'official', $1, $2, $1, 5, $3, $4::timestamptz, $4::timestamptz + interval '120 hours') RETURNING id`,
    [a.id, b.id, status, accepted ? new Date() : null]);
  const { rows: [acc] } = await insert('accepted', true);
  const { rows: [prop] } = await insert('proposed', false);
  migrate('up');
  const { rows } = await pool.query('SELECT * FROM battle_slots ORDER BY battle_id');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].battle_id, acc.id);
  assert.equal(rows[0].position, 1);
  assert.equal(rows[0].challenger_user_id, a.id);
  assert.equal(rows[0].opponent_user_id, b.id);
  assert.ok(prop.id);
  await pool.query('DELETE FROM battle_slots');
  await pool.query('DELETE FROM battles');
  await pool.query("DELETE FROM users WHERE username IN ('mig_a', 'mig_b')");
});

// Slice 2c-1: `accepted` is no longer a stored status. Battles accepted before
// it move to awaiting_panel (no judges drawn; top-up waits for the worker
// slice). Down moves them back. Other statuses are untouched.
test('the judge panel migration moves accepted battles to awaiting_panel, and down moves them back', async () => {
  migrate('up');
  await clearBattles(pool);
  await pool.query("DELETE FROM users WHERE username IN ('mig_a', 'mig_b')");
  const { rows: [a] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, age_gate_passed, terms_accepted_at)
     VALUES ('mig_a', 'mig_a@example.com', 'x', true, now()) RETURNING id`);
  const { rows: [b] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, age_gate_passed, terms_accepted_at)
     VALUES ('mig_b', 'mig_b@example.com', 'x', true, now()) RETURNING id`);
  migrate('down'); // dob and last login
  migrate('down'); // elo pair guard
  migrate('down'); // elo ledger
  migrate('down'); // worker
  migrate('down'); // judgments
  migrate('down'); // judge panel: `accepted` may be stored again
  const insert = (status, accepted) => pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          status, accepted_at, submissions_due_at)
     VALUES ('single', 'fun', 'official', $1, $2, $1, 5, $3, $4::timestamptz, $4::timestamptz + interval '120 hours') RETURNING id`,
    [a.id, b.id, status, accepted ? new Date() : null]);
  const { rows: [acc] } = await insert('accepted', true);
  const { rows: [prop] } = await insert('proposed', false);
  migrate('up');
  const status = async (id) => (await pool.query('SELECT status FROM battles WHERE id = $1', [id])).rows[0].status;
  assert.equal(await status(acc.id), 'awaiting_panel');
  assert.equal(await status(prop.id), 'proposed');
  migrate('down'); // dob and last login
  migrate('down'); // elo pair guard
  migrate('down'); // elo ledger
  migrate('down'); // worker
  migrate('down'); // judgments
  migrate('down'); // judge panel
  assert.equal(await status(acc.id), 'accepted');
  assert.equal(await status(prop.id), 'proposed');
  migrate('up');
  await pool.query('DELETE FROM battles');
  await pool.query("DELETE FROM users WHERE username IN ('mig_a', 'mig_b')");
});

// slice/dob-last-login: up erases every stored date and keeps the accounts.
// Down cannot restore dates: live accounts get a one-byte placeholder so the
// old CHECK holds and the old code works; deleted accounts stay null.
test('the dob migration erases stored dates and keeps accounts; down and up again work with accounts present', async () => {
  const wipe = () => pool.query("DELETE FROM users WHERE username IN ('mig_live', 'mig_deleted', 'mig_x')");
  migrate('up');
  await clearBattles(pool);
  await wipe();
  migrate('down');
  await pool.query(
    `INSERT INTO users (username, email, password_hash, dob_encrypted, age_gate_passed, terms_accepted_at, elo_rating)
     VALUES ('mig_live', 'mig_live@example.com', 'x', '\\x01020304', true, now(), 1016)`);
  await pool.query("INSERT INTO users (username, age_gate_passed, status) VALUES ('mig_deleted', true, 'deleted')");
  const read = async () => (await pool.query("SELECT * FROM users WHERE username LIKE 'mig\\_%' ORDER BY username DESC")).rows;

  migrate('up');
  assert.ok(!(await columnExists('users', 'dob_encrypted')), 'the dates are gone');
  let [live, deleted] = await read();
  assert.equal(live.email, 'mig_live@example.com');
  assert.equal(live.elo_rating, 1016);
  assert.equal(live.last_login_at, null);
  assert.equal(deleted.status, 'deleted');
  await assert.rejects(
    pool.query("INSERT INTO users (username, age_gate_passed) VALUES ('mig_x', true)"),
    { code: '23514', constraint: 'users_live_account_fields' }, 'the other live account fields are still required',
  );

  migrate('down');
  [live, deleted] = await read();
  assert.deepEqual(live.dob_encrypted, Buffer.from([0]), 'a placeholder, not the date');
  assert.equal(deleted.dob_encrypted, null);
  await assert.rejects(
    pool.query(`INSERT INTO users (username, email, password_hash, age_gate_passed, terms_accepted_at)
                VALUES ('mig_x', 'mig_x@example.com', 'x', true, now())`),
    { code: '23514', constraint: 'users_live_account_fields' }, 'the original CHECK is back',
  );
  await pool.query("UPDATE users SET elo_rating = 1000 WHERE username = 'mig_live'"); // old rows stay writable

  migrate('up');
  assert.equal((await read()).length, 2);
  await wipe();
});
