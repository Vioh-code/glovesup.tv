// S-P3, F-F2 player profile and battle log (Matt, Dec 18, 2026):
// - public and read-only: rating, record and finished 1v1 battles, 20 per page;
// - a forfeit is a loss for the side that forfeited and a win for the other,
//   on ELO and Just for fun battles alike; voids count nowhere;
// - rating changes are the stored ledger values, never recalculated;
// - email, date of birth and anything about judges never show, to anyone;
// - the owner (session user id = profile id) also gets links to their battles.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, HOST } = require('../index');
const { pool } = require('../db');
const worker = require('../lib/worker');
const judging = require('../lib/judging');
const explicitForfeit = require('../lib/explicit-forfeit');
const { hashPassword } = require('../lib/passwords');
const { encryptDob, parseKey } = require('../lib/dob-crypto');
const { Browser, listen } = require('./helpers/http');
const { clearBattles } = require('./helpers/db');

const PASSWORD = 'a long passphrase';
const DOB = '1987-06-05';
const DAY = 24 * 3600 * 1000;
const silent = worker.makeLog({ out: () => {}, err: () => {} });
const ids = {};
let server;
let base;
let hash;

async function wipe() {
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  await pool.query('DELETE FROM session');
}
before(async () => {
  ({ server, base } = await listen(app, HOST));
  hash = await hashPassword(PASSWORD);
});
beforeEach(async () => {
  await wipe();
  for (const name of Object.keys(ids)) delete ids[name];
  await addUser('Alice');
  await addUser('Bob');
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await wipe();
  await pool.end();
});

// --- Fixtures ---

async function addUser(username, { status = 'active', glover = null, role = null } = {}) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (username, glover_name, email, password_hash, dob_encrypted, age_gate_passed, terms_accepted_at,
                        status, email_verified_at)
     VALUES ($1, $2, $3, $4, $5, true, now(), $6, now()) RETURNING id`,
    [username, glover, `${username.toLowerCase()}@example.com`, hash, encryptDob(DOB, parseKey(process.env.DOB_ENC_KEY)), status],
  );
  ids[username] = u.id;
  if (role) await pool.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = $2', [u.id, role]);
  return u.id;
}

// An accepted battle, challenger vs opponent, in play, with its slot.
async function inPlay({ a = 'Alice', b = 'Bob', scoring = 'elo', status = 'submissions_open', acceptedAt = new Date() } = {}) {
  const { rows: [r] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          elo_band_ok, status, accepted_at, submissions_due_at, judging_due_at)
     VALUES ('single', $3, 'official', $1, $2, $1, 5, $4, $5::battle_status, $6, $6::timestamptz + interval '120 hours',
             CASE WHEN $5::battle_status = 'judging' THEN now() + interval '5 days' END) RETURNING id`,
    [ids[a], ids[b], scoring, scoring === 'elo' ? true : null, status, acceptedAt],
  );
  await pool.query(
    'INSERT INTO battle_slots (battle_id, position, challenger_user_id, opponent_user_id) VALUES ($1, 1, $2, $3)',
    [r.id, ids[a], ids[b]],
  );
  return r.id;
}

// A finalized battle written straight to the tables (no ledger rows).
async function finished({ a = 'Alice', b = 'Bob', scoring = 'fun', result = 'challenger', at = new Date() } = {}) {
  const id = await inPlay({ a, b, scoring });
  await pool.query("UPDATE battles SET status = 'finalized', result = $2, finalized_at = $3 WHERE id = $1", [id, result, at]);
  return id;
}

async function video(id, name, locked = null) {
  const vid = `${name.toLowerCase()}video`.padEnd(11, 'x').slice(0, 11);
  await pool.query(
    `INSERT INTO submissions (slot_id, user_id, youtube_url, video_id, title_snapshot, status, locked_at)
     SELECT s.id, $2, 'https://www.youtube.com/watch?v=' || $3, $3, 'saved title', 'submitted', $4
     FROM battle_slots s WHERE s.battle_id = $1`,
    [id, ids[name], vid, locked],
  );
}

