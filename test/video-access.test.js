// F-C3, F-C4 who may see a battle's videos (slice judge-video-access). Rules
// (Matt, Dec 22, 2026):
// - judges: only a seat that is accepted or scored, with
//   judge.judgment.submit, once both videos are locked, while the battle is in
//   play or finalized. Never drawn, declined, recused or replaced, and never
//   after a forfeit. Both lists are allow-lists: a new status is denied;
// - players: their own always, the opponent's once both are in or the due date
//   passes; staff, other members and visitors never.
// A refused judge gets their own S-J2 page (200) with a notice, no video.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, HOST } = require('../index');
const { pool } = require('../db');
const youtube = require('../lib/youtube');
const judging = require('../lib/judging');
const { hashPassword } = require('../lib/passwords');
const { encryptDob, parseKey } = require('../lib/dob-crypto');
const { Browser, listen } = require('./helpers/http');
const { clearBattles } = require('./helpers/db');

const PASSWORD = 'a long passphrase';
const H = 3600 * 1000;
const realCheck = youtube.checkVideo;
const REVIEW = 'https://www.youtube.com/watch?v=reviewvideo';
const VIDEO = {
  Alice: { id: 'alicevideo1', title: 'Alice secret title', thumb: 'https://i.ytimg.com/vi/alicevideo1/hq.jpg' },
  Bob: { id: 'bobsvideo22', title: 'Bob secret title', thumb: 'https://i.ytimg.com/vi/bobsvideo22/hq.jpg' },
};
const ids = {};
let server;
let base;
let hash;
let duringCheck; // runs while "YouTube" is being asked

before(async () => {
  ({ server, base } = await listen(app, HOST));
  hash = await hashPassword(PASSWORD);
  youtube.checkVideo = async (id) => {
    if (duringCheck) await duringCheck();
    return { ok: true, title: `Run ${id}`, thumbnail: null };
  };
});
beforeEach(async () => {
  duringCheck = null;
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

async function addUser(username, role = null) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, dob_encrypted, age_gate_passed, terms_accepted_at,
                        status, email_verified_at)
     VALUES ($1, $2, $3, $4, true, now(), 'active', now()) RETURNING id`,
    [username, `${username.toLowerCase()}@example.com`, hash, encryptDob('2000-01-01', parseKey(process.env.DOB_ENC_KEY))],
  );
  ids[username] = u.id;
  if (role) {
    const { rowCount } = await pool.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = $2', [u.id, role]);
    assert.equal(rowCount, 1, `role ${role}`);
  }
}
async function as(username) {
  const b = new Browser(base);
  const token = await b.csrfFrom('/login');
  const r = await b.post('/login', { identifier: username, password: PASSWORD, _csrf: token });
  assert.equal(r.status, 303, `login ${username}`);
  b.token = await b.csrfFrom('/dashboard');
  return b;
}

// An accepted 1v1 with the named players' videos in; two videos are locked.
async function makeBattle(status, { videos = ['Alice', 'Bob'], acceptedAt = new Date() } = {}) {
  const { rows: [b] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          status, accepted_at, submissions_due_at)
     VALUES ('single', 'fun', 'official', $1, $2, $1, 5, 'awaiting_panel', $3, $3::timestamptz + interval '120 hours') RETURNING id`,
    [ids.Alice, ids.Bob, acceptedAt],
  );
  const { rows: [slot] } = await pool.query(
    'INSERT INTO battle_slots (battle_id, position, challenger_user_id, opponent_user_id) VALUES ($1, 1, $2, $3) RETURNING id',
    [b.id, ids.Alice, ids.Bob],
  );
  for (const name of videos) {
    const v = VIDEO[name];
    await pool.query(
      `INSERT INTO submissions (slot_id, user_id, youtube_url, video_id, title_snapshot, thumbnail_snapshot, locked_at)
       VALUES ($1, $2, 'https://www.youtube.com/watch?v=' || $3, $3, $4, $5, $6)`,
      [slot.id, ids[name], v.id, v.title, v.thumb, videos.length === 2 ? new Date() : null],
    );
  }
  await setStatus(b.id, status);
  return b.id;
}
const SET = {
  awaiting_panel: '',
  submissions_open: '',
  judging: ", judging_due_at = now() + interval '5 days'",
  finalized: ", result = 'challenger', finalized_at = now()",
  forfeited: ", result = 'challenger', finalized_at = now(), forfeited_by = opponent_user_id, forfeit_reason = 'explicit'",
};
const setStatus = (id, status) => pool.query(`UPDATE battles SET status = $2${SET[status]} WHERE id = $1`, [id, status]);

