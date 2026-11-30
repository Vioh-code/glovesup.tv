// Slice 2d (ELO): ratings move at finalize and at a missed-due-date forfeit,
// for scoring = 'elo' only, in the same transaction (Matt, Nov 30, 2026):
// - the ratings used are the ones at the moment of the result (row locks on
//   both users, taken in id order), never a snapshot from accept;
// - a forfeit uses the normal formula: the side that forfeited scores 0;
// - Just for fun and voids add no rows; a banned player still moves;
// - a battle moves each rating once, backed by the elo_ledger_one_result
//   index: a second attempt throws and rolls the whole transaction back;
// - two battles for the same player finishing at once both count (no lost
//   update), and every ledger row chains to the one before.
const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../db');
const worker = require('../lib/worker');
const panel = require('../lib/panel');
const judging = require('../lib/judging');
const elo = require('../lib/elo');
const { clearBattles } = require('./helpers/db');

const H = 3600 * 1000;
const D = 24 * H;
const ids = {};
let vidSeq = 0;
const silent = worker.makeLog({ out: () => {}, err: () => {} });

beforeEach(async () => {
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  for (const n of ['alice', 'bob', 'carol']) await user(n);
  for (const n of ['j1', 'j2', 'j3']) await user(n, { judge: true });
});
after(async () => {
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  await pool.end();
});

async function user(name, { judge = false, rating = 1000 } = {}) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, dob_encrypted, age_gate_passed, terms_accepted_at, status,
                        email_verified_at, elo_rating)
     VALUES ($1, $2, 'x', '\\x00', true, now(), 'active', now(), $3) RETURNING id`,
    [name, `${name}@example.com`, rating],
  );
  ids[name] = u.id;
  if (judge) await pool.query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = 'judge'", [u.id]);
  return u.id;
}
const setRating = (name, r) => pool.query('UPDATE users SET elo_rating = $2 WHERE id = $1', [ids[name], r]);
const rating = async (name) => (await pool.query('SELECT elo_rating FROM users WHERE id = $1', [ids[name]])).rows[0].elo_rating;
const battle = async (id) => (await pool.query('SELECT * FROM battles WHERE id = $1', [id])).rows[0];
const slot = async (id) => (await pool.query('SELECT * FROM battle_slots WHERE battle_id = $1', [id])).rows[0];
const ledger = async (battleId) => (await pool.query(
  `SELECT l.*, u.username FROM elo_ledger l JOIN users u ON u.id = l.subject_id
   WHERE l.battle_id = $1 ORDER BY u.username`, [battleId],
)).rows;
const allRows = async () => (await pool.query('SELECT * FROM elo_ledger ORDER BY created_at')).rows;

// An accepted 1v1 with its slot. `ago`: how long ago it was accepted (due 5 days after).
async function accepted(ch, op, { scoring = 'elo', status = 'submissions_open', ago = 0 } = {}) {
  const acceptedAt = new Date(Date.now() - ago);
  const { rows: [b] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          elo_band_ok, status, accepted_at, submissions_due_at)
     VALUES ('single', $3, 'official', $1, $2, $1, 5, $4, 'submissions_open', $5, $5::timestamptz + interval '120 hours')
     RETURNING id`,
    [ids[ch], ids[op], scoring, scoring === 'elo' ? true : null, acceptedAt],
  );
  await pool.query(
    'INSERT INTO battle_slots (battle_id, position, challenger_user_id, opponent_user_id) VALUES ($1, 1, $2, $3)',
    [b.id, ids[ch], ids[op]],
  );
  if (status !== 'submissions_open') {
    await pool.query(
      `UPDATE battles SET status = $2::battle_status,
              judging_due_at = CASE WHEN $2::battle_status = 'judging' THEN now() + interval '5 days' END
       WHERE id = $1`, [b.id, status],
    );
  }
  return b.id;
}
async function video(battleId, name, locked = null) {
  vidSeq += 1;
  const vid = `e${String(vidSeq).padStart(10, '0')}`;
  await pool.query(
    `INSERT INTO submissions (slot_id, user_id, youtube_url, video_id, title_snapshot, status, locked_at)
     SELECT s.id, $2, 'https://www.youtube.com/watch?v=' || $3, $3, 'Saved', 'submitted', $4
     FROM battle_slots s WHERE s.battle_id = $1`,
    [battleId, ids[name], vid, locked],
  );
}
// An ELO (or fun) battle in judging: both videos locked, j1 and j2 have
// picked, j3 has accepted and not picked yet. Returns { id, last }.
async function judgingBattle(ch, op, { scoring = 'elo', picks = ['challenger', 'challenger'], ago = 0 } = {}) {
  const id = await accepted(ch, op, { scoring, status: 'judging', ago });
  const lockedAt = new Date();
  await video(id, ch, lockedAt);
  await video(id, op, lockedAt);
  let last = null;
  for (const [i, j] of ['j1', 'j2', 'j3'].entries()) {
    const scored = i < 2;
    const { rows: [a] } = await pool.query(
      `INSERT INTO judge_assignments (battle_id, judge_user_id, status, drawn_at, respond_by, responded_at, score_due_at)
       VALUES ($1, $2, $3, now(), now() + interval '48 hours', now(), now() + interval '5 days') RETURNING *`,
      [id, ids[j], scored ? 'scored' : 'accepted'],
    );
    if (scored) {
      await pool.query(
        `INSERT INTO judgments (assignment_id, slot_id, pick, reason_text)
         SELECT $1, s.id, $3, 'reason' FROM battle_slots s WHERE s.battle_id = $2`, [a.id, id, picks[i]],
      );
    } else last = a;
  }
  return { id, last };
}
const lastPick = (last, pick = 'challenger') => judging.submit(last.id, last.judge_user_id, { pick, reasonText: 'final', video: null });