// A battle decided by three real picks through lib/judging. The challenger wins.
async function judged(opts = {}) {
  const id = await inPlay({ ...opts, status: 'judging' });
  await video(id, opts.a || 'Alice', new Date());
  await video(id, opts.b || 'Bob', new Date());
  for (const name of ['JudgeJudy', 'JudgeJoe', 'JudgeMills']) {
    if (!ids[name]) await addUser(name, { role: 'judge' });
    const { rows: [a] } = await pool.query(
      `INSERT INTO judge_assignments (battle_id, judge_user_id, status, drawn_at, respond_by, responded_at, score_due_at)
       VALUES ($1, $2, 'accepted', now(), now() + interval '48 hours', now(), now() + interval '5 days') RETURNING id`,
      [id, ids[name]],
    );
    const out = await judging.submit(a.id, ids[name], { pick: 'challenger', reasonText: 'cleaner footwork', video: null });
    assert.equal(out, 'done');
  }
  return id;
}

// A missed due date, closed by the real worker step: `submitted` sent a video, the other side did not.
async function missedDeadline({ submitted = 'Alice', ...opts } = {}) {
  const id = await inPlay({ ...opts, acceptedAt: new Date(Date.now() - 6 * DAY) });
  if (submitted) await video(id, submitted);
  const out = await worker.closeSubmissions({ now: new Date(), log: silent });
  assert.equal(out.errors, 0);
  return id;
}

async function as(username) {
  const b = new Browser(base);
  const token = await b.csrfFrom('/login');
  const r = await b.post('/login', { identifier: username, password: PASSWORD, _csrf: token });
  assert.equal(r.status, 303, `login ${username}`);
  return b;
}
const visitor = () => new Browser(base);
const ledger = async (battleId, name) => (await pool.query(
  'SELECT * FROM elo_ledger WHERE battle_id = $1 AND subject_id = $2', [battleId, ids[name]],
)).rows;

// --- Reading the page ---

const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&rarr;/g, '→').replace(/&minus;/g, '−')
  .replace(/&ndash;/g, '–').replace(/\s+/g, ' ').trim();