async function seat(battleId, name, status) {
  const { rows: [a] } = await pool.query(
    `INSERT INTO judge_assignments (battle_id, judge_user_id, status, drawn_at, respond_by, responded_at, recused_at, replaced_at, replaced_reason)
     VALUES ($1, $2, $3::judge_assignment_status, now(), now() + interval '48 hours',
             CASE WHEN $3::text <> 'drawn' THEN now() END, CASE WHEN $3::text = 'recused' THEN now() END,
             CASE WHEN $3::text = 'replaced' THEN now() END, CASE WHEN $3::text = 'replaced' THEN 'no_pick' END) RETURNING id`,
    [battleId, ids[name], status],
  );
  if (status === 'scored') {
    await pool.query(
      `INSERT INTO judgments (assignment_id, slot_id, pick, reason_text)
       SELECT $1, id, 'challenger', 'because' FROM battle_slots WHERE battle_id = $2`, [a.id, battleId],
    );
  }
  return a.id;
}

const hasVideo = (html, name) => Object.values(VIDEO[name]).every((s) => html.includes(s));
function assertHidden(html, names, label) {
  for (const n of names) {
    for (const [what, s] of Object.entries(VIDEO[n])) assert.ok(!html.includes(s), `${label}: ${n}'s ${what} is on the page`);
  }
}
const assertNone = (html, label) => assertHidden(html, ['Alice', 'Bob'], label);
const assertBoth = (html, label) => { for (const n of ['Alice', 'Bob']) assert.ok(hasVideo(html, n), `${label}: ${n}'s video is missing`); };

// --- Judges: denied ---

for (const status of ['declined', 'recused', 'replaced']) {
  test(`judge ${status}: no videos in play, finalized or forfeited; the page says why`, async () => {
    await addUser('Jo', 'judge');
    const id = await makeBattle('awaiting_panel');
    const a = await seat(id, 'Jo', status);
    const jo = await as('Jo');
    for (const s of ['awaiting_panel', 'judging', 'finalized', 'forfeited']) {
      await setStatusClean(id, s);
      const r = await jo.get(`/judging/${a}`);
      assert.equal(r.status, 200, s);
      assertNone(r.html, `${status}, ${s}`);
      if (s === 'awaiting_panel' || s === 'judging') assert.match(r.html, /You are no longer on this panel\./);
    }
  });
}
// Moves a battle to any status, clearing what an earlier status set.
async function setStatusClean(id, status) {
  await pool.query(
    `UPDATE battles SET status = 'awaiting_panel', result = NULL, finalized_at = NULL, forfeited_by = NULL, forfeit_reason = NULL WHERE id = $1`, [id],
  );
  await setStatus(id, status);
}

test('judge declined, recused or replaced: after finalize the outcome shows, without the videos', async () => {
  for (const n of ['Jo', 'Kai', 'Lee', 'Max', 'Ned', 'Oz']) await addUser(n, 'judge');
  const id = await makeBattle('judging');
  for (const n of ['Jo', 'Kai', 'Lee']) await seat(id, n, 'scored');
  await setStatus(id, 'finalized');
  await pool.query('UPDATE judgments SET reasons_public_at = now()');
  for (const [n, status] of [['Max', 'declined'], ['Ned', 'recused'], ['Oz', 'replaced']]) {
    const a = await seat(id, n, status);
    const r = await (await as(n)).get(`/judging/${a}`);
    assert.equal(r.status, 200, status);
    assert.match(r.html, /Judging outcome/, status);
    assertNone(r.html, status);
  }
});

test('judge drawn: no videos until they accept, even with both in; none after a forfeit', async () => {
  await addUser('Jo', 'judge');
  const id = await makeBattle('awaiting_panel');
  const a = await seat(id, 'Jo', 'drawn');
  const jo = await as('Jo');
  const before1 = await jo.get(`/judging/${a}`);
  assert.equal(before1.status, 200);
  assertNone(before1.html, 'drawn');
  assert.match(before1.html, /Accept the judge request first\./);
  assert.equal((await jo.post(`/judging/${a}/accept`, { _csrf: jo.token })).status, 303);
  assertBoth((await jo.get(`/judging/${a}`)).html, 'accepted');
  await pool.query("UPDATE judge_assignments SET status = 'drawn', responded_at = NULL WHERE id = $1", [a]);
  await setStatus(id, 'forfeited');
  assertNone((await jo.get(`/judging/${a}`)).html, 'drawn, forfeited');
});

