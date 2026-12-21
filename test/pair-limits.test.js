// Slice elo-pair-guard, what players see and R3 (Matt, Dec 21, 2026):
// - R3: at most 1 ELO call out or battle per pair, proposed or in play.
//   Checked at review, Send (after the double-click check), edit to ELO, and
//   accept (only battles in play block an accept, so call outs stacked before
//   this slice can still be declined, cancelled or changed to Just for fun).
//   Just for fun is not limited;
// - R1 and R2 warn, never block: S-B1 review and S-B2 (proposed and in play)
//   say when a forfeit or the battle would be unrated and until when; S-B6 says
//   the forfeit won't change ratings;
// - after an unrated result S-B2 shows "Unrated." and why, instead of the
//   rating line; S-P3 shows Unrated on the row, and the battle still counts in
//   the record (Q2).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, HOST } = require('../index');
const { pool } = require('../db');
const panel = require('../lib/panel');
const judging = require('../lib/judging');
const { applyForfeit } = require('../lib/forfeit');
const { hashPassword } = require('../lib/passwords');
const { encryptDob, parseKey } = require('../lib/dob-crypto');
const { reviewKey } = require('../lib/callouts');
const { Browser, listen } = require('./helpers/http');
const { clearBattles } = require('./helpers/db');

const PASSWORD = 'a long passphrase';
const H = 3600 * 1000;
const D = 24 * H;
const OPEN_ELO = 'You already have an ELO call out or battle with this player. Finish it first, or pick Just for fun.';
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const ids = {};
let server;
let base;
let hash;
let vidSeq = 0;

