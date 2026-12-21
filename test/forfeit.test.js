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
  for (const name of Object.keys(ids)) delete ids[name];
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

// --- The button (S-B2, S-B6) ---

const judging = require('../lib/judging');
const subs = require('../lib/submissions');

const silent = worker.makeLog({ out: () => {}, err: () => {} });
// Loaded on use, so a missing module fails these tests one by one.
const forfeit = (id, name) => require('../lib/explicit-forfeit').forfeit(id, ids[name]);
const url = (id) => `/callouts/${id}/forfeit`;
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const rating = async (name) => (await pool.query('SELECT elo_rating FROM users WHERE id = $1', [ids[name]])).rows[0].elo_rating;

async function as(username) {
  const b = new Browser(base);
  const token = await b.csrfFrom('/login');
  const r = await b.post('/login', { identifier: username, password: PASSWORD, _csrf: token });
  assert.equal(r.status, 303, `login ${username}`);
  b.token = await b.csrfFrom('/dashboard');
  return b;
}
const post = (browser, id) => browser.post(url(id), { _csrf: browser.token });
async function video(id, name, locked = null) {
  const vid = `${name.toLowerCase()}video`.padEnd(11, 'x').slice(0, 11);
  await pool.query(
    `INSERT INTO submissions (slot_id, user_id, youtube_url, video_id, title_snapshot, status, locked_at)
     SELECT s.id, $2, 'https://www.youtube.com/watch?v=' || $3, $3, $4, 'submitted', $5 FROM battle_slots s WHERE s.battle_id = $1`,
    [id, ids[name], vid, `${name}'s saved title`, locked],
  );
}
async function assign(id, name, status) {
  if (!ids[name]) await addUser(name, 'judge');
  const { rows: [a] } = await pool.query(
    `INSERT INTO judge_assignments (battle_id, judge_user_id, status, drawn_at, respond_by, responded_at, score_due_at)
     VALUES ($1, $2, $3::judge_assignment_status, now(), now() + interval '48 hours',
             CASE WHEN $3::judge_assignment_status = 'drawn' THEN NULL ELSE now() END,
             CASE WHEN $3::judge_assignment_status = 'drawn' THEN NULL ELSE now() + interval '5 days' END) RETURNING *`,
    [id, ids[name], status],
  );
  if (status === 'scored') {
    await pool.query(
      `INSERT INTO judgments (assignment_id, slot_id, pick, reason_text)
       SELECT $1, s.id, 'opponent', 'secret reason' FROM battle_slots s WHERE s.battle_id = $2`, [a.id, id],
    );
  }
  return a;
}
// In judging, both videos locked, `picks` of the 3 judges have submitted. Returns { id, judges }.
async function judgingBattle(picks, opts = {}) {
  const id = await accepted({ ...opts, status: 'judging' });
  const now = new Date();
  await video(id, 'Alice', now);
  await video(id, 'Bob', now);
  const judges = [];
  for (const [i, j] of ['Jay', 'Kay', 'Lee'].entries()) {
    judges.push(await assign(id, j, i < picks ? 'scored' : 'accepted'));
  }
  return { id, judges };
}
// A call out that never became a battle, or one already over.
async function inStatus(status) {
  if (['proposed', 'declined', 'cancelled', 'expired'].includes(status)) {
    const { rows: [b] } = await pool.query(
      `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days, elo_band_ok, status)
       VALUES ('single', 'elo', 'official', $1, $2, $1, 5, true, $3) RETURNING id`, [ids.Alice, ids.Bob, status],
    );
    return b.id;
  }
  const id = await accepted();
  await pool.query(
    `UPDATE battles SET status = $2::battle_status, finalized_at = now(),
            result = CASE WHEN $2::battle_status = 'voided' THEN 'void' ELSE 'challenger' END::battle_result,
            forfeited_by = CASE WHEN $2::battle_status = 'forfeited' THEN opponent_user_id END,
            forfeit_reason = CASE WHEN $2::battle_status = 'forfeited' THEN 'missed_deadline' END::forfeit_reason
     WHERE id = $1`, [id, status],
  );
  return id;
}
// Holds the battle row so both requests queue on it, `firstFn` ahead of `secondFn`.
async function queued(id, firstFn, secondFn) {
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM battles WHERE id = $1 FOR UPDATE', [id]);
    const pending = Promise.all([firstFn(), sleep(150).then(secondFn)]);
    await sleep(400);
    await holder.query('COMMIT');
    return await pending;
  } finally {
    await holder.query('ROLLBACK').catch(() => {}); // never hand back an open transaction
    holder.release();
  }
}
async function assertOneResult(id) {
  const rows = await ledger(id);
  assert.deepEqual(rows.map((r) => r.username), ['Alice', 'Bob']);
  assert.equal(rows[0].delta + rows[1].delta, 0);
  assert.equal(await rating('Alice'), rows[0].rating_after);
  assert.equal(await rating('Bob'), rows[1].rating_after);
  return rows;
}