test('judge accepted or scored: no videos after a player forfeits', async () => {
  await addUser('Jo', 'judge');
  await addUser('Kai', 'judge');
  const id = await makeBattle('judging');
  const seats = { Jo: await seat(id, 'Jo', 'accepted'), Kai: await seat(id, 'Kai', 'scored') };
  await setStatus(id, 'forfeited');
  for (const [n, a] of Object.entries(seats)) {
    const r = await (await as(n)).get(`/judging/${a}`);
    assert.equal(r.status, 200, n);
    assertNone(r.html, n);
  }
});

test('judge revoked while seated: no videos, in play or finalized, accepted or scored', async () => {
  await addUser('Jo', 'judge');
  await addUser('Kai', 'judge');
  const id = await makeBattle('judging');
  const seats = { Jo: await seat(id, 'Jo', 'accepted'), Kai: await seat(id, 'Kai', 'scored') };
  await pool.query('DELETE FROM user_roles');
  for (const [n, a] of Object.entries(seats)) {
    const b = await as(n);
    for (const s of ['judging', 'finalized']) {
      await setStatusClean(id, s);
      const r = await b.get(`/judging/${a}`);
      assert.equal(r.status, 200, `${n} ${s}`);
      assertNone(r.html, `${n} ${s}`);
    }
  }
});

test('check-link and judge POSTs: declined, recused, replaced, drawn and revoked judges are refused with no video in any response', async () => {
  const id = await makeBattle('judging');
  const cases = [['Jo', 'declined', 409], ['Kai', 'recused', 409], ['Lee', 'replaced', 409], ['Max', 'drawn', 409], ['Ned', 'accepted', 403]];
  for (const [n, status, code] of cases) {
    await addUser(n, 'judge');
    const a = await seat(id, n, status);
    if (code === 403) await pool.query('DELETE FROM user_roles WHERE user_id = $1', [ids[n]]);
    const b = await as(n);
    const forms = [
      { pick: 'challenger', reason_text: 'x', reason_video_url: REVIEW }, // a good form
      { reason_text: '', reason_video_url: 'not a link' }, // one that would redraw the page
      { reason_text: '', reason_video_url: '' },
    ];
    for (const action of ['check-link', 'judge']) {
      for (const form of forms) {
        const r = await b.post(`/judging/${a}/${action}`, { ...form, _csrf: b.token });
        assert.equal(r.status, code, `${status} ${action}`);
        assertNone(r.html, `${status} ${action}`);
      }
    }
  }
  assert.equal((await pool.query('SELECT 1 FROM judgments')).rowCount, 0);
});

for (const [what, sql] of [
  ['replaced', "UPDATE judge_assignments SET status = 'replaced', replaced_at = now(), replaced_reason = 'no_pick' WHERE judge_user_id = $1"],
  ['revoked', 'DELETE FROM user_roles WHERE user_id = $1'],
]) {
  test(`judge ${what} while YouTube is being asked: the redrawn page has no videos`, async () => {
    await addUser('Jo', 'judge');
    const id = await makeBattle('judging');
    const a = await seat(id, 'Jo', 'accepted');
    const jo = await as('Jo');
    duringCheck = () => pool.query(sql, [ids.Jo]);
    const r = await jo.post(`/judging/${a}/check-link`, { pick: 'challenger', reason_text: 'x', reason_video_url: REVIEW, _csrf: jo.token });
    assertNone(r.html, what);
    assert.doesNotMatch(r.html, /Submit judgment/);
  });
}

test('the judge video rule is an allow-list, so any status not named is denied', () => {
  assert.deepEqual(judging.WATCH_SEATS, ['accepted', 'scored']);
  assert.deepEqual(judging.WATCH_BATTLES, ['awaiting_panel', 'submissions_open', 'judging', 'finalized']);
});

// --- Judges: allowed ---