before(async () => {
  ({ server, base } = await listen(app, HOST));
  hash = await hashPassword(PASSWORD);
});
beforeEach(async () => {
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  await pool.query('DELETE FROM session');
  for (const name of Object.keys(ids)) delete ids[name];
  for (const n of ['Alice', 'Bob', 'Carol']) await addUser(n);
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
  if (role) await pool.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = $2', [u.id, role]);
}
async function as(username) {
  const b = new Browser(base);
  const token = await b.csrfFrom('/login');
  const r = await b.post('/login', { identifier: username, password: PASSWORD, _csrf: token });
  assert.equal(r.status, 303, `login ${username}`);
  b.token = await b.csrfFrom('/dashboard');
  return b;
}
const terms = { format: 'single', scoring: 'elo', judging: 'official', submission_days: '5' };
const reviewedFrom = (html) => (/name="reviewed" value="([^"]*)"/.exec(html) || [])[1];
const versionFrom = (html) => (/name="terms_version" value="([^"]*)"/.exec(html) || [])[1];
const review = (b, opponent, fields = {}) => b.post('/callouts/review', { ...terms, ...fields, opponent, _csrf: b.token });
async function send(b, opponent, fields = {}) {
  const r = await review(b, opponent, fields);
  return b.post('/callouts', { ...terms, ...fields, opponent, reviewed: reviewedFrom(r.html) || reviewKey({ ...terms, ...fields, opponent }), _csrf: b.token });
}
async function accept(b, id) {
  const page = await b.get(`/callouts/${id}`);
  return b.post(`/callouts/${id}/accept`, { _csrf: b.token, terms_version: versionFrom(page.html) || '' });
}
const battle = async (id) => (await pool.query('SELECT * FROM battles WHERE id = $1', [id])).rows[0];
const count = async () => Number((await pool.query('SELECT count(*) FROM battles')).rows[0].count);
const has = (html, text) => html.includes(text) || html.includes(text.replace(/'/g, '&#39;'));
const apos = "(?:'|&#39;)";

// A call out straight into the table, in `status` (proposed by default).
async function callout(from, to, { scoring = 'elo', status = 'proposed' } = {}) {
  const inPlay = !['proposed', 'declined', 'cancelled', 'expired'].includes(status);
  const ended = ['finalized', 'forfeited', 'voided'].includes(status);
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
    [ids[from], ids[to], scoring, scoring === 'elo' ? true : null, status, inPlay, ended],
  );
  if (status === 'expired') {
    await pool.query("UPDATE battles SET created_at = now() - interval '73 hours', expires_at = now() - interval '1 hour' WHERE id = $1", [b.id]);
  }
  if (inPlay) {
    await pool.query('INSERT INTO battle_slots (battle_id, position, challenger_user_id, opponent_user_id) VALUES ($1, 1, $2, $3)',
      [b.id, ids[from], ids[to]]);
  }
  return b.id;
}
// A rated (first) or unrated forfeit by `loser`, final at `at`, through applyForfeit.
async function forfeitAt(ch, op, loser, at) {
  const id = await callout(ch, op, { status: 'submissions_open' });
  await pool.query("UPDATE battles SET accepted_at = $2::timestamptz - interval '1 day', submissions_due_at = $2::timestamptz + interval '4 days' WHERE id = $1", [id, at]);
  await panel.withBattle(id, async (client, b) => {
    const { rows: [slot] } = await client.query('SELECT * FROM battle_slots WHERE battle_id = $1 FOR UPDATE', [id]);
    await applyForfeit(client, b, slot, { by: ids[loser], reason: 'explicit', at });
  });
  return id;
}
async function judge(name) {
  if (!ids[name]) await addUser(name, 'judge');
  return ids[name];
}
// A judged result between ch and op (challenger wins), final now, then dated `at`.
async function judgedAt(ch, op, at) {
  const id = await callout(ch, op, { status: 'judging' });
  vidSeq += 1;
  for (const n of [ch, op]) {
    vidSeq += 1;
    const vid = `p${String(vidSeq).padStart(10, '0')}`;
    await pool.query(
      `INSERT INTO submissions (slot_id, user_id, youtube_url, video_id, title_snapshot, status, locked_at)
       SELECT s.id, $2, 'https://www.youtube.com/watch?v=' || $3, $3, 'Saved', 'submitted', now() FROM battle_slots s WHERE s.battle_id = $1`,
      [id, ids[n], vid],
    );
  }
  let last;
  for (const [i, j] of ['Jay', 'Kay', 'Lee'].entries()) {
    const { rows: [a] } = await pool.query(
      `INSERT INTO judge_assignments (battle_id, judge_user_id, status, drawn_at, respond_by, responded_at, score_due_at)
       VALUES ($1, $2, $3, now(), now() + interval '48 hours', now(), now() + interval '5 days') RETURNING *`,
      [id, await judge(j), i < 2 ? 'scored' : 'accepted'],
    );
    if (i < 2) {
      await pool.query(`INSERT INTO judgments (assignment_id, slot_id, pick, reason_text)
                        SELECT $1, s.id, 'challenger', 'reason' FROM battle_slots s WHERE s.battle_id = $2`, [a.id, id]);
    } else last = a;
  }
  assert.equal(await judging.submit(last.id, last.judge_user_id, { pick: 'challenger', reasonText: 'final', video: null }), 'done');
  if (at) await pool.query('UPDATE battles SET finalized_at = $2 WHERE id = $1', [id, at]);
  return id;
}
const ago = (ms) => new Date(Date.now() - ms);
const timeTag = (d) => `datetime="${d.toISOString()}"`;

// --- R3: one ELO call out or battle per pair ---

test('R3: review and Send of an ELO call out are refused while an ELO call out between the pair is open, either direction', async () => {
  for (const [from, to] of [['Alice', 'Bob'], ['Bob', 'Alice']]) {
    await clearBattles(pool);
    const open = await callout(from, to);
    // Other terms, so Alice's Send is not taken as a repeat click on it.
    await pool.query('UPDATE battles SET submission_days = 7 WHERE id = $1', [open]);
    const alice = await as('Alice');
    const r = await review(alice, 'Bob');
    assert.equal(r.status, 400, `${from} to ${to}`);
    assert.ok(has(r.html, OPEN_ELO), `${from} to ${to}: review message`);
    const s = await alice.post('/callouts', { ...terms, opponent: 'Bob', reviewed: reviewKey({ ...terms, opponent: 'Bob' }), _csrf: alice.token });
    assert.equal(s.status, 400, `${from} to ${to}: send`);
    assert.ok(has(s.html, OPEN_ELO), `${from} to ${to}: send message`);
    assert.equal(await count(), 1);
  }
});

test('R3: refused while an ELO battle between them is in play, in every in-play status', async () => {
  for (const status of ['awaiting_panel', 'submissions_open', 'judging']) {
    await clearBattles(pool);
    await callout('Bob', 'Alice', { status });
    const r = await review(await as('Alice'), 'Bob');
    assert.equal(r.status, 400, status);
    assert.ok(has(r.html, OPEN_ELO), status);
  }
});

test('R3: ended, cancelled, declined and expired ELO battles do not block; neither does a Just for fun one, nor one with someone else', async () => {
  for (const status of ['finalized', 'forfeited', 'voided', 'cancelled', 'declined', 'expired']) await callout('Alice', 'Bob', { status });
  await callout('Alice', 'Bob', { scoring: 'fun' });
  await callout('Alice', 'Bob', { scoring: 'fun', status: 'submissions_open' });
  await callout('Alice', 'Carol');
  const s = await send(await as('Alice'), 'Bob');
  assert.equal(s.status, 303);
  assert.equal((await battle(s.location.split('/').pop())).scoring, 'elo');
});

test('R3: Just for fun call outs are not limited, even with an ELO call out open', async () => {
  await callout('Alice', 'Bob');
  const alice = await as('Alice');
  assert.equal((await send(alice, 'Bob', { scoring: 'fun' })).status, 303);
  assert.equal((await send(alice, 'Bob', { scoring: 'fun', submission_days: '7' })).status, 303);
  assert.equal(await count(), 3);
});

test('R3: double-clicking Send still lands both clicks on the one call out', async () => {
  const alice = await as('Alice');
  const body = { ...terms, opponent: 'Bob', _csrf: alice.token, reviewed: reviewKey({ ...terms, opponent: 'Bob' }) };
  const [r1, r2] = await Promise.all([alice.post('/callouts', body), alice.post('/callouts', body)]);
  assert.equal(r1.status, 303);
  assert.equal(r2.status, 303);
  assert.equal(r1.location, r2.location);
  assert.equal(await count(), 1);
});

test('R3: two different ELO call outs to each other sent at the same moment: only one is made', async () => {
  const alice = await as('Alice');
  const bob = await as('Bob');
  const [a, b] = await Promise.all([
    alice.post('/callouts', { ...terms, opponent: 'Bob', _csrf: alice.token, reviewed: reviewKey({ ...terms, opponent: 'Bob' }) }),
    bob.post('/callouts', { ...terms, opponent: 'Alice', _csrf: bob.token, reviewed: reviewKey({ ...terms, opponent: 'Alice' }) }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [303, 400]);
  assert.equal(await count(), 1);
});

test('R3: editing a Just for fun call out to ELO is refused while another ELO call out is open; editing that ELO call out itself is fine', async () => {
  const elo = await callout('Bob', 'Alice');
  const fun = await callout('Alice', 'Bob', { scoring: 'fun' });
  const alice = await as('Alice');
  const edit = { ...terms, reviewed: reviewKey({ ...terms, opponent: 'Bob' }), _csrf: alice.token };
  const r = await alice.post(`/callouts/${fun}/review`, { ...terms, _csrf: alice.token });
  assert.equal(r.status, 400);
  assert.ok(has(r.html, OPEN_ELO));
  const s = await alice.post(`/callouts/${fun}`, edit);
  assert.equal(s.status, 400);
  assert.ok(has(s.html, OPEN_ELO));
  assert.equal((await battle(fun)).scoring, 'fun');
  const bob = await as('Bob');
  const own = await bob.post(`/callouts/${elo}`, { ...terms, submission_days: '7', reviewed: reviewKey({ ...terms, submission_days: '7', opponent: 'Alice' }), _csrf: bob.token });
  assert.equal(own.status, 303);
  assert.equal((await battle(elo)).submission_days, 7);
});

// --- Change 3: a call out stacked before this slice ---

test('stacked call out: accept is a 409 with a clear message and it stays proposed; the opponent can still decline it', async () => {
  await callout('Alice', 'Bob', { status: 'submissions_open' });
  const stacked = await callout('Alice', 'Bob');
  const bob = await as('Bob');
  const r = await accept(bob, stacked);
  assert.equal(r.status, 409);
  assert.match(r.html, /Not accepted/);
  assert.match(r.html, /You two already have an ELO battle in play\./);
  assert.match(r.html, new RegExp(`can${apos}t be accepted until it ends`));
  assert.match(r.html, /You can decline it/);
  const row = await battle(stacked);
  assert.equal(row.status, 'proposed');
  assert.equal(row.accepted_at, null);
  const { rows: slots } = await pool.query('SELECT 1 FROM battle_slots WHERE battle_id = $1', [stacked]);
  assert.equal(slots.length, 0);
  const d = await bob.post(`/callouts/${stacked}/decline`, { _csrf: bob.token });
  assert.equal(d.status, 303);
  assert.equal((await battle(stacked)).status, 'declined');
});

test('stacked call out: the sender can still cancel it, or change it to Just for fun and then it can be accepted', async () => {
  await callout('Alice', 'Bob', { status: 'judging' });
  const one = await callout('Alice', 'Bob');
  const two = await callout('Alice', 'Bob');
  const alice = await as('Alice');
  assert.equal((await accept(await as('Bob'), one)).status, 409);
  assert.equal((await alice.post(`/callouts/${one}/cancel`, { _csrf: alice.token })).status, 303);
  assert.equal((await battle(one)).status, 'cancelled');
  const fun = { ...terms, scoring: 'fun', reviewed: reviewKey({ ...terms, scoring: 'fun', opponent: 'Bob' }), _csrf: alice.token };
  assert.equal((await alice.post(`/callouts/${two}`, fun)).status, 303);
  assert.equal((await accept(await as('Bob'), two)).status, 303);
  assert.equal((await battle(two)).status, 'awaiting_panel');
});

test('stacked call outs: another proposed one does not block an accept; two accepted at the same moment: only one goes through', async () => {
  const one = await callout('Alice', 'Bob');
  const two = await callout('Bob', 'Alice');
  const bob = await as('Bob');
  const alice = await as('Alice');
  const p1 = await bob.get(`/callouts/${one}`);
  const p2 = await alice.get(`/callouts/${two}`);
  const [r1, r2] = await Promise.all([
    bob.post(`/callouts/${one}/accept`, { _csrf: bob.token, terms_version: versionFrom(p1.html) }),
    alice.post(`/callouts/${two}/accept`, { _csrf: alice.token, terms_version: versionFrom(p2.html) }),
  ]);
  assert.deepEqual([r1.status, r2.status].sort(), [303, 409]);
  const statuses = [(await battle(one)).status, (await battle(two)).status].sort();
  assert.deepEqual(statuses, ['awaiting_panel', 'proposed']);
});

// --- R1 and R2 warnings (never a block) ---

test('S-B1 review warns when the pair already had a rated forfeit in the last 30 days, with the date it lifts; Send still works', async () => {
  const f = await forfeitAt('Bob', 'Alice', 'Alice', ago(2 * D));
  const until = new Date((await battle(f)).finalized_at.getTime() + 30 * D);
  const alice = await as('Alice');
  const r = await review(alice, 'Bob');
  assert.equal(r.status, 200);
  assert.match(r.html, /You two already had a rated forfeit in the last 30 days\./);
  assert.match(r.html, new RegExp(`A forfeit in this battle won${apos}t change ratings if it happens before`));
  assert.match(r.html, /A judged result still counts\./);
  assert.ok(r.html.includes(timeTag(until)));
  assert.equal((await send(alice, 'Bob')).status, 303);
  // Just for fun: no warning.
  assert.doesNotMatch((await review(alice, 'Carol', { scoring: 'fun' })).html, /rated forfeit/);
});

test('S-B1 review warns when the pair already has 3 rated battles in the last 30 days', async () => {
  const first = await judgedAt('Alice', 'Bob', ago(6 * D));
  await judgedAt('Bob', 'Alice', ago(4 * D));
  await judgedAt('Alice', 'Bob', ago(2 * D));
  const until = new Date((await battle(first)).finalized_at.getTime() + 30 * D);
  const r = await review(await as('Alice'), 'Bob');
  assert.equal(r.status, 200);
  assert.match(r.html, /You two already have 3 rated battles in the last 30 days\./);
  assert.match(r.html, new RegExp(`This battle won${apos}t change ratings if it ends before`));
  assert.ok(r.html.includes(timeTag(until)));
});

test('S-B2 shows the same warning while proposed and in play, to both players', async () => {
  await forfeitAt('Alice', 'Bob', 'Bob', ago(D));
  const proposed = await callout('Alice', 'Bob');
  for (const name of ['Alice', 'Bob']) {
    assert.match((await (await as(name)).get(`/callouts/${proposed}`)).html, /already had a rated forfeit in the last 30 days/, name);
  }
  await pool.query('DELETE FROM battles WHERE id = $1', [proposed]);
  const live = await callout('Bob', 'Alice', { status: 'submissions_open' });
  assert.match((await (await as('Alice')).get(`/callouts/${live}`)).html, /already had a rated forfeit in the last 30 days/);
  // No warning between another pair.
  const other = await callout('Alice', 'Carol');
  assert.doesNotMatch((await (await as('Alice')).get(`/callouts/${other}`)).html, /rated forfeit|rated battles/);
});

test('S-B6 says the forfeit won\'t change ratings when it would be unrated, and shows no rating loss', async () => {
  await forfeitAt('Alice', 'Bob', 'Bob', ago(D));
  const id = await callout('Alice', 'Bob', { status: 'submissions_open' });
  const r = await (await as('Bob')).get(`/callouts/${id}/forfeit`);
  assert.equal(r.status, 200);
  assert.match(r.html, /A forfeit is a loss\./);
  assert.match(r.html, new RegExp(`Unrated: your rating won${apos}t change\\. You two already had a rated forfeit in the last 30 days\\.`));
  assert.doesNotMatch(r.html, /elo-delta/);
  assert.match(r.html, /Yes, forfeit/);
});

// --- After an unrated result ---

test('S-B2 after an unrated forfeit: "Unrated." and why, and no rating line, for both players', async () => {
  await forfeitAt('Alice', 'Bob', 'Bob', ago(D));
  const id = await callout('Alice', 'Bob', { status: 'submissions_open' });
  const bob = await as('Bob');
  assert.equal((await bob.post(`/callouts/${id}/forfeit`, { _csrf: bob.token })).status, 303);
  assert.equal((await battle(id)).elo_unrated_reason, 'pair_forfeit_limit');
  for (const name of ['Alice', 'Bob']) {
    const { html } = await (await as(name)).get(`/callouts/${id}`);
    assert.match(html, /Bob forfeited\. Alice wins by forfeit\./, name);
    assert.match(html, /Unrated\. You two already had a rated forfeit in the 30 days before this one\./, name);
    assert.doesNotMatch(html, /Rating <span class="elo-delta/, name);
  }
});

test('S-B2 after an unrated judged result: "Unrated." on the outcome card', async () => {
  await judgedAt('Alice', 'Bob', ago(6 * D));
  await judgedAt('Alice', 'Bob', ago(4 * D));
  await judgedAt('Alice', 'Bob', ago(2 * D));
  const id = await judgedAt('Bob', 'Alice', null);
  assert.equal((await battle(id)).elo_unrated_reason, 'pair_battle_limit');
  const { html } = await (await as('Alice')).get(`/callouts/${id}`);
  assert.match(html, /Judging outcome/);
  assert.match(html, /Unrated\. You two already had 3 rated battles in the 30 days before this one\./);
  assert.doesNotMatch(html, /Rating <span class="elo-delta/);
});

test('S-P3: an unrated battle shows Unrated on its row, no rating change, and still counts in the record', async () => {
  await forfeitAt('Alice', 'Bob', 'Bob', ago(2 * D));
  await forfeitAt('Alice', 'Bob', 'Bob', ago(D)); // unrated
  const { html } = await new Browser(base).get('/players/Bob');
  assert.equal((html.match(/Loss by forfeit/g) || []).length, 2);
  assert.equal((html.match(/>Unrated</g) || []).length, 1);
  assert.equal((html.match(/elo-delta--down/g) || []).length, 1);
  assert.match(html, /ELO: 0&ndash;2/);
  const { rows: [r] } = await pool.query('SELECT elo_rating FROM users WHERE id = $1', [ids.Bob]);
  assert.equal(r.elo_rating, 984);
});
