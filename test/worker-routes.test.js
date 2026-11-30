// Worker slice, what people see: the late-reply message on a replaced judge
// request (S-J1), the gravestone on dead videos (S-B5, S-B2, S-J2), the forfeit
// and void lines on S-B2, and the two races between a person and the worker
// (Matt, Nov 25, 2026).
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, HOST } = require('../index');
const { pool } = require('../db');
const youtube = require('../lib/youtube');
const worker = require('../lib/worker');
const { hashPassword } = require('../lib/passwords');
const { encryptDob, parseKey } = require('../lib/dob-crypto');
const { Browser, listen } = require('./helpers/http');
const { clearBattles } = require('./helpers/db');

const PASSWORD = 'a long passphrase';
const realCheck = youtube.checkVideo;
const H = 3600 * 1000;
const D = 24 * H;
const GONE = 'This video is gone. The link is dead or the video was made private.';
const ids = {};
let server;
let base;
let hash;
const silent = worker.makeLog({ out: () => {}, err: () => {} });

before(async () => {
  ({ server, base } = await listen(app, HOST));
  hash = await hashPassword(PASSWORD);
  youtube.checkVideo = async (id) => ({ ok: true, title: `Run ${id}`, thumbnail: null });
});
beforeEach(async () => {
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  await pool.query('DELETE FROM session');
  await addUser('Alice');
  await addUser('Bob');
});
after(async () => {
  youtube.checkVideo = realCheck;
  await new Promise((resolve) => server.close(resolve));
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  await pool.query('DELETE FROM session');
  await pool.end();
});

async function addUser(username, { judge = false } = {}) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, dob_encrypted, age_gate_passed, terms_accepted_at,
                        status, email_verified_at)
     VALUES ($1, $2, $3, $4, true, now(), 'active', now()) RETURNING id`,
    [username, `${username.toLowerCase()}@example.com`, hash, encryptDob('2000-01-01', parseKey(process.env.DOB_ENC_KEY))],
  );
  ids[username] = u.id;
  if (judge) await pool.query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = 'judge'", [u.id]);
  return u.id;
}
async function as(username) {
  const b = new Browser(base);
  const token = await b.csrfFrom('/login');
  const r = await b.post('/login', { identifier: username, password: PASSWORD, _csrf: token });
  assert.equal(r.status, 303, `login ${username}`);
  b.token = await b.csrfFrom('/dashboard');
  return b;
}

// An accepted 1v1 with its slot. Due date = acceptedAt + 5 days.
async function accepted({ acceptedAt = new Date(), status = 'awaiting_panel', judgingDue = null } = {}) {
  const { rows: [b] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          status, accepted_at, submissions_due_at, judging_due_at)
     VALUES ('single', 'fun', 'official', $1, $2, $1, 5, $3, $4, $4::timestamptz + interval '120 hours', $5) RETURNING id`,
    [ids.Alice, ids.Bob, status, acceptedAt, judgingDue],
  );
  await pool.query(
    'INSERT INTO battle_slots (battle_id, position, challenger_user_id, opponent_user_id) VALUES ($1, 1, $2, $3)',
    [b.id, ids.Alice, ids.Bob],
  );
  return b.id;
}
async function video(battleId, name, { status = 'submitted', locked = null } = {}) {
  const vid = `${name.toLowerCase()}video`.padEnd(11, 'x').slice(0, 11);
  await pool.query(
    `INSERT INTO submissions (slot_id, user_id, youtube_url, video_id, title_snapshot, status, locked_at)
     SELECT s.id, $2, 'https://www.youtube.com/watch?v=' || $3, $3, $4, $5, $6 FROM battle_slots s WHERE s.battle_id = $1`,
    [battleId, ids[name], vid, `${name}'s saved title`, status, locked],
  );
}
async function assign(battleId, name, { status = 'accepted', scoreDue = null, drawnAt = new Date() } = {}) {
  const { rows: [a] } = await pool.query(
    `INSERT INTO judge_assignments (battle_id, judge_user_id, status, drawn_at, respond_by, responded_at, score_due_at)
     VALUES ($1, $2, $3::judge_assignment_status, $4, $4::timestamptz + interval '48 hours', CASE WHEN $3::judge_assignment_status = 'drawn' THEN NULL ELSE $4::timestamptz END, $5)
     RETURNING *`,
    [battleId, ids[name], status, drawnAt, scoreDue],
  );
  if (status === 'scored') {
    await pool.query(
      `INSERT INTO judgments (assignment_id, slot_id, pick, reason_text)
       SELECT $1, s.id, 'challenger', 'reason' FROM battle_slots s WHERE s.battle_id = $2`, [a.id, battleId],
    );
  }
  return a;
}
const battle = async (id) => (await pool.query('SELECT * FROM battles WHERE id = $1', [id])).rows[0];
const assignment = async (id) => (await pool.query('SELECT * FROM judge_assignments WHERE id = $1', [id])).rows[0];

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
// Alternates which side reaches the battle lock first, so both orders run.
const first = (round, mine) => sleep((round % 2 === 0) === mine ? 0 : 150);