// --- Who ---

test('who: a panel judge, another member and staff get 404 on both routes; nothing changes', async () => {
  const id = await accepted();
  await assign(id, 'Jay', 'accepted');
  await addUser('Sam');
  await addUser('Mo', 'moderator');
  await addUser('Ada', 'admin');
  const before_ = await battle(id);
  for (const name of ['Jay', 'Sam', 'Mo', 'Ada']) {
    const b = await as(name);
    const g = await b.get(url(id));
    assert.equal(g.status, 404, name);
    assert.doesNotMatch(g.html, /Yes, forfeit/, name);
    assert.equal((await post(b, id)).status, 404, name);
    assert.equal(await forfeit(id, name), 'notFound', name);
  }
  assert.deepEqual(await battle(id), before_);
  assert.equal((await ledger(id)).length, 0);
});

test('who: logged out goes to login, and so does a member suspended mid-session', async () => {
  const id = await accepted();
  const out = new Browser(base);
  out.token = await out.csrfFrom('/login');
  const bob = await as('Bob');
  await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [ids.Bob]);
  for (const b of [out, bob]) {
    const p = await post(b, id);
    assert.equal(p.status, 302);
    assert.equal(p.location, '/login');
    assert.equal((await b.get(url(id))).location, '/login');
  }
  assert.equal((await battle(id)).status, 'submissions_open');
});

test('who: an unverified player, and one who became a judge after the accept, can forfeit', async () => {
  const a = await accepted();
  await pool.query('UPDATE users SET email_verified_at = NULL WHERE id = $1', [ids.Bob]);
  assert.equal((await post(await as('Bob'), a)).status, 303);
  assert.equal((await battle(a)).forfeited_by, ids.Bob);
  const b = await accepted();
  await grant('Alice', 'judge');
  assert.equal((await post(await as('Alice'), b)).status, 303);
  assert.equal((await battle(b)).forfeited_by, ids.Alice);
});

test('who: an unknown or malformed battle id is 404', async () => {
  const bob = await as('Bob');
  for (const id of ['nope', '00000000-0000-4000-8000-000000000000']) {
    assert.equal((await bob.get(url(id))).status, 404);
    assert.equal((await post(bob, id)).status, 404);
  }
});

// --- When ---

test('when: allowed in awaiting_panel and submissions_open, for either player', async () => {
  for (const status of ['awaiting_panel', 'submissions_open']) {
    for (const name of ['Alice', 'Bob']) {
      const id = await accepted({ status });
      assert.equal(await forfeit(id, name), 'done', `${status} ${name}`);
      assert.equal((await battle(id)).forfeited_by, ids[name]);
    }
  }
});

test('when: allowed in judging with 0, 1 and 2 picks in; the picks stay stored and private', async () => {
  for (const picks of [0, 1, 2]) {
    const { id, judges } = await judgingBattle(picks);
    assert.equal(await forfeit(id, 'Bob'), 'done', `${picks} picks`);
    const b = await battle(id);
    assert.equal(b.status, 'forfeited');
    assert.equal(b.result, 'challenger'); // the stored picks say opponent; they do not count
    const { rows } = await pool.query('SELECT reasons_public_at FROM judgments WHERE assignment_id = ANY($1)', [judges.map((j) => j.id)]);
    assert.equal(rows.length, picks);
    assert.ok(rows.every((r) => r.reasons_public_at === null));
  }
});