// A battle past its due date with only `inName`'s video in (or none).
async function pastDue(ch, op, { scoring = 'elo', inName = null } = {}) {
  const id = await accepted(ch, op, { scoring, ago: 6 * D });
  if (inName) await video(id, inName);
  return id;
}
const close = () => worker.closeSubmissions({ now: new Date(), log: silent });

// Every ledger row chains to the subject's previous row, and the cached rating
// is the latest rating_after (or 1000 with no rows). `start`: ratings a test
// set by hand, by username, before any row.
async function assertInvariant(start = {}) {
  const rows = await allRows();
  const { rows: users } = await pool.query('SELECT id, username, elo_rating FROM users');
  for (const u of users) {
    const mine = rows.filter((r) => r.subject_type === 'user' && r.subject_id === u.id);
    let prev = start[u.username] ?? 1000;
    for (const r of mine) {
      assert.equal(r.rating_before, prev, `${u.username} chain`);
      assert.equal(r.rating_after - r.rating_before, r.delta, `${u.username} delta`);
      prev = r.rating_after;
    }
    assert.equal(u.elo_rating, prev, `${u.username} cached rating`);
  }
}

// 18
test('finalize on an ELO battle writes two result rows, moves both ratings and is zero-sum', async () => {
  const { id, last } = await judgingBattle('alice', 'bob');
  assert.equal(await lastPick(last), 'done');
  assert.equal((await battle(id)).status, 'finalized');
  const rows = await ledger(id);
  assert.equal(rows.length, 2);
  const [a, b] = rows;
  assert.deepEqual([a.username, a.rating_before, a.rating_after, a.delta], ['alice', 1000, 1016, 16]);
  assert.deepEqual([b.username, b.rating_before, b.rating_after, b.delta], ['bob', 1000, 984, -16]);
  for (const r of rows) {
    assert.equal(r.reason, 'result');
    assert.equal(r.k_factor, 32);
    assert.equal(r.created_by, null);
    assert.equal(r.subject_type, 'user');
  }
  assert.equal(a.delta + b.delta, 0);
  assert.equal(await rating('alice'), 1016);
  assert.equal(await rating('bob'), 984);
  for (const j of ['j1', 'j2', 'j3']) assert.equal(await rating(j), 1000, j);
});

// 19
test('finalize on a Just for fun battle writes no rows and moves nobody', async () => {
  const { id, last } = await judgingBattle('alice', 'bob', { scoring: 'fun' });
  assert.equal(await lastPick(last), 'done');
  assert.equal((await battle(id)).status, 'finalized');
  assert.equal((await ledger(id)).length, 0);
  assert.equal(await rating('alice'), 1000);
  assert.equal(await rating('bob'), 1000);
});