// Holds the battle row so every request reaches its transaction, then lets go.
async function racing(battleId, requests) {
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM battles WHERE id = $1 FOR UPDATE', [battleId]);
    const pending = Promise.all(requests.map((f) => f()));
    await new Promise((r) => { setTimeout(r, 400); });
    await holder.query('COMMIT');
    return await pending;
  } finally {
    holder.release();
  }
}

// 22
test('S-J1: Accept or Decline on a request the worker replaced says time ran out', async () => {
  await addUser('Jo', { judge: true });
  await addUser('Kai', { judge: true });
  const id = await accepted({ acceptedAt: new Date(Date.now() - 3 * D) });
  const a = await assign(id, 'Jo', { status: 'drawn', drawnAt: new Date(Date.now() - 3 * D) });
  await worker.replaceSilentJudges({ now: new Date(), log: silent });
  assert.equal((await assignment(a.id)).status, 'replaced');
  const jo = await as('Jo');
  for (const action of ['accept', 'decline']) {
    const r = await jo.post(`/judging/${a.id}/${action}`, { _csrf: jo.token });
    assert.equal(r.status, 409, action);
    assert.match(r.html, /Time ran out on this request\. Another judge took the seat\./, action);
  }
  assert.equal((await assignment(a.id)).status, 'replaced');
});

// 47
test('gravestone: a dead video shows the gravestone and its saved title on S-B5, S-B2 and S-J2', async () => {
  await addUser('Jo', { judge: true });
  const id = await accepted({ status: 'judging', judgingDue: new Date(Date.now() + 5 * D) });
  await video(id, 'Alice', { status: 'dead_link', locked: new Date() });
  await video(id, 'Bob', { locked: new Date() });
  const a = await assign(id, 'Jo', { scoreDue: new Date(Date.now() + 5 * D) });
  const alice = await as('Alice');
  for (const page of [`/battles/${id}/video`, `/callouts/${id}`]) {
    const r = await alice.get(page);
    assert.equal(r.status, 200, page);
    assert.match(r.html, /video-frame--gone/, page);
    assert.ok(r.html.includes(GONE), page);
    assert.ok(r.html.includes('Alice&#39;s saved title'), page);
  }
  // The opponent sees Alice's dead video as a gravestone too (both are in).
  const bob = await as('Bob');
  const r2 = await bob.get(`/callouts/${id}`);
  assert.ok(r2.html.includes(GONE));
  assert.ok(r2.html.includes('Alice&#39;s saved title'));
  const jo = await as('Jo');
  const r3 = await jo.get(`/judging/${a.id}`);
  assert.equal(r3.status, 200);
  assert.ok(r3.html.includes(GONE));
  assert.ok(r3.html.includes('Alice&#39;s saved title'));
  // A live video is not a gravestone.
  assert.equal((r3.html.match(/video-frame--gone/g) || []).length, 1);
});