test('when: every other status is a 409 page with no confirm form, and POST changes nothing', async () => {
  const bob = await as('Bob');
  for (const status of ['proposed', 'declined', 'cancelled', 'expired', 'finalized', 'forfeited', 'voided']) {
    const id = await inStatus(status);
    const was = await battle(id);
    const g = await bob.get(url(id));
    assert.equal(g.status, 409, `GET ${status}`);
    assert.doesNotMatch(g.html, /Yes, forfeit/, status);
    assert.ok(!g.html.includes(`action="${url(id)}"`), status);
    const p = await post(bob, id);
    assert.equal(p.status, 409, `POST ${status}`);
    assert.match(p.html, /You did not forfeit this battle\./, status);
    assert.deepEqual(await battle(id), was, status);
    assert.equal((await ledger(id)).length, 0, status);
    assert.ok(!(await bob.get(`/callouts/${id}`)).html.includes(url(id)), `no link ${status}`);
  }
});

test('when: past due with a video missing is refused and left to the worker; past due with both in is allowed', async () => {
  const bob = await as('Bob');
  const none = await accepted({ ago: 6 * D });
  const one = await accepted({ ago: 6 * D });
  await video(one, 'Bob');
  for (const id of [none, one]) {
    assert.equal((await bob.get(url(id))).status, 409);
    const p = await post(bob, id);
    assert.equal(p.status, 409);
    assert.match(p.html, /The due date has passed/);
    assert.ok(!(await bob.get(`/callouts/${id}`)).html.includes(url(id)));
  }
  await worker.closeSubmissions({ now: new Date(), log: silent });
  assert.equal((await battle(none)).status, 'voided');
  assert.equal((await battle(one)).forfeited_by, ids.Alice);

  const both = await accepted({ ago: 6 * D, status: 'awaiting_panel' });
  await video(both, 'Alice', new Date());
  await video(both, 'Bob', new Date());
  assert.ok((await bob.get(`/callouts/${both}`)).html.includes(url(both)));
  assert.equal((await bob.get(url(both))).status, 200);
  assert.equal((await post(bob, both)).status, 303);
});

// --- What is stored, and ELO exactly once ---

test('result: the forfeiter loses, reason explicit, final at the click; a lone video locks; ELO moves once', async () => {
  for (const [name, result, delta] of [['Alice', 'opponent', -16], ['Bob', 'challenger', 16]]) {
    // A clean start per round: a second rated forfeit between Alice and Bob
    // within 30 days would be unrated (pair guard, R1).
    await clearBattles(pool);
    await pool.query('UPDATE users SET elo_rating = 1000');
    const id = await accepted();
    await video(id, 'Alice');
    const t0 = Date.now();
    const r = await post(await as(name), id);
    assert.equal(r.status, 303);
    assert.equal(r.location, `/callouts/${id}`);
    const b = await battle(id);
    assert.deepEqual([b.status, b.forfeited_by, b.forfeit_reason, b.result], ['forfeited', ids[name], 'explicit', result]);
    assert.ok(b.finalized_at >= t0 && b.finalized_at <= Date.now());
    assert.equal((await slotOf(id)).result, result);
    const { rows: [v] } = await pool.query(
      'SELECT v.locked_at FROM submissions v JOIN battle_slots s ON s.id = v.slot_id WHERE s.battle_id = $1', [id],
    );
    assert.deepEqual(v.locked_at, b.finalized_at);
    const rows = await assertOneResult(id);
    assert.ok(rows.every((x) => x.reason === 'forfeit'));
    assert.equal(rows[0].delta, delta);
  }
});

test('result: a Just for fun forfeit moves no rating', async () => {
  const id = await accepted({ scoring: 'fun' });
  assert.equal(await forfeit(id, 'Alice'), 'done');
  assert.equal((await battle(id)).status, 'forfeited');
  assert.equal((await ledger(id)).length, 0);
  assert.equal(await rating('Alice'), 1000);
});

test('replay: a repeat by the same player goes to the battle page and writes nothing', async () => {
  const id = await accepted();
  const bob = await as('Bob');
  const both = await Promise.all([post(bob, id), post(bob, id)]);
  assert.deepEqual(both.map((r) => r.status), [303, 303]);
  const was = await battle(id);
  assert.equal((await post(bob, id)).status, 303);
  assert.equal((await bob.get(url(id))).status, 409);
  assert.deepEqual(await battle(id), was);
  await assertOneResult(id);
});