// 20
test('finalize uses the ratings at finalize, not at accept', async () => {
  const { id, last } = await judgingBattle('alice', 'bob', { picks: ['opponent', 'opponent'] });
  await setRating('alice', 1200); // moved by another battle after this one was accepted
  await lastPick(last, 'opponent');
  const [a, b] = await ledger(id);
  assert.deepEqual([a.rating_before, a.delta, b.rating_before, b.delta], [1200, -24, 1000, 24]);
  assert.equal(await rating('alice'), 1176);
  assert.equal(await rating('bob'), 1024);
});

// 21
test('a missed-due-date forfeit on an ELO battle writes two forfeit rows; the side that forfeited loses by the normal formula', async () => {
  await setRating('alice', 1200);
  const id = await pastDue('alice', 'bob', { inName: 'bob' }); // alice missed it
  assert.equal((await close()).forfeited, 1);
  const b = await battle(id);
  assert.equal(b.status, 'forfeited');
  assert.equal(b.forfeited_by, ids.alice);
  const [a, o] = await ledger(id);
  assert.deepEqual([a.username, a.rating_before, a.rating_after, a.reason], ['alice', 1200, 1176, 'forfeit']);
  assert.deepEqual([o.username, o.rating_before, o.rating_after, o.reason], ['bob', 1000, 1024, 'forfeit']);
  assert.equal(a.k_factor, 32);
  assert.equal(await rating('alice'), 1176);
  assert.equal(await rating('bob'), 1024);
});

// 22
test('a Just for fun forfeit and an ELO void write no rows', async () => {
  const fun = await pastDue('alice', 'bob', { scoring: 'fun', inName: 'alice' });
  const voided = await pastDue('alice', 'carol');
  const out = await close();
  assert.equal(out.forfeited, 1);
  assert.equal(out.voided, 1);
  assert.equal((await battle(fun)).status, 'forfeited');
  assert.equal((await battle(voided)).status, 'voided');
  assert.equal((await allRows()).length, 0);
  for (const n of ['alice', 'bob', 'carol']) assert.equal(await rating(n), 1000, n);
});

// 23
test('idempotency: applying a battle\'s result a second time is refused and moves nothing', async () => {
  const { id, last } = await judgingBattle('alice', 'bob');
  await lastPick(last);
  await assert.rejects(panel.withBattle(id, (client) => elo.applyResult(client, id, 'result')));
  await assert.rejects(panel.withBattle(id, (client) => elo.applyResult(client, id, 'forfeit')));
  assert.equal((await ledger(id)).length, 2);
  assert.equal(await rating('alice'), 1016);
  assert.equal(await rating('bob'), 984);
});

// 24
test('idempotency: finalize on a finalized battle and a second worker run over a forfeit add nothing', async () => {
  const { id, last } = await judgingBattle('alice', 'bob');
  await lastPick(last);
  assert.equal(await panel.withBattle(id, (client) => judging.finalize(client, id)), false);
  assert.notEqual(await lastPick(last), 'done'); // the judgment is locked
  const f = await pastDue('alice', 'carol', { inName: 'carol' });
  await close();
  const second = await close();
  assert.equal(second.forfeited, 0);
  assert.equal(second.errors, 0);
  assert.equal((await ledger(id)).length, 2);
  assert.equal((await ledger(f)).length, 2);
  assert.equal((await allRows()).length, 4);
  await assertInvariant();
});

// 25
test('idempotency is backed by the database: a row already there makes finalize fail and roll back completely', async () => {
  const { id, last } = await judgingBattle('alice', 'bob');
  await pool.query(
    `INSERT INTO elo_ledger (subject_type, subject_id, battle_id, rating_before, rating_after, delta, k_factor, reason)
     VALUES ('user', $1, $2, 1000, 1000, 0, 32, 'result')`, [ids.alice, id],
  );
  await assert.rejects(lastPick(last));
  const b = await battle(id);
  assert.equal(b.status, 'judging');
  assert.equal(b.result, null);
  assert.equal((await slot(id)).result, null);
  const { rows: [a] } = await pool.query('SELECT status FROM judge_assignments WHERE id = $1', [last.id]);
  assert.equal(a.status, 'accepted');
  assert.equal((await ledger(id)).length, 1);
  assert.equal(await rating('alice'), 1000);
  assert.equal(await rating('bob'), 1000);
});