// 48
test('S-B2: a forfeited battle says who missed the due date and who wins; a voided one says it is void', async () => {
  const f = await accepted({ acceptedAt: new Date(Date.now() - 6 * D) });
  await video(f, 'Alice');
  const v = await accepted({ acceptedAt: new Date(Date.now() - 6 * D) });
  await worker.closeSubmissions({ now: new Date(), log: silent });
  assert.equal((await battle(f)).status, 'forfeited');
  assert.equal((await battle(v)).status, 'voided');
  const bob = await as('Bob');
  const rf = await bob.get(`/callouts/${f}`);
  assert.match(rf.html, /Bob missed the due date\. Alice wins by forfeit\./);
  const rv = await bob.get(`/callouts/${v}`);
  assert.match(rv.html, /Neither video came in\. The battle is void\./);
});

// 49
test('race: the last video and the due-date close at the same moment: either the video is in or the battle is forfeited, never both', async () => {
  const outcomes = new Set();
  const bob = await as('Bob');
  for (let round = 0; round < 4; round += 1) {
    await clearBattles(pool);
    const due = new Date(Date.now() + 5000);
    const id = await accepted({ acceptedAt: new Date(due.getTime() - 5 * D) });
    await video(id, 'Alice');
    const [res] = await racing(id, [
      () => first(round, true).then(() => bob.post(`/battles/${id}/video`, {
        youtube_url: 'https://www.youtube.com/watch?v=bobsvideo01', checked: 'bobsvideo01', _csrf: bob.token,
      })),
      () => first(round, false).then(() => worker.closeSubmissions({ now: due, log: silent })),
    ]);
    const b = await battle(id);
    const { rows: bobLive } = await pool.query(
      `SELECT v.* FROM submissions v JOIN battle_slots s ON s.id = v.slot_id
       WHERE s.battle_id = $1 AND v.user_id = $2 AND v.status IN ('submitted', 'dead_link')`, [id, ids.Bob],
    );
    if (res.status === 303) {
      outcomes.add('video');
      assert.equal(bobLive.length, 1, `round ${round}`);
      assert.notEqual(b.status, 'forfeited', `round ${round}`);
      assert.equal(b.forfeited_by, null, `round ${round}`);
    } else {
      outcomes.add('forfeit');
      assert.equal(res.status, 409, `round ${round}`);
      assert.match(res.html, /This battle is over\./);
      assert.equal(bobLive.length, 0, `round ${round}`);
      assert.equal(b.status, 'forfeited', `round ${round}`);
      assert.equal(b.forfeited_by, ids.Bob, `round ${round}`);
    }
  }
  assert.deepEqual([...outcomes].sort(), ['forfeit', 'video']); // both orders were tried
});

// 50
test('race: a pick and the no-pick replacement at score_due_at: the pick counts or the judge is replaced, never both; never finalized on fewer than 3', async () => {
  for (const n of ['J1', 'J2', 'J3', 'J4']) await addUser(n, { judge: true });
  const j1 = await as('J1');
  const outcomes = new Set();
  for (let round = 0; round < 4; round += 1) {
    await clearBattles(pool);
    const scoreDue = new Date(Date.now() + 60 * 1000);
    const id = await accepted({ status: 'judging', judgingDue: new Date(Date.now() + D) });
    await video(id, 'Alice', { locked: new Date() });
    await video(id, 'Bob', { locked: new Date() });
    const a = await assign(id, 'J1', { scoreDue });
    await assign(id, 'J2', { status: 'scored', scoreDue: new Date(Date.now() + D) });
    await assign(id, 'J3', { status: 'scored', scoreDue: new Date(Date.now() + D) });
    const [res] = await racing(id, [
      () => first(round, true).then(() => j1.post(`/judging/${a.id}/judge`, {
        _csrf: j1.token, pick: 'opponent', reason_text: 'my pick', reason_video_url: '',
      })),
      () => first(round, false).then(() => worker.replaceLateJudges({ now: scoreDue, log: silent })),
    ]);
    const b = await battle(id);
    const mine = await assignment(a.id);
    const { rows: picks } = await pool.query(
      'SELECT j.* FROM judgments j JOIN judge_assignments x ON x.id = j.assignment_id WHERE x.battle_id = $1', [id],
    );
    if (res.status === 303) {
      outcomes.add('pick');
      assert.equal(mine.status, 'scored', `round ${round}`);
      assert.equal(b.status, 'finalized', `round ${round}`);
      assert.equal(picks.length, 3, `round ${round}`);
      const { rows: extra } = await pool.query('SELECT 1 FROM judge_assignments WHERE battle_id = $1 AND judge_user_id = $2', [id, ids.J4]);
      assert.equal(extra.length, 0, `round ${round}`);
    } else {
      outcomes.add('replaced');
      assert.equal(res.status, 409, `round ${round}`);
      assert.match(res.html, /You are no longer on this panel\./);
      assert.equal(mine.status, 'replaced', `round ${round}`);
      assert.notEqual(b.status, 'finalized', `round ${round}`);
      assert.equal(b.status, 'awaiting_panel', `round ${round}`);
      assert.equal(picks.length, 2, `round ${round}`);
    }
  }
  assert.deepEqual([...outcomes].sort(), ['pick', 'replaced']); // both orders were tried
});