test('replay: after the worker forfeited the same player, the click is refused', async () => {
  const id = await accepted({ ago: 6 * D });
  await video(id, 'Alice');
  await worker.closeSubmissions({ now: new Date(), log: silent });
  const p = await post(await as('Bob'), id);
  assert.equal(p.status, 409);
  assert.match(p.html, /already finished/);
  assert.equal((await battle(id)).forfeit_reason, 'missed_deadline');
  await assertOneResult(id);
});

test('rollback: when the rating move fails, the battle, slot and videos are as they were', async () => {
  const id = await accepted();
  await video(id, 'Alice');
  await pool.query(
    `INSERT INTO elo_ledger (subject_type, subject_id, battle_id, rating_before, rating_after, delta, k_factor, reason)
     VALUES ('user', $1, $2, 1000, 1016, 16, 32, 'result')`, [ids.Alice, id],
  );
  const was = await battle(id);
  await assert.rejects(forfeit(id, 'Bob'), /already applied/);
  assert.deepEqual(await battle(id), was);
  assert.equal((await slotOf(id)).result, null);
  const { rows: [v] } = await pool.query('SELECT locked_at FROM submissions');
  assert.equal(v.locked_at, null);
  assert.equal((await ledger(id)).length, 1);
});

// --- Locks and races ---

test('lock order: battle row, then slot row, then users rows', async () => {
  const id = await accepted();
  const free = async (sql, params) => {
    try {
      await pool.query(`${sql} FOR UPDATE NOWAIT`, params);
      return true;
    } catch (e) {
      if (e.code === '55P03') return false; // lock_not_available
      throw e;
    }
  };
  const battleFree = () => free('SELECT id FROM battles WHERE id = $1', [id]);
  const slotFree = () => free('SELECT id FROM battle_slots WHERE battle_id = $1', [id]);
  const usersFree = () => free('SELECT id FROM users WHERE id = ANY($1::uuid[])', [[ids.Alice, ids.Bob]]);
  const holder = await pool.connect();
  let pending;
  try {
    // Someone holds the slot: the forfeit has the battle and waits, without the users.
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM battle_slots WHERE battle_id = $1 FOR UPDATE', [id]);
    pending = forfeit(id, 'Bob');
    pending.catch(() => {});
    await sleep(300);
    assert.equal(await battleFree(), false);
    assert.equal(await usersFree(), true);
    await holder.query('ROLLBACK');
    assert.equal(await pending, 'done');

    // Someone holds the users: the forfeit has the battle and the slot.
    const id2 = await accepted();
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[ids.Alice, ids.Bob]]);
    pending = forfeit(id2, 'Bob');
    pending.catch(() => {});
    await sleep(300);
    assert.equal(await free('SELECT id FROM battles WHERE id = $1', [id2]), false);
    assert.equal(await free('SELECT id FROM battle_slots WHERE battle_id = $1', [id2]), false);
    await holder.query('ROLLBACK');
    assert.equal(await pending, 'done');
  } finally {
    await holder.query('ROLLBACK').catch(() => {});
    holder.release();
  }
  assert.equal(await slotFree(), true);
});

test('race with the final pick, both orders: one result, one rating move', async () => {
  for (const forfeitFirst of [true, false]) {
    const { id, judges } = await judgingBattle(2);
    const last = judges[2];
    const pick = () => judging.submit(last.id, last.judge_user_id, { pick: 'opponent', reasonText: 'final', video: null });
    const give = () => forfeit(id, 'Bob');
    const out = await queued(id, ...(forfeitFirst ? [give, pick] : [pick, give]));
    const b = await battle(id);
    if (forfeitFirst) {
      assert.deepEqual(out, ['done', 'closed']);
      assert.deepEqual([b.status, b.result], ['forfeited', 'challenger']);
    } else {
      assert.deepEqual(out, ['done', 'over']);
      assert.deepEqual([b.status, b.result, b.forfeited_by], ['finalized', 'opponent', null]);
    }
    const rows = await ledger(id);
    assert.deepEqual(rows.map((r) => r.reason), Array(2).fill(forfeitFirst ? 'forfeit' : 'result'));
  }
});