// The stat tiles as { Rating: '1000', Battles: '0', ... }.
function stats(html) {
  const out = {};
  for (const m of html.matchAll(/<span class="stat__label">([^<]*)<\/span><span class="stat__value[^"]*"[^>]*>([^<]*)<\/span>/g)) out[m[1]] = m[2];
  return out;
}
// Each log row as its plain text: cut at every strip, up to the end of the list.
const logRows = (html) => html.split(/(?=<(?:a|div) class="strip strip--versus")/).slice(1).map((r) => text(r.split('</section>')[0]));
const battleLinks = (html) => [...html.matchAll(/href="\/callouts\/([0-9a-f-]{36})"/g)].map((m) => m[1]);

async function page(path, browser = visitor()) {
  const r = await browser.get(path);
  assert.equal(r.status, 200, path);
  return r.html;
}

// --- The public page ---

test('visitor sees rating, record and log without logging in', async () => {
  await judged();
  await finished({ a: 'Bob', b: 'Alice' });
  const html = await page('/players/Alice');
  assert.match(html, /<h1[^>]*>Alice<\/h1>/);
  assert.deepEqual(stats(html), { Rating: '1016', Battles: '2', Wins: '1', Losses: '1', Forfeits: '0' });
  assert.match(text(html), /ELO: 1–0 · Just for fun: 0–1/);
  const rows = logRows(html);
  assert.equal(rows.length, 2);
  const elo = rows.find((r) => /ELO/.test(r));
  assert.match(elo, /vs Bob/);
  assert.match(elo, /\+16/);
  assert.match(elo, /1000 → 1016/);
  assert.match(elo, /Win$/);
  assert.match(rows.find((r) => /Just for fun/.test(r)), /Loss$/);
});

test('username lookup ignores case', async () => {
  assert.match(await page('/players/aLiCe'), /<h1[^>]*>Alice<\/h1>/);
});

test('unknown, malformed and deleted usernames give the same 404', async () => {
  await addUser('Ghost');
  await pool.query("UPDATE users SET status = 'deleted', deleted_at = now() WHERE id = $1", [ids.Ghost]);
  const pages = [];
  for (const name of ['Nobody', 'x', 'a%20b%27--', 'Ghost']) {
    const r = await visitor().get(`/players/${name}`);
    assert.equal(r.status, 404, name);
    pages.push(r.html);
  }
  assert.equal(new Set(pages).size, 1);
});

test('banned and suspended members show as normal, with no status', async () => {
  await addUser('Banned1', { status: 'banned' });
  await addUser('Paused1', { status: 'suspended' });
  for (const name of ['Banned1', 'Paused1']) {
    const html = await page(`/players/${name}`);
    assert.equal(stats(html).Rating, '1000');
    assert.doesNotMatch(text(html).replaceAll(name, ''), /banned|suspended/i);
  }
});

test('zero battles: 1000, zeros and an empty state; only the owner gets the next action', async () => {
  const html = await page('/players/Alice');
  assert.deepEqual(stats(html), { Rating: '1000', Battles: '0', Wins: '0', Losses: '0', Forfeits: '0' });
  assert.match(text(html), /No finished battles yet\./);
  assert.doesNotMatch(html, /class="pager"/);
  assert.doesNotMatch(html, /href="\/callouts\/new"/);
  const own = await page('/players/Alice', await as('Alice'));
  assert.match(text(own), /No finished battles yet\./);
  assert.match(own, /href="\/callouts\/new"/);
});

// --- Forfeits ---

test('voluntary forfeit: a loss and a forfeit for one side, a win for the other', async () => {
  const id = await inPlay();
  assert.equal(await explicitForfeit.forfeit(id, ids.Alice), 'done');
  const alice = await page('/players/Alice');
  assert.deepEqual(stats(alice), { Rating: '984', Battles: '1', Wins: '0', Losses: '1', Forfeits: '1' });
  assert.match(logRows(alice)[0], /−16 1000 → 984 Loss by forfeit$/);
  assert.match(text(alice), /Forfeits are included in losses\./);
  const bob = await page('/players/Bob');
  assert.deepEqual(stats(bob), { Rating: '1016', Battles: '1', Wins: '1', Losses: '0', Forfeits: '0' });
  assert.match(logRows(bob)[0], /\+16 1000 → 1016 Win by forfeit$/);
});

test('missed-deadline forfeit counts the same way', async () => {
  await missedDeadline({ submitted: 'Alice' });
  const bob = await page('/players/Bob');
  assert.deepEqual(stats(bob), { Rating: '984', Battles: '1', Wins: '0', Losses: '1', Forfeits: '1' });
  assert.match(logRows(bob)[0], /Loss by forfeit$/);
  const alice = await page('/players/Alice');
  assert.deepEqual(stats(alice), { Rating: '1016', Battles: '1', Wins: '1', Losses: '0', Forfeits: '0' });
  assert.match(logRows(alice)[0], /Win by forfeit$/);
});

test('both ELO forfeit types have two ledger rows, shown as stored', async () => {
  await addUser('Carol');
  const explicit = await inPlay();
  await explicitForfeit.forfeit(explicit, ids.Alice);
  // Against Carol: a second rated forfeit between Alice and Bob within 30 days
  // would be unrated (pair guard, R1).
  const missed = await missedDeadline({ b: 'Carol', submitted: 'Carol' });
  const shown = logRows(await page('/players/Alice'));
  for (const [id, other] of [[explicit, 'Bob'], [missed, 'Carol']]) {
    const [mine] = await ledger(id, 'Alice');
    assert.equal(mine.reason, 'forfeit');
    assert.equal((await ledger(id, other)).length, 1);
    assert.ok(shown.some((r) => r.includes(`−${-mine.delta} ${mine.rating_before} → ${mine.rating_after}`)), `${id}: ${shown}`);
  }
});

test('Just for fun forfeit counts in the fun record, with no rating change', async () => {
  const id = await inPlay({ scoring: 'fun' });
  await explicitForfeit.forfeit(id, ids.Alice);
  const html = await page('/players/Alice');
  assert.deepEqual(stats(html), { Rating: '1000', Battles: '1', Wins: '0', Losses: '1', Forfeits: '1' });
  assert.match(text(html), /ELO: 0–0 · Just for fun: 0–1/);
  assert.doesNotMatch(html, /elo-delta/);
});

test('voids, open call outs and battles in play never appear, even to the owner', async () => {
  await missedDeadline({ submitted: null });
  await inPlay();
  await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days)
     VALUES ('single', 'fun', 'official', $1, $2, $1, 5)`, [ids.Alice, ids.Bob],
  );
  for (const browser of [visitor(), await as('Alice')]) {
    const html = await page('/players/Alice', browser);
    assert.equal(stats(html).Battles, '0');
    assert.equal(logRows(html).length, 0);
    assert.doesNotMatch(html, /Bob/);
  }
});

// --- Ratings ---

test('the rating change is the stored value, never recalculated', async () => {
  const id = await finished({ scoring: 'elo' });
  await pool.query(
    `INSERT INTO elo_ledger (subject_type, subject_id, battle_id, rating_before, rating_after, delta, k_factor, reason)
     VALUES ('user', $1, $2, 1200, 1277, 77, 32, 'result')`, [ids.Alice, id],
  );
  assert.match(logRows(await page('/players/Alice'))[0], /\+77 1200 → 1277 Win$/);
});

test('later reversal rows do not duplicate a log row or change the recorded move', async () => {
  const id = await judged();
  await pool.query(
    `INSERT INTO elo_ledger (subject_type, subject_id, battle_id, rating_before, rating_after, delta, k_factor, reason)
     VALUES ('user', $1, $2, 1016, 1000, -16, 32, 'appeal_reversal')`, [ids.Alice, id],
  );
  const rows = logRows(await page('/players/Alice'));
  assert.equal(rows.length, 1);
  assert.match(rows[0], /\+16 1000 → 1016 Win$/);
});

// Permanent check: the page reads users.elo_rating, a cached copy of the
// ledger. The two must agree after every path that moves a rating.
test('users.elo_rating equals the latest ledger rating_after, and 1000 with no rows', async () => {
  await addUser('Carol');
  await judged();
  await explicitForfeit.forfeit(await inPlay(), ids.Alice);
  await missedDeadline({ submitted: 'Alice' });
  const { rows } = await pool.query(
    `SELECT u.username, u.elo_rating,
            (SELECT l.rating_after FROM elo_ledger l WHERE l.subject_type = 'user' AND l.subject_id = u.id
             ORDER BY l.created_at DESC LIMIT 1) AS latest
     FROM users u ORDER BY u.username`,
  );
  const by = Object.fromEntries(rows.map((r) => [r.username, r]));
  for (const name of ['Alice', 'Bob']) {
    assert.ok(Number.isInteger(by[name].latest), `${name} has ledger rows`);
    assert.equal(by[name].elo_rating, by[name].latest, name);
  }
  assert.equal(by.Carol.latest, null);
  assert.equal(by.Carol.elo_rating, 1000);
  assert.equal(stats(await page('/players/Alice')).Rating, String(by.Alice.latest));
});

// --- Privacy ---

async function privacyChecks(browser) {
  const html = await page('/players/Alice', browser);
  assert.equal(logRows(html).length, 1, 'the judged battle is listed');
  for (const name of ['Alice', 'Bob', 'JudgeJudy', 'JudgeJoe', 'JudgeMills']) {
    assert.ok(!html.toLowerCase().includes(`${name.toLowerCase()}@example.com`), `${name} email`);
    assert.ok(!html.includes(ids[name]), `${name} user id`);
  }
  assert.doesNotMatch(html, /@example\.com/i);
  assert.ok(!html.includes(DOB), 'date of birth');
  assert.ok(!text(html).includes('1987'), 'birth year');
  assert.doesNotMatch(html, /JudgeJudy|JudgeJoe|JudgeMills/);
  assert.doesNotMatch(html, /cleaner footwork|Pick:|of 3 judges/);
}
test('privacy, public view: no email, date of birth or judge details', async () => {
  await judged();
  await privacyChecks(visitor());
});
test('privacy, owner view: no email, date of birth or judge details', async () => {
  await judged();
  await privacyChecks(await as('Alice'));
});

test("a judge's profile does not say they are a judge", async () => {
  await addUser('Jordan', { role: 'judge' });
  for (const browser of [visitor(), await as('Alice')]) {
    assert.doesNotMatch(await page('/players/Jordan', browser), /judg/i);
  }
});

// --- Owner view ---

test('owner view: the owner gets a link on every row, nobody else gets any', async () => {
  const mine = [await finished(), await judged()].sort();
  const own = await page('/players/Alice', await as('Alice'));
  assert.deepEqual(battleLinks(own).sort(), mine);
  assert.equal(logRows(own).length, 2);

  await addUser('Carol');
  for (const [who, browser] of [['visitor', visitor()], ['opponent', await as('Bob')], ['member', await as('Carol')]]) {
    for (const path of ['/players/Alice', `/players/Alice?owner=1&user=${ids.Alice}`]) {
      const html = await page(path, browser);
      assert.deepEqual(battleLinks(html), [], `${who} ${path}`);
      for (const id of mine) assert.ok(!html.includes(id), `${who}: battle id`);
      assert.equal(logRows(html).length, 2);
    }
  }
});

test('the dashboard links to your own profile', async () => {
  const alice = await as('Alice');
  const { html } = await alice.get('/dashboard');
  assert.match(html, /<a [^>]*href="\/players\/Alice"[^>]*>My profile<\/a>/);
  assert.equal((await alice.get('/players/Alice')).status, 200);
});

// --- Output ---

test('names are escaped', async () => {
  await pool.query('UPDATE users SET glover_name = $2 WHERE id = $1', [ids.Alice, '<script>alert("x")</script>']);
  const html = await page('/players/Alice');
  assert.ok(!html.includes('<script>alert('));
  assert.ok(html.includes('&lt;script&gt;alert('));
});

test('Glover name shows when set and leaves no label when empty', async () => {
  assert.doesNotMatch(await page('/players/Alice'), /Glover name/);
  await pool.query("UPDATE users SET glover_name = 'Quickhands' WHERE id = $1", [ids.Alice]);
  assert.match(text(await page('/players/Alice')), /Glover name: Quickhands/);
});

test('a deleted opponent shows as Hung Up, unlinked, without the stored name', async () => {
  await finished();
  await pool.query("UPDATE users SET status = 'deleted', email = NULL, deleted_at = now() WHERE id = $1", [ids.Bob]);
  const html = await page('/players/Alice');
  assert.match(logRows(html)[0], /vs Hung Up/);
  assert.doesNotMatch(html, /Bob/);
  assert.equal(stats(html).Wins, '1');
});

test('an opponent name links to their profile for visitors', async () => {
  await finished();
  assert.match(await page('/players/Alice'), /href="\/players\/Bob"/);
});

// --- Paging and totals ---

test('record total equals the log rows across all pages, and wins + losses = battles', async () => {
  for (let i = 0; i < 19; i += 1) {
    await finished({ result: i % 3 ? 'challenger' : 'opponent', at: new Date(Date.now() - i * DAY) });
  }
  await judged();
  await explicitForfeit.forfeit(await inPlay(), ids.Alice);
  await missedDeadline({ submitted: 'Alice' });
  await missedDeadline({ submitted: null }); // void: counted nowhere
  // A banned and a deleted opponent never drop a row.
  await addUser('Dana', { status: 'banned' });
  await finished({ b: 'Dana' });
  await pool.query("UPDATE users SET status = 'deleted' WHERE id = $1", [ids.Bob]);

  const s = stats(await page('/players/Alice'));
  assert.equal(s.Battles, '23');
  assert.equal(Number(s.Wins) + Number(s.Losses), Number(s.Battles));
  const one = logRows(await page('/players/Alice?page=1'));
  const two = logRows(await page('/players/Alice?page=2'));
  assert.deepEqual([one.length, two.length], [20, 3]);
  assert.equal(one.length + two.length, Number(s.Battles));
  const all = [...one, ...two];
  assert.equal(all.filter((r) => / Win( by forfeit)?$/.test(r)).length, Number(s.Wins));
  assert.equal(all.filter((r) => / Loss( by forfeit)?$/.test(r)).length, Number(s.Losses));
});

test('paging: newest first, ties in a stable order, no repeats or gaps', async () => {
  const at = new Date(Date.now() - DAY);
  const tied = [];
  for (let i = 0; i < 20; i += 1) tied.push(await finished({ at }));
  const newest = await finished({ at: new Date() });
  const alice = await as('Alice');
  const one = await page('/players/Alice', alice);
  const two = await page('/players/Alice?page=2', alice);
  const seen = [...battleLinks(one), ...battleLinks(two)];
  assert.equal(seen[0], newest);
  assert.deepEqual(seen.slice(1), [...tied].sort().reverse());
  assert.match(text(one), /Showing 1–20 of 21/);
  assert.match(text(two), /Showing 21–21 of 21/);
  assert.match(one, /href="\/players\/Alice\?page=2"[^>]*>Next/);
  assert.doesNotMatch(one, /href="[^"]*"[^>]*>Previous/);
  assert.match(two, /href="\/players\/Alice\?page=1"[^>]*>Previous/);
  assert.doesNotMatch(two, /href="[^"]*"[^>]*>Next/);
});

test('bad page values show page 1; past the end, however large, shows the last page', async () => {
  for (let i = 0; i < 21; i += 1) await finished({ at: new Date(Date.now() - i * DAY) });
  for (const q of ['page=0', 'page=-1', 'page=abc', 'page=1.5', 'page=', 'page=1&page=2', 'page[x]=2', 'page=1e3']) {
    assert.match(text(await page(`/players/Alice?${q}`)), /Showing 1–20 of 21/, q);
  }
  for (const q of ['page=3', 'page=2147483648', 'page=99999999999999999999', `page=${'9'.repeat(400)}`]) {
    assert.match(text(await page(`/players/Alice?${q}`)), /Showing 21–21 of 21/, q);
  }
  // No battles: still page 1, no negative offset.
  await addUser('Carol');
  assert.match(text(await page('/players/Carol?page=99999999999999999999')), /No finished battles yet/);
});

// --- What the queries rely on ---

// ORDER BY finalized_at DESC would put NULLs first; the battles CHECKs make
// one impossible on every row the log can show.
test('the database refuses a finished battle without finalized_at', async () => {
  const id = await inPlay();
  for (const reason of ['explicit', 'missed_deadline']) {
    await assert.rejects(pool.query(
      `UPDATE battles SET status = 'forfeited', result = 'opponent', forfeited_by = $2, forfeit_reason = $3,
              finalized_at = NULL WHERE id = $1`, [id, ids.Alice, reason],
    ), /battles_forfeit/, reason);
  }
  await assert.rejects(pool.query(
    "UPDATE battles SET status = 'finalized', result = 'opponent', finalized_at = NULL WHERE id = $1", [id],
  ), /battles_finalized_result/);
});

// The log joins users with an inner JOIN: a player's row cannot go away.
test('the database refuses to hard-delete a user who has a battle', async () => {
  await finished();
  await assert.rejects(pool.query('DELETE FROM users WHERE id = $1', [ids.Bob]), /violates foreign key constraint/);
});