// --- Slice 2d: rating displays on S-B2 (Matt, Nov 30, 2026; 05-screen-inventory) ---
// "Rating at stake" shows each player their own pair (+ on a win, - on a
// loss) on ELO battles while proposed and in play, from current ratings, with
// a hint. Once there is a result the Outcome card (finalize) or the Result
// card (forfeit) shows the player's own line: "Rating +N (old → new)". Just
// for fun, voids and judges get none.
const judgingLib = require('../lib/judging');

const STAKE_HINT = 'Based on current ratings. The final change uses the ratings when the result is in.';
const setElo = (name, r) => pool.query('UPDATE users SET elo_rating = $2 WHERE id = $1', [ids[name], r]);
const page = async (name, id) => (await (await as(name)).get(`/callouts/${id}`)).html;
const up = (n) => new RegExp(`<span class="elo-delta elo-delta--up">\\+${n}</span>`);
const down = (n) => new RegExp(`<span class="elo-delta elo-delta--down">(&minus;|−)${n}</span>`);
const line = (sign, n, from, to) => new RegExp(
  `Rating <span class="elo-delta elo-delta--${sign === '+' ? 'up' : 'down'}">${sign === '+' ? '\\+' : '(&minus;|−)'}${n}</span> \\(${from} (&rarr;|→) ${to}\\)`,
);
const anyLine = /Rating <span class="elo-delta/;