test('race with the worker, both orders: one forfeit, one rating move', async () => {
  for (const forfeitFirst of [true, false]) {
    await clearBattles(pool); // a clean start per round (pair guard, R1)
    const dueAt = new Date(Date.now() + 10000);
    const id = await accepted({ dueAt });
    await video(id, 'Alice');
    // The worker would forfeit Bob; Alice forfeits herself, so the results differ.
    const close = () => worker.closeSubmissions({ now: dueAt, log: silent });
    const give = () => forfeit(id, 'Alice');
    const out = await queued(id, ...(forfeitFirst ? [give, close] : [close, give]));
    const b = await battle(id);
    if (forfeitFirst) {
      assert.equal(out[0], 'done');
      assert.equal(out[1].forfeited, 0);
      assert.deepEqual([b.forfeited_by, b.forfeit_reason, b.result], [ids.Alice, 'explicit', 'opponent']);
    } else {
      assert.equal(out[0].forfeited, 1);
      assert.equal(out[1], 'over');
      assert.deepEqual([b.forfeited_by, b.forfeit_reason, b.result], [ids.Bob, 'missed_deadline', 'challenger']);
    }
    assert.equal((await ledger(id)).length, 2);
  }
});

test('race with the last video, both orders: the battle ends forfeited', async () => {
  for (const forfeitFirst of [true, false]) {
    await clearBattles(pool); // a clean start per round (pair guard, R1)
    const id = await accepted();
    await video(id, 'Alice');
    const s = await slotOf(id);
    const v = { url: 'https://www.youtube.com/watch?v=abcdefghijk', videoId: 'abcdefghijk', title: 't', thumbnail: null };
    const save = () => subs.saveVideo({ slotId: s.id, battleId: id, userId: ids.Bob, video: v });
    const give = () => forfeit(id, 'Bob');
    const out = await queued(id, ...(forfeitFirst ? [give, save] : [save, give]));
    assert.deepEqual(out, forfeitFirst ? ['done', 'over'] : ['saved', 'done']);
    assert.deepEqual([(await battle(id)).status, (await battle(id)).forfeited_by], ['forfeited', ids.Bob]);
    assert.equal((await ledger(id)).length, 2);
  }
});

test('race between the two players: the first forfeit counts, the other is refused', async () => {
  const id = await accepted();
  const out = await queued(id, () => forfeit(id, 'Bob'), () => forfeit(id, 'Alice'));
  assert.deepEqual(out, ['done', 'over']);
  assert.equal((await battle(id)).forfeited_by, ids.Bob);
  await assertOneResult(id);
});

// --- CSRF ---

test('CSRF: a missing or wrong token is 403 and changes nothing', async () => {
  const id = await accepted();
  const was = await battle(id);
  const bob = await as('Bob');
  for (const form of [{}, { _csrf: 'wrong' }, { _csrf: (await as('Alice')).token }]) {
    const r = await bob.post(url(id), form);
    assert.equal(r.status, 403);
    assert.match(r.html, /This form has expired/);
  }
  assert.deepEqual(await battle(id), was);
  assert.equal((await ledger(id)).length, 0);
});

// --- Pages ---

const MINUS = '(?:&minus;|−)';
const ratingLine = (sign, from, to) => new RegExp(
  `Rating <span class="elo-delta elo-delta--${sign === '+' ? 'up' : 'down'}">${sign === '+' ? '\\+' : MINUS}16</span> \\(${from} (?:&rarr;|→) ${to}\\)`,
);

test('S-B2 links to S-B6; S-B6 names the players and the ELO loss, has the form and Go back, and changes nothing', async () => {
  await pool.query('UPDATE users SET elo_rating = 1200 WHERE id = $1', [ids.Alice]);
  const id = await accepted();
  const was = await battle(id);
  const alice = await as('Alice');
  const s2 = await alice.get(`/callouts/${id}`);
  assert.ok(s2.html.includes(`href="${url(id)}"`));
  assert.ok(!s2.html.includes(`action="${url(id)}"`)); // never one click
  const r = await alice.get(url(id));
  assert.equal(r.status, 200);
  assert.match(r.html, /A forfeit is a loss\./);
  assert.match(r.html, new RegExp(`${MINUS}24`)); // 1200 loses to 1000
  assert.match(r.html, /Based on current ratings/);
  assert.match(r.html, /cannot be undone/);
  assert.match(r.html, /Alice vs Bob/);
  assert.ok(r.html.includes(`<form method="post" action="${url(id)}">`));
  assert.match(r.html, /name="_csrf" value="[^"]{43}"/);
  assert.ok(r.html.includes(`href="/callouts/${id}">Go back</a>`));
  assert.doesNotMatch(r.html, /onclick|onsubmit/);
  assert.deepEqual(await battle(id), was);
});

