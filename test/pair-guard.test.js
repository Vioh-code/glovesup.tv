// Slice elo-pair-guard: R1 and R2 applied where ratings move, in
// applyResult() (lib/elo.js), for every path that settles an ELO battle:
// finalize (judged), the Forfeit button and the worker's missed due date.
// Matt, Dec 21, 2026:
// - window: 30 days back from this battle's finalized_at, both directions of the pair;
// - "rated" means the battle has its result or forfeit ledger rows;
// - an unrated battle ends normally (status, result, slot result) but writes
//   no ledger rows and moves no rating; battles.elo_unrated_reason says why;
// - the pair count runs after both users rows are locked, so two battles of
//   one pair settling at once see each other: exactly one can be the rated one.
const { test, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { pool } = require('../db');
const worker = require('../lib/worker');
const panel = require('../lib/panel');
const judging = require('../lib/judging');
const elo = require('../lib/elo');
const { applyForfeit } = require('../lib/forfeit');
const { clearBattles } = require('./helpers/db');

const H = 3600 * 1000;
const D = 24 * H;
const ids = {};
let vidSeq = 0;
const silent = worker.makeLog({ out: () => {}, err: () => {} });
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
// Loaded on use, so a missing module fails these tests one by one.
const guard = () => require('../lib/pair-guard');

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

async function user(name, { judge = false } = {}) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, dob_encrypted, age_gate_passed, terms_accepted_at, status,
                        email_verified_at)
     VALUES ($1, $2, 'x', '\\x00', true, now(), 'active', now()) RETURNING id`,
    [name, `${name}@example.com`],
  );
  ids[name] = u.id;
  if (judge) await pool.query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = 'judge'", [u.id]);
}
const rating = async (name) => (await pool.query('SELECT elo_rating FROM users WHERE id = $1', [ids[name]])).rows[0].elo_rating;
const battle = async (id) => (await pool.query('SELECT * FROM battles WHERE id = $1', [id])).rows[0];
const ledger = async (id) => (await pool.query(
  `SELECT l.*, u.username FROM elo_ledger l JOIN users u ON u.id = l.subject_id WHERE l.battle_id = $1 ORDER BY u.username`, [id],
)).rows;
const allRows = async () => (await pool.query('SELECT * FROM elo_ledger ORDER BY created_at')).rows;

// An accepted 1v1 with its slot, due 5 days after acceptedAt.
async function accepted(ch, op, { scoring = 'elo', status = 'submissions_open', acceptedAt = new Date() } = {}) {
  const { rows: [b] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          elo_band_ok, status, accepted_at, submissions_due_at, judging_due_at)
     VALUES ('single', $3, 'official', $1, $2, $1, 5, $4, $5::battle_status, $6, $6::timestamptz + interval '120 hours',
             CASE WHEN $5::battle_status = 'judging' THEN now() + interval '5 days' END)
     RETURNING id`,
    [ids[ch], ids[op], scoring, scoring === 'elo' ? true : null, status, acceptedAt],
  );
  await pool.query(
    'INSERT INTO battle_slots (battle_id, position, challenger_user_id, opponent_user_id) VALUES ($1, 1, $2, $3)',
    [b.id, ids[ch], ids[op]],
  );
  return b.id;
}
async function video(id, name, locked = null) {
  vidSeq += 1;
  const vid = `g${String(vidSeq).padStart(10, '0')}`;
  await pool.query(
    `INSERT INTO submissions (slot_id, user_id, youtube_url, video_id, title_snapshot, status, locked_at)
     SELECT s.id, $2, 'https://www.youtube.com/watch?v=' || $3, $3, 'Saved', 'submitted', $4
     FROM battle_slots s WHERE s.battle_id = $1`,
    [id, ids[name], vid, locked],
  );
}
// `loser` forfeits with the button's reason, final at `at`. Returns the battle id.
async function forfeitAt(ch, op, loser, at, { scoring = 'elo' } = {}) {
  const id = await accepted(ch, op, { scoring, acceptedAt: new Date(at.getTime() - D) });
  await panel.withBattle(id, async (client, b) => {
    const { rows: [slot] } = await client.query('SELECT * FROM battle_slots WHERE battle_id = $1 FOR UPDATE', [id]);
    await applyForfeit(client, b, slot, { by: ids[loser], reason: 'explicit', at });
  });
  return id;
}
// Past its due date (dueAt) with only `inName`'s video in, or none.
async function pastDueAt(ch, op, inName, dueAt, { scoring = 'elo' } = {}) {
  const id = await accepted(ch, op, { scoring, acceptedAt: new Date(dueAt.getTime() - 5 * D) });
  if (inName) await video(id, inName);
  return id;
}
const close = () => worker.closeSubmissions({ now: new Date(), log: silent });
// In judging with j1 and j2 picked; j3 accepted. Returns { id, last }.
async function judgingBattle(ch, op, { scoring = 'elo', picks = ['challenger', 'challenger'] } = {}) {
  const id = await accepted(ch, op, { scoring, status: 'judging' });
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
// A judged result now, then dated `at` (history for later battles).
async function judgedAt(ch, op, at, opts = {}) {
  const { id, last } = await judgingBattle(ch, op, opts);
  assert.equal(await lastPick(last, (opts.picks || ['challenger'])[0]), 'done');
  await pool.query('UPDATE battles SET finalized_at = $2 WHERE id = $1', [id, at]);
  return id;
}
const ago = (ms) => new Date(Date.now() - ms);

async function assertRated(id, label) {
  assert.equal((await ledger(id)).length, 2, `${label}: two ledger rows`);
  assert.equal((await battle(id)).elo_unrated_reason, null, `${label}: no unrated reason`);
}
async function assertUnrated(id, reason, label) {
  assert.equal((await ledger(id)).length, 0, `${label}: no ledger rows`);
  assert.equal((await battle(id)).elo_unrated_reason, reason, `${label}: reason`);
}
// Every ledger row chains, and each cached rating is the latest rating_after (1000 with none).
async function assertInvariant() {
  const rows = await allRows();
  const { rows: users } = await pool.query('SELECT id, username, elo_rating FROM users');
  for (const u of users) {
    let prev = 1000;
    for (const r of rows.filter((x) => x.subject_id === u.id)) {
      assert.equal(r.rating_before, prev, `${u.username} chain`);
      prev = r.rating_after;
    }
    assert.equal(u.elo_rating, prev, `${u.username} cached rating`);
  }
}

// --- R1: one rated forfeit per pair in 30 days ---

test('R1: the first forfeit moves both ratings; a second within 30 days is unrated: it ends normally, no ledger rows, ratings unchanged', async () => {
  const first = await forfeitAt('alice', 'bob', 'bob', ago(2 * D));
  await assertRated(first, 'first');
  assert.equal(await rating('alice'), 1016);
  const second = await forfeitAt('alice', 'bob', 'bob', ago(H));
  await assertUnrated(second, 'pair_forfeit_limit', 'second');
  const b = await battle(second);
  assert.equal(b.status, 'forfeited');
  assert.equal(b.result, 'challenger');
  assert.equal(b.forfeited_by, ids.bob);
  const { rows: [slot] } = await pool.query('SELECT result FROM battle_slots WHERE battle_id = $1', [second]);
  assert.equal(slot.result, 'challenger');
  assert.equal(await rating('alice'), 1016);
  assert.equal(await rating('bob'), 984);
});

test('R1: a missed-due-date forfeit after an explicit one is unrated, with the roles swapped too', async () => {
  await forfeitAt('alice', 'bob', 'alice', ago(3 * D));
  const missed = await pastDueAt('bob', 'alice', 'bob', ago(H)); // alice (opponent here) missed it
  assert.equal((await close()).forfeited, 1);
  assert.equal((await battle(missed)).status, 'forfeited');
  await assertUnrated(missed, 'pair_forfeit_limit', 'missed');
  assert.equal(await rating('alice'), 984);
});

test('R1: an explicit forfeit after a missed-due-date one is unrated', async () => {
  await pastDueAt('alice', 'bob', 'alice', ago(4 * D));
  await close();
  const explicit = await forfeitAt('bob', 'alice', 'alice', ago(H));
  await assertUnrated(explicit, 'pair_forfeit_limit', 'explicit');
});

test('R1 edge: a rated forfeit exactly 30 days before does not count; one second less does', async () => {
  const t0 = ago(40 * D);
  await forfeitAt('alice', 'bob', 'bob', t0);
  const atEdge = await forfeitAt('alice', 'bob', 'bob', new Date(t0.getTime() + 30 * D));
  await assertRated(atEdge, 'exactly 30 days');
  await forfeitAt('alice', 'carol', 'carol', t0);
  const inside = await forfeitAt('alice', 'carol', 'carol', new Date(t0.getTime() + 30 * D - 1000));
  await assertUnrated(inside, 'pair_forfeit_limit', '30 days less a second');
});

test('R1: an unrated forfeit does not extend the window', async () => {
  const t0 = ago(50 * D);
  await forfeitAt('alice', 'bob', 'bob', t0);
  const day10 = await forfeitAt('alice', 'bob', 'bob', new Date(t0.getTime() + 10 * D));
  await assertUnrated(day10, 'pair_forfeit_limit', 'day 10');
  const day31 = await forfeitAt('alice', 'bob', 'bob', new Date(t0.getTime() + 31 * D));
  await assertRated(day31, 'day 31');
});

test('R1: other pairs are not affected', async () => {
  await forfeitAt('alice', 'bob', 'bob', ago(D));
  await assertRated(await forfeitAt('alice', 'carol', 'carol', ago(H)), 'alice vs carol');
  await assertRated(await forfeitAt('carol', 'bob', 'bob', ago(H / 2)), 'carol vs bob');
});

test('R1 covers forfeits only: a judged result after a rated forfeit is rated', async () => {
  await forfeitAt('alice', 'bob', 'bob', ago(D));
  const { id, last } = await judgingBattle('alice', 'bob');
  assert.equal(await lastPick(last), 'done');
  await assertRated(id, 'judged');
});

// --- R2: 3 rated battles per pair in 30 days ---

test('R2: three rated battles in 30 days (a forfeit counts), then a 4th judged one is unrated but still finalized', async () => {
  await forfeitAt('alice', 'bob', 'bob', ago(9 * D));
  await judgedAt('alice', 'bob', ago(6 * D));
  await judgedAt('bob', 'alice', ago(3 * D));
  const { id, last } = await judgingBattle('alice', 'bob');
  assert.equal(await lastPick(last), 'done');
  const b = await battle(id);
  assert.equal(b.status, 'finalized');
  assert.equal(b.result, 'challenger');
  await assertUnrated(id, 'pair_battle_limit', '4th');
  const out = await judging.outcome(id);
  assert.equal(out.votes, 3); // the outcome and reasons are public as usual
});

test('R2: after three rated judged battles a forfeit is unrated for the battle limit', async () => {
  await judgedAt('alice', 'bob', ago(9 * D));
  await judgedAt('alice', 'bob', ago(6 * D));
  await judgedAt('alice', 'bob', ago(3 * D));
  await assertUnrated(await forfeitAt('alice', 'bob', 'alice', ago(H)), 'pair_battle_limit', 'forfeit');
});

test('R2: Just for fun battles and voids never count, and write nothing', async () => {
  for (const d of [5, 4, 3]) await forfeitAt('alice', 'bob', 'bob', ago(d * D), { scoring: 'fun' });
  await judgedAt('alice', 'bob', ago(2 * D), { scoring: 'fun' });
  await pastDueAt('alice', 'bob', null, ago(D)); // ELO void
  await close();
  assert.equal((await allRows()).length, 0);
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM battles WHERE elo_unrated_reason IS NOT NULL');
  assert.equal(rows[0].n, 0);
  await assertRated(await forfeitAt('alice', 'bob', 'bob', ago(H)), 'first ELO forfeit');
});

// --- Concurrency, idempotency, the invariant ---

// Holds both users rows so both settlements wait inside their transactions, then lets go.
async function heldUsers(fns) {
  const holder = await pool.connect();
  try {
    await holder.query('BEGIN');
    await holder.query('SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[ids.alice, ids.bob]]);
    const pending = Promise.all(fns.map((fn, i) => sleep(i * 150).then(fn)));
    await sleep(500);
    await holder.query('COMMIT');
    return await pending;
  } finally {
    await holder.query('ROLLBACK').catch(() => {});
    holder.release();
  }
}

test('concurrency: two forfeits for one pair at the same moment (button and worker, both orders): exactly one is rated', async () => {
  const { forfeit } = require('../lib/explicit-forfeit');
  for (const buttonFirst of [true, false]) {
    await clearBattles(pool);
    await pool.query('UPDATE users SET elo_rating = 1000');
    const x = await accepted('alice', 'bob');
    const y = await pastDueAt('alice', 'bob', 'bob', ago(H)); // alice missed y
    const button = () => forfeit(x, ids.alice);
    await heldUsers(buttonFirst ? [button, close] : [close, button]);
    assert.equal((await battle(x)).status, 'forfeited');
    assert.equal((await battle(y)).status, 'forfeited');
    const rated = [];
    for (const id of [x, y]) if ((await ledger(id)).length === 2) rated.push(id);
    assert.equal(rated.length, 1, `buttonFirst=${buttonFirst}`);
    const other = rated[0] === x ? y : x;
    await assertUnrated(other, 'pair_forfeit_limit', `buttonFirst=${buttonFirst}`);
    assert.equal(await rating('alice'), 984);
    await assertInvariant();
  }
});

test('concurrency: the 3rd and 4th battles of a pair finalizing at the same moment: exactly 3 are rated', async () => {
  await judgedAt('alice', 'bob', ago(5 * D));
  await judgedAt('alice', 'bob', ago(4 * D));
  const one = await judgingBattle('alice', 'bob');
  const two = await judgingBattle('alice', 'bob');
  const out = await heldUsers([() => lastPick(one.last), () => lastPick(two.last)]);
  assert.deepEqual(out, ['done', 'done']);
  const states = [];
  for (const id of [one.id, two.id]) states.push(((await battle(id)).elo_unrated_reason));
  assert.deepEqual(states.sort(), ['pair_battle_limit', null].sort());
  const { rows } = await pool.query("SELECT count(DISTINCT battle_id)::int AS n FROM elo_ledger WHERE reason IN ('result', 'forfeit')");
  assert.equal(rows[0].n, 3);
  await assertInvariant();
});

test('idempotency: applyResult on an unrated battle a second time throws and writes nothing', async () => {
  await forfeitAt('alice', 'bob', 'bob', ago(D));
  const id = await forfeitAt('alice', 'bob', 'bob', ago(H));
  await assertUnrated(id, 'pair_forfeit_limit', 'unrated');
  for (const reason of ['forfeit', 'result']) {
    await assert.rejects(panel.withBattle(id, (client) => elo.applyResult(client, id, reason)), /already/);
  }
  await assertUnrated(id, 'pair_forfeit_limit', 'after retries');
  assert.equal(await rating('alice'), 1016);
});

test('invariant: after a mixed run with unrated battles, every cached rating matches the latest ledger row and unrated battles have no rows', async () => {
  await forfeitAt('alice', 'bob', 'bob', ago(10 * D));
  await forfeitAt('alice', 'bob', 'alice', ago(9 * D)); // unrated (R1)
  await judgedAt('bob', 'alice', ago(8 * D));
  await judgedAt('alice', 'carol', ago(7 * D), { picks: ['opponent', 'opponent'] });
  await judgedAt('alice', 'bob', ago(6 * D));
  await judgedAt('alice', 'bob', ago(5 * D)); // unrated (R2: 3 already)
  await pastDueAt('carol', 'alice', 'carol', ago(4 * D));
  await pastDueAt('bob', 'alice', 'alice', ago(3 * D)); // unrated (R1 and R2)
  await close();
  await assertInvariant();
  const { rows: unrated } = await pool.query('SELECT id FROM battles WHERE elo_unrated_reason IS NOT NULL');
  assert.equal(unrated.length, 3);
  for (const { id } of unrated) assert.equal((await ledger(id)).length, 0);
  const { rows: zero } = await pool.query('SELECT count(*)::int AS n FROM elo_ledger WHERE delta = 0');
  assert.equal(zero[0].n, 0);
  const { rows: [sum] } = await pool.query('SELECT coalesce(sum(delta), 0)::int AS s FROM elo_ledger');
  assert.equal(sum.s, 0);
});

// --- Preview and the pair lock ---

test('pairHistory: counts rated battles in the window and gives the dates the limits lift', async () => {
  const f = await forfeitAt('alice', 'bob', 'bob', ago(10 * D));
  const j1 = await judgedAt('alice', 'bob', ago(8 * D));
  await judgedAt('bob', 'alice', ago(2 * D));
  await forfeitAt('alice', 'bob', 'bob', ago(D)); // unrated: not counted
  await forfeitAt('alice', 'carol', 'carol', ago(D)); // another pair
  const h = await guard().pairHistory(pool, ids.bob, ids.alice);
  assert.equal(h.rated, 3);
  assert.equal(h.forfeits, 1);
  const fin = async (id) => (await battle(id)).finalized_at.getTime();
  assert.equal(h.forfeitUntil.getTime(), (await fin(f)) + 30 * D);
  assert.equal(h.battleUntil.getTime(), (await fin(f)) + 30 * D);
  // Seen from 25 days on, the window starts 5 days ago: only the judged battle 2 days ago is left.
  const later = await guard().pairHistory(pool, ids.alice, ids.bob, { at: new Date(Date.now() + 25 * D) });
  assert.equal(later.forfeits, 0);
  assert.equal(later.forfeitUntil, null);
  assert.equal(later.rated, 1);
  assert.equal(later.battleUntil, null);
  // `exclude` leaves one battle out (applyResult leaves out the battle it is settling).
  const without = await guard().pairHistory(pool, ids.alice, ids.bob, { exclude: j1 });
  assert.equal(without.rated, 2);
});

test('lockPair: the two-key advisory lock is the same for (a, b) and (b, a), and different for another pair', async () => {
  const c1 = await pool.connect();
  const c2 = await pool.connect();
  try {
    await c1.query('BEGIN');
    await guard().lockPair(c1, ids.alice, ids.bob);
    const { rows: locks } = await c1.query(
      "SELECT classid, objsubid FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()",
    );
    assert.equal(locks.length, 1);
    assert.equal(locks[0].objsubid, 2); // the two-int4 form
    assert.equal(Number(locks[0].classid), guard().PAIR_LOCK_SPACE);
    await c2.query('BEGIN');
    await c2.query("SET LOCAL lock_timeout = '200ms'");
    await assert.rejects(guard().lockPair(c2, ids.bob, ids.alice), /lock timeout/);
    await c2.query('ROLLBACK');
    await c2.query('BEGIN');
    await guard().lockPair(c2, ids.alice, ids.carol); // another pair: no wait
    await c2.query('ROLLBACK');
  } finally {
    await c1.query('ROLLBACK').catch(() => {});
    await c2.query('ROLLBACK').catch(() => {});
    c1.release();
    c2.release();
  }
});