async function eloCallout(scoring = 'elo') {
  const { rows: [b] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days, elo_band_ok)
     VALUES ('single', $3, 'official', $1, $2, $1, 5, $4) RETURNING id`,
    [ids.Alice, ids.Bob, scoring, scoring === 'elo' ? true : null],
  );
  return b.id;
}
// An accepted battle, ELO or fun, in submissions_open.
async function inPlay(scoring = 'elo', acceptedAt = new Date()) {
  const id = await accepted({ acceptedAt, status: 'submissions_open' });
  await pool.query('UPDATE battles SET scoring = $2, elo_band_ok = $3 WHERE id = $1', [id, scoring, scoring === 'elo' ? true : null]);
  return id;
}
// Finalized through the real path: both videos locked, two judges picked, the third picks.
async function finalizedBattle(scoring = 'elo') {
  for (const j of ['Jay', 'Kay', 'Lee']) {
    const { rowCount } = await pool.query('SELECT 1 FROM users WHERE username = $1', [j]);
    if (!rowCount) await addUser(j, { judge: true });
  }
  const id = await inPlay(scoring);
  const now = new Date();
  await video(id, 'Alice', { locked: now });
  await video(id, 'Bob', { locked: now });
  await assign(id, 'Jay', { status: 'scored', scoreDue: new Date(Date.now() + 5 * D) });
  await assign(id, 'Kay', { status: 'scored', scoreDue: new Date(Date.now() + 5 * D) });
  const last = await assign(id, 'Lee', { status: 'accepted', scoreDue: new Date(Date.now() + 5 * D) });
  await pool.query("UPDATE battles SET status = 'judging', judging_due_at = now() + interval '5 days' WHERE id = $1", [id]);
  assert.equal(await judgingLib.submit(last.id, ids.Lee, { pick: 'challenger', reasonText: 'final', video: null }), 'done');
  assert.equal((await battle(id)).status, 'finalized');
  return { id, last };
}

// 35
test('S-B2: a proposed ELO call out shows each player their own rating at stake', async () => {
  await setElo('Alice', 1200);
  const id = await eloCallout();
  const bob = await page('Bob', id); // 1000 vs 1200
  assert.match(bob, /Rating at stake/);
  assert.match(bob, up(24));
  assert.match(bob, down(8));
  const alice = await page('Alice', id); // 1200 vs 1000
  assert.match(alice, /Rating at stake/);
  assert.match(alice, up(8));
  assert.match(alice, down(24));
  assert.ok(bob.includes(STAKE_HINT));
});

// 36
test('S-B2: no rating at stake on a Just for fun call out or battle', async () => {
  assert.doesNotMatch(await page('Bob', await eloCallout('fun')), /Rating at stake/);
  assert.doesNotMatch(await page('Alice', await inPlay('fun')), /Rating at stake/);
});

// 37
test('S-B2: the stake and its hint show while the ELO battle is in play, from current ratings', async () => {
  const id = await inPlay('elo');
  let html = await page('Alice', id);
  assert.match(html, /Rating at stake/);
  assert.match(html, up(16));
  assert.match(html, down(16));
  assert.ok(html.includes(STAKE_HINT));
  await setElo('Bob', 1200);
  html = await page('Alice', id);
  assert.match(html, up(24));
  assert.match(html, down(8));
});

// 38
test('S-B2: after finalize the Outcome card shows each player their own rating line; the stake is gone', async () => {
  const { id } = await finalizedBattle('elo');
  const alice = await page('Alice', id);
  assert.match(alice, /Judging outcome/);
  assert.match(alice, line('+', 16, 1000, 1016));
  assert.doesNotMatch(alice, line('-', 16, 1000, 984));
  assert.doesNotMatch(alice, /Rating at stake/);
  const bob = await page('Bob', id);
  assert.match(bob, line('-', 16, 1000, 984));
  assert.doesNotMatch(bob, line('+', 16, 1000, 1016));
  assert.doesNotMatch(bob, /Rating at stake/);
});

// 39
test('S-B2 and S-J2: no rating line on a Just for fun outcome, and none for a panel judge', async () => {
  const fun = await finalizedBattle('fun');
  assert.doesNotMatch(await page('Alice', fun.id), anyLine);
  const rated = await finalizedBattle('elo');
  const judge = await (await as('Lee')).get(`/judging/${rated.last.id}`);
  assert.equal(judge.status, 200);
  assert.match(judge.html, /Judging outcome/);
  assert.doesNotMatch(judge.html, anyLine);
  assert.doesNotMatch(judge.html, /Rating at stake/);
});

// 40
test('S-B2: an ELO forfeit\'s Result card shows the rating line; a void shows none', async () => {
  const f = await inPlay('elo', new Date(Date.now() - 6 * D));
  await video(f, 'Bob'); // Alice misses the due date
  const v = await inPlay('elo', new Date(Date.now() - 6 * D));
  await worker.closeSubmissions({ now: new Date(), log: silent });
  assert.equal((await battle(f)).status, 'forfeited');
  assert.equal((await battle(v)).status, 'voided');
  const alice = await page('Alice', f);
  assert.match(alice, /wins by forfeit/);
  assert.match(alice, line('-', 16, 1000, 984));
  assert.match(await page('Bob', f), line('+', 16, 1000, 1016));
  const voided = await page('Alice', v);
  assert.match(voided, /The battle is void/);
  assert.doesNotMatch(voided, anyLine);
  assert.doesNotMatch(voided, /Rating at stake/);
});