// 26
test('concurrency: two ELO battles for the same player finalizing at the same moment both count (no lost update)', async () => {
  await setRating('carol', 1200);
  const one = await judgingBattle('alice', 'bob');
  const two = await judgingBattle('alice', 'carol');
  // Hold alice's row so both final picks reach their transactions, then let go.
  const holder = await pool.connect();
  let results;
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [ids.alice]);
    const pending = Promise.all([lastPick(one.last), lastPick(two.last)]);
    await new Promise((r) => { setTimeout(r, 400); });
    await holder.query('COMMIT');
    results = await pending;
  } finally {
    holder.release();
  }
  assert.deepEqual(results, ['done', 'done']);
  const rows = (await allRows()).filter((r) => r.subject_id === ids.alice);
  assert.equal(rows.length, 2);
  // Alice wins both. The expected total depends on which result landed first.
  const firstVs = rows[0].battle_id === one.id ? 1000 : 1200;
  const secondVs = firstVs === 1000 ? 1200 : 1000;
  const d1 = elo.eloChange({ ratingA: 1000, ratingB: firstVs, winner: 'a' }).deltaA;
  const d2 = elo.eloChange({ ratingA: 1000 + d1, ratingB: secondVs, winner: 'a' }).deltaA;
  assert.equal(await rating('alice'), 1000 + d1 + d2);
  assert.ok([1040, 1039].includes(await rating('alice'))); // 1016 + 24, or 1024 + 15
  assert.equal((await allRows()).length, 4);
  await assertInvariant({ carol: 1200 });
});

// 27
test('race: the final judge pick and a worker run at the same moment apply exactly one result', async () => {
  // A judging battle whose due date has passed: the pick finalizes; the worker must not forfeit it.
  const j = await judgingBattle('alice', 'bob', { ago: 6 * D });
  // A battle past due with one video: the worker forfeits; a judge cannot pick it.
  const f = await pastDue('alice', 'carol', { inName: 'carol' });
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM battles WHERE id = ANY($1) FOR UPDATE', [[j.id, f]]);
    const pending = Promise.all([lastPick(j.last), close(), close()]);
    await new Promise((r) => { setTimeout(r, 400); });
    await holder.query('COMMIT');
    await pending;
  } finally {
    holder.release();
  }
  const jb = await battle(j.id);
  assert.equal(jb.status, 'finalized');
  const jr = await ledger(j.id);
  assert.equal(jr.length, 2);
  assert.ok(jr.every((r) => r.reason === 'result'));
  assert.equal((await battle(f)).status, 'forfeited');
  const fr = await ledger(f);
  assert.equal(fr.length, 2);
  assert.ok(fr.every((r) => r.reason === 'forfeit'));
  await assertInvariant();
});

// 28
test('invariant: after a run of mixed battles every cached rating matches the ledger and every row chains', async () => {
  let b = await judgingBattle('alice', 'bob');
  await lastPick(b.last);
  b = await judgingBattle('bob', 'carol', { picks: ['opponent', 'opponent'] });
  await lastPick(b.last, 'opponent');
  await pastDue('carol', 'alice', { inName: 'carol' });
  await pastDue('bob', 'alice', { scoring: 'fun', inName: 'bob' });
  await pastDue('alice', 'carol'); // void
  await close();
  b = await judgingBattle('carol', 'alice', { picks: ['challenger', 'opponent'] });
  await lastPick(b.last, 'opponent');
  assert.equal((await allRows()).length, 8);
  await assertInvariant();
  const { rows: [sum] } = await pool.query("SELECT coalesce(sum(delta), 0)::int AS s FROM elo_ledger WHERE subject_type = 'user'");
  assert.equal(sum.s, 0);
});

// 29
test('a team battle in applyResult throws until the teams slice', async () => {
  const { rows: [b] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_team_id, opponent_team_id, created_by, submission_days, elo_band_ok)
     VALUES ('team', 'elo', 'official', gen_random_uuid(), gen_random_uuid(), $1, 5, true) RETURNING id`, [ids.alice],
  );
  await assert.rejects(panel.withBattle(b.id, (client) => elo.applyResult(client, b.id, 'result')), /team/i);
  assert.equal((await allRows()).length, 0);
});

// 30
test('a banned player\'s ELO battle still finalizes and moves both ratings', async () => {
  const { id, last } = await judgingBattle('alice', 'bob');
  await pool.query("UPDATE users SET status = 'banned' WHERE id = $1", [ids.bob]);
  assert.equal(await lastPick(last), 'done');
  assert.equal((await battle(id)).status, 'finalized');
  assert.equal(await rating('alice'), 1016);
  assert.equal(await rating('bob'), 984);
});