test('judge accepted: nothing before both videos are in, then both, in judging and after a co-judge recuses', async () => {
  await addUser('Jo', 'judge');
  const early = await makeBattle('submissions_open', { videos: ['Alice'] });
  const e = await seat(early, 'Jo', 'accepted');
  const jo = await as('Jo');
  const r = await jo.get(`/judging/${e}`);
  assert.equal(r.status, 200);
  assertNone(r.html, 'one video in');
  assert.match(r.html, /Judging opens once both videos are in\./);
  const id = await makeBattle('judging');
  const a = await seat(id, 'Jo', 'accepted');
  assertBoth((await jo.get(`/judging/${a}`)).html, 'judging');
  await setStatus(id, 'awaiting_panel');
  assertBoth((await jo.get(`/judging/${a}`)).html, 'awaiting_panel');
  // The redraws keep them too.
  const good = { pick: 'challenger', reason_text: 'x', reason_video_url: REVIEW, _csrf: jo.token };
  assertBoth((await jo.post(`/judging/${a}/check-link`, good)).html, 'check-link');
  const bad = await jo.post(`/judging/${a}/judge`, { ...good, pick: '' });
  assert.equal(bad.status, 400);
  assertBoth(bad.html, 'judge, 400');
});

test('judge scored: both videos in judging and after finalize', async () => {
  await addUser('Jo', 'judge');
  const id = await makeBattle('judging');
  const a = await seat(id, 'Jo', 'scored');
  const jo = await as('Jo');
  assertBoth((await jo.get(`/judging/${a}`)).html, 'judging');
  await setStatus(id, 'finalized');
  assertBoth((await jo.get(`/judging/${a}`)).html, 'finalized');
});

// --- Players, staff, members, visitors ---

test('players: their own always; the opponent\'s once both are in, in every later status', async () => {
  const id = await makeBattle('awaiting_panel');
  for (const n of ['Alice', 'Bob']) {
    const b = await as(n);
    for (const s of ['awaiting_panel', 'judging', 'finalized', 'forfeited']) {
      await setStatusClean(id, s);
      for (const p of [`/callouts/${id}`, `/battles/${id}/video`]) assertBoth((await b.get(p)).html, `${n} ${s} ${p}`);
    }
  }
});

test('players: one video in stays hidden from the opponent until the due date, also after an early forfeit', async () => {
  const id = await makeBattle('awaiting_panel', { videos: ['Alice'] });
  const [alice, bob] = [await as('Alice'), await as('Bob')];
  const pages = [`/callouts/${id}`, `/battles/${id}/video`];
  for (const s of ['awaiting_panel', 'forfeited']) {
    await setStatusClean(id, s);
    for (const p of pages) {
      assert.ok(hasVideo((await alice.get(p)).html, 'Alice'), `${s} ${p}`);
      assertHidden((await bob.get(p)).html, ['Alice'], `${s} ${p}`);
    }
  }
  const at = new Date(Date.now() - 121 * H);
  await pool.query("UPDATE battles SET accepted_at = $2::timestamptz, submissions_due_at = $2::timestamptz + interval '120 hours' WHERE id = $1", [id, at]);
  for (const p of pages) assert.ok(hasVideo((await bob.get(p)).html, 'Alice'), `past due ${p}`);
});

test('admin, moderator, another judge and another member: 404 on every page with videos, in play and after', async () => {
  await addUser('Jo', 'judge');
  const id = await makeBattle('judging');
  const a = await seat(id, 'Jo', 'accepted');
  for (const [n, role] of [['Ada', 'admin'], ['Mo', 'moderator'], ['Kai', 'judge'], ['Carol', null]]) {
    await addUser(n, role);
    const b = await as(n);
    for (const s of ['judging', 'finalized', 'forfeited']) {
      await setStatusClean(id, s);
      for (const p of [`/judging/${a}`, `/callouts/${id}`, `/battles/${id}/video`]) {
        const r = await b.get(p);
        assert.equal(r.status, 404, `${n} ${s} ${p}`);
        assertNone(r.html, `${n} ${s} ${p}`);
      }
    }
  }
});

test('logged out, and a judge or player banned mid-session: sent to log in', async () => {
  await addUser('Jo', 'judge');
  const id = await makeBattle('judging');
  const a = await seat(id, 'Jo', 'accepted');
  const [jo, alice] = [await as('Jo'), await as('Alice')];
  await pool.query("UPDATE users SET status = 'banned' WHERE username IN ('Jo', 'Alice')");
  for (const [b, p] of [[jo, `/judging/${a}`], [alice, `/callouts/${id}`], [alice, `/battles/${id}/video`],
    ...[`/judging/${a}`, `/callouts/${id}`, `/battles/${id}/video`].map((x) => [new Browser(base), x])]) {
    const r = await b.get(p);
    assert.equal(r.status, 302, p);
    assert.equal(r.location, '/login', p);
    assertNone(r.html, p);
  }
});