test('S-B6: a Just for fun battle says the ratings do not change', async () => {
  const r = await (await as('Bob')).get(url(await accepted({ scoring: 'fun' })));
  assert.match(r.html, /no rating change/i);
  assert.doesNotMatch(r.html, /elo-delta/);
  assert.match(r.html, /Bob vs Alice/);
});

// Nothing on an ended battle may still count down, ask for a video or wait for judges.
function assertEnded(html, id, label) {
  for (const stale of [/Videos due/, /Judging due/, /Submit video/, /to reply/, /Waiting for judges/, /Judge panel/, /Rating at stake/, /class="countdown"/]) {
    assert.doesNotMatch(html, stale, `${label} ${stale}`);
  }
  assert.ok(!html.includes(url(id)), `${label}: no Forfeit link`);
}

test('S-B2 after the button: who forfeited, who wins, and each player\'s own rating line', async () => {
  const id = await accepted();
  await assign(id, 'Jay', 'drawn');
  await post(await as('Alice'), id);
  const alice = (await (await as('Alice')).get(`/callouts/${id}`)).html;
  const bob = (await (await as('Bob')).get(`/callouts/${id}`)).html;
  for (const [html, label] of [[alice, 'Alice'], [bob, 'Bob']]) {
    assert.match(html, /Alice forfeited\. Bob wins by forfeit\./, label);
    assert.doesNotMatch(html, /missed the due date/, label);
    assertEnded(html, id, label);
  }
  assert.match(alice, ratingLine('-', 1000, 984));
  assert.match(bob, ratingLine('+', 1000, 1016));
  assert.doesNotMatch(bob, ratingLine('-', 1000, 984));
});

test('S-B2 after the button during judging: the submitted reason is not shown', async () => {
  const { id } = await judgingBattle(2);
  await forfeit(id, 'Bob');
  const { html } = await (await as('Alice')).get(`/callouts/${id}`);
  assert.match(html, /Bob forfeited\. Alice wins by forfeit\./);
  assert.doesNotMatch(html, /secret reason|Judging outcome|Jay|Kay|Lee/);
  assertEnded(html, id, 'judging');
});

test('S-B2 after a missed due date: the same text as before, and nothing stale', async () => {
  const id = await accepted({ ago: 6 * D });
  await video(id, 'Alice');
  await assign(id, 'Jay', 'drawn');
  await worker.closeSubmissions({ now: new Date(), log: silent });
  for (const name of ['Alice', 'Bob']) {
    const { html } = await (await as(name)).get(`/callouts/${id}`);
    assert.match(html, /Bob missed the due date\. Alice wins by forfeit\./, name);
    assert.doesNotMatch(html, /Bob forfeited/, name);
    assert.match(html, name === 'Alice' ? ratingLine('+', 1000, 1016) : ratingLine('-', 1000, 984), name);
    assertEnded(html, id, name);
  }
});

test('S-B2 on a voided battle: void text, no rating line, and nothing stale', async () => {
  const id = await accepted({ ago: 6 * D });
  await assign(id, 'Jay', 'drawn');
  await worker.closeSubmissions({ now: new Date(), log: silent });
  for (const name of ['Alice', 'Bob']) {
    const { html } = await (await as(name)).get(`/callouts/${id}`);
    assert.match(html, /Neither video came in\. The battle is void\./, name);
    assert.doesNotMatch(html, /wins by forfeit|Rating <span/, name);
    assertEnded(html, id, name);
  }
});

test('S-B2 in play still shows the due date, Submit video and the judge panel', async () => {
  const id = await accepted();
  await assign(id, 'Jay', 'drawn');
  const { html } = await (await as('Bob')).get(`/callouts/${id}`);
  for (const live of [/Videos due/, /Submit video/, /to reply/, /Waiting for judges/, /Judge panel/]) assert.match(html, live);
});
