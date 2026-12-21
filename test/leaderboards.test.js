// S-P2, F-F1 public leaderboard (Matt, Dec 21, 2026):
// - a player appears with at least 1 rated judged ELO battle whose result still
//   stands (a ledger row with reason 'result', battle finalized, not void);
// - only active accounts, hidden before ranks are given, so ranks have no gaps;
// - order: rating, rated wins, earlier account, id; the rank is over everyone,
//   also in a search;
// - W–L: rated battles only, rated forfeits included, read from the current
//   battles.result, so a reversal (F-H6, not built) counts once for the
//   current winner. The reversal tests write that state straight to the tables.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { app, HOST } = require('../index');
const { pool } = require('../db');
const judging = require('../lib/judging');
const explicitForfeit = require('../lib/explicit-forfeit');
const { pageOf } = require('../lib/profiles');
const { hashPassword } = require('../lib/passwords');
const { encryptDob, parseKey } = require('../lib/dob-crypto');
const { Browser, listen } = require('./helpers/http');
const { clearBattles } = require('./helpers/db');

const PASSWORD = 'a long passphrase';
const DOB = '1987-06-05';
const ids = {};
let server;
let base;
let hash;
let dob;

async function wipe() {
  await clearBattles(pool);
  await pool.query('DELETE FROM users');
  await pool.query('DELETE FROM session');
}
before(async () => {
  ({ server, base } = await listen(app, HOST));
  hash = await hashPassword(PASSWORD);
  dob = encryptDob(DOB, parseKey(process.env.DOB_ENC_KEY));
});
beforeEach(async () => {
  await wipe();
  for (const name of Object.keys(ids)) delete ids[name];
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await wipe();
  await pool.end();
});

// --- Fixtures ---

async function addUser(username, { rating = 1000, status = 'active', createdAt = new Date(), role = null } = {}) {
  const { rows: [u] } = await pool.query(
    `INSERT INTO users (username, email, password_hash, dob_encrypted, age_gate_passed, terms_accepted_at,
                        status, email_verified_at, elo_rating, created_at)
     VALUES ($1, $2, $3, $4, true, now(), $5, now(), $6, $7) RETURNING id`,
    [username, `mail${Object.keys(ids).length}@example.com`, hash, dob, status, rating, createdAt],
  );
  ids[username] = u.id;
  if (role) await pool.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE key = $2', [u.id, role]);
  return u.id;
}
async function addUsers(...names) { for (const n of names) await addUser(n); }

// An accepted battle in play, with its slot.
async function inPlay({ a, b, scoring = 'elo', status = 'submissions_open' }) {
  const { rows: [r] } = await pool.query(
    `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by, submission_days,
                          elo_band_ok, status, accepted_at, submissions_due_at, judging_due_at)
     VALUES ('single', $3, 'official', $1, $2, $1, 5, $4, $5::battle_status, now(), now() + interval '120 hours',
             CASE WHEN $5::battle_status = 'judging' THEN now() + interval '5 days' END) RETURNING id`,
    [ids[a], ids[b], scoring, scoring === 'elo' ? true : null, status],
  );
  await pool.query(
    'INSERT INTO battle_slots (battle_id, position, challenger_user_id, opponent_user_id) VALUES ($1, 1, $2, $3)',
    [r.id, ids[a], ids[b]],
  );
  return r.id;
}

async function ledgerRow(battleId, subjectId, reason, { delta = 0, subjectType = 'user' } = {}) {
  await pool.query(
    `INSERT INTO elo_ledger (subject_type, subject_id, battle_id, rating_before, rating_after, delta, k_factor, reason)
     VALUES ($1, $2, $3, 1000, 1000 + $4::int, $4::int, 32, $5)`,
    [subjectType, subjectId, battleId, delta, reason],
  );
}

// A finished battle written straight to the tables, a (challenger) vs b.
// `rated`: with its two ledger rows. users.elo_rating is left alone, so each
// test sets the ratings it needs.
async function fight(a, b, { result = 'challenger', forfeit = false, scoring = 'elo', rated = scoring === 'elo' } = {}) {
  const id = await inPlay({ a, b, scoring });
  await pool.query(
    `UPDATE battles SET status = $2, result = $3, finalized_at = now(), forfeited_by = $4, forfeit_reason = $5,
                        elo_unrated_reason = $6 WHERE id = $1`,
    [id, forfeit ? 'forfeited' : 'finalized', result, forfeit ? ids[result === 'challenger' ? b : a] : null,
      forfeit ? 'explicit' : null, scoring === 'elo' && !rated ? 'pair_battle_limit' : null],
  );
  if (rated) {
    const d = result === 'challenger' ? 16 : -16;
    await ledgerRow(id, ids[a], forfeit ? 'forfeit' : 'result', { delta: d });
    await ledgerRow(id, ids[b], forfeit ? 'forfeit' : 'result', { delta: -d });
  }
  return id;
}

// What F-H6 will do to a judged battle a won: rows added, the result changed.
async function reverse(id, a, b, set) {
  await ledgerRow(id, ids[a], 'appeal_reversal', { delta: -32 });
  await ledgerRow(id, ids[b], 'appeal_reversal', { delta: 32 });
  await pool.query(`UPDATE battles SET ${set} WHERE id = $1`, [id]);
}

// A battle decided by three real picks through lib/judging. The challenger wins.
async function judged(a, b) {
  const id = await inPlay({ a, b, status: 'judging' });
  for (const name of [a, b]) {
    const vid = `${name.toLowerCase()}video`.padEnd(11, 'x').slice(0, 11);
    await pool.query(
      `INSERT INTO submissions (slot_id, user_id, youtube_url, video_id, title_snapshot, status, locked_at)
       SELECT s.id, $2, 'https://www.youtube.com/watch?v=' || $3, $3, 'saved title', 'submitted', now()
       FROM battle_slots s WHERE s.battle_id = $1`, [id, ids[name], vid],
    );
  }
  for (const name of ['JudgeJudy', 'JudgeJoe', 'JudgeMills']) {
    if (!ids[name]) await addUser(name, { role: 'judge' });
    const { rows: [s] } = await pool.query(
      `INSERT INTO judge_assignments (battle_id, judge_user_id, status, drawn_at, respond_by, responded_at, score_due_at)
       VALUES ($1, $2, 'accepted', now(), now() + interval '48 hours', now(), now() + interval '5 days') RETURNING id`,
      [id, ids[name]],
    );
    assert.equal(await judging.submit(s.id, ids[name], { pick: 'challenger', reasonText: 'cleaner', video: null }), 'done');
  }
  return id;
}

// n ranked players P01..Pn, best first; an even n, so each has one battle.
async function ladder(n) {
  const names = Array.from({ length: n }, (_, i) => `P${String(i + 1).padStart(2, '0')}`);
  for (const [i, name] of names.entries()) await addUser(name, { rating: 2000 - i });
  for (let i = 0; i < n; i += 2) await fight(names[i], names[i + 1]);
  return names;
}

// --- Reading the page ---

const text = (html) => html.replace(/<[^>]*>/g, ' ').replace(/&ndash;/g, '–').replace(/\s+/g, ' ').trim();
async function page(query = '', browser = new Browser(base)) {
  const r = await browser.get(`/leaderboards${query}`);
  assert.equal(r.status, 200, `/leaderboards${query}`);
  return r.html;
}
// The table as ['1 Alice 1016 1–0', ...].
const rowsOf = (html) => [...html.matchAll(/<tr class="lb-row">([\s\S]*?)<\/tr>/g)].map((m) => text(m[1]));
const board = async (query) => rowsOf(await page(query));
const namesOf = (rows) => rows.map((r) => r.split(' ')[1]);
const find = (rows, name) => rows.find((r) => r.split(' ')[1] === name);
const linkTo = (html, label) => (new RegExp(`<a [^>]*href="([^"]*)"[^>]*>${label}</a>`).exec(html) || [])[1];

// --- Who appears ---

test('a visitor and a member both see the leaderboard with rank, linked player, rating and W–L', async () => {
  await addUser('Alice', { rating: 1016 });
  await addUser('Bob', { rating: 984 });
  await fight('Alice', 'Bob');
  const member = new Browser(base);
  const login = await member.post('/login', { identifier: 'Alice', password: PASSWORD, _csrf: await member.csrfFrom('/login') });
  assert.equal(login.status, 303);
  for (const browser of [new Browser(base), member]) {
    const html = await page('', browser);
    assert.match(html, /<h1>Leaderboards<\/h1>/);
    assert.deepEqual(rowsOf(html), ['1 Alice 1016 1–0', '2 Bob 984 0–1']);
    assert.match(html, /href="\/players\/Alice"/);
    assert.match(text(html), /Showing 1–2 of 2/);
    assert.match(text(html), /W–L counts rated ELO battles, forfeits included\./);
  }
});

test('a player with one rated judged battle appears; one with none does not', async () => {
  await addUsers('Alice', 'Bob', 'Carol');
  await fight('Alice', 'Bob');
  assert.deepEqual(namesOf(await board()).sort(), ['Alice', 'Bob']);
});

test('forfeit-only, unrated-only and Just for fun-only players do not appear', async () => {
  await addUsers('Alice', 'Bob', 'Forfeit1', 'Forfeit2', 'Unrated1', 'Unrated2', 'Fun1', 'Fun2');
  await fight('Alice', 'Bob');
  await fight('Forfeit1', 'Forfeit2', { forfeit: true });
  await fight('Unrated1', 'Unrated2', { rated: false });
  await fight('Fun1', 'Fun2', { scoring: 'fun' });
  assert.deepEqual(namesOf(await board()).sort(), ['Alice', 'Bob']);
});

test('suspended, banned and deleted players are hidden and leave no gap in the ranks', async () => {
  const names = await ladder(6);
  for (const [i, status] of [[0, 'suspended'], [2, 'banned'], [4, 'deleted']]) {
    await pool.query('UPDATE users SET status = $2 WHERE id = $1', [ids[names[i]], status]);
  }
  const html = await page();
  assert.deepEqual(rowsOf(html).map((r) => r.split(' ').slice(0, 2).join(' ')), ['1 P02', '2 P04', '3 P06']);
  assert.match(text(html), /Showing 1–3 of 3/);
});

// --- Order ---

test('order: rating, then rated wins, then earlier account, then id', async () => {
  const old = new Date('2026-01-01T00:00:00Z');
  const late = new Date('2026-02-01T00:00:00Z');
  await addUser('Top', { rating: 1100, createdAt: late });
  await addUser('TwoWins', { createdAt: late });
  await addUser('Older', { createdAt: old });
  await addUser('SameA', { createdAt: late });
  await addUser('SameB', { createdAt: late });
  await addUser('Foe', { rating: 900 });
  for (const n of ['Top', 'TwoWins', 'TwoWins', 'Older', 'SameA', 'SameB']) await fight(n, 'Foe');
  const same = ['SameA', 'SameB'].sort((x, y) => (ids[x] < ids[y] ? -1 : 1));
  assert.deepEqual(namesOf(await board()), ['Top', 'TwoWins', 'Older', ...same, 'Foe']);
});

test('equal ratings still get different ranks', async () => {
  await addUsers('Alice', 'Bob', 'Carol', 'Dana');
  await fight('Alice', 'Bob');
  await fight('Carol', 'Dana');
  assert.deepEqual((await board()).map((r) => r.split(' ')[0]), ['1', '2', '3', '4']);
});

test('the rating shown is users.elo_rating', async () => {
  await addUser('Alice', { rating: 1234 });
  await addUser('Bob', { rating: 1111 });
  await fight('Alice', 'Bob'); // its ledger rows say 1016 and 984
  assert.deepEqual(await board(), ['1 Alice 1234 1–0', '2 Bob 1111 0–1']);
});

// --- W–L ---

test('W–L leaves out Just for fun, unrated and voided battles', async () => {
  await addUsers('Alice', 'Bob');
  await fight('Alice', 'Bob');
  await fight('Alice', 'Bob', { scoring: 'fun' });
  await fight('Bob', 'Alice', { rated: false });
  await fight('Bob', 'Alice', { rated: false, forfeit: true });
  const v = await inPlay({ a: 'Alice', b: 'Bob' });
  await pool.query("UPDATE battles SET status = 'voided', result = 'void', finalized_at = now() WHERE id = $1", [v]);
  const rows = await board();
  assert.match(find(rows, 'Alice'), / 1–0$/);
  assert.match(find(rows, 'Bob'), / 0–1$/);
});

test('rated forfeits count in W–L for a player who qualifies, on both sides', async () => {
  await addUsers('Alice', 'Bob', 'Carol');
  await fight('Alice', 'Bob');
  await fight('Alice', 'Bob', { forfeit: true }); // Bob forfeits
  await fight('Alice', 'Carol', { forfeit: true, result: 'opponent' }); // Alice forfeits
  const rows = await board();
  assert.match(find(rows, 'Alice'), / 2–1$/);
  assert.match(find(rows, 'Bob'), / 0–2$/);
  assert.equal(find(rows, 'Carol'), undefined, 'a forfeit win alone does not qualify');
});

test('wins and losses are right for both challenger and opponent', async () => {
  await addUsers('Alice', 'Bob');
  await fight('Alice', 'Bob', { result: 'challenger' });
  await fight('Bob', 'Alice', { result: 'opponent' });
  await fight('Alice', 'Bob', { result: 'opponent' });
  const rows = await board();
  assert.match(find(rows, 'Alice'), / 2–1$/);
  assert.match(find(rows, 'Bob'), / 1–2$/);
});

test('real judging and a real forfeit give the expected ranks, ratings and W–L', async () => {
  await addUsers('Alice', 'Bob');
  await judged('Alice', 'Bob'); // 1016 and 984
  assert.deepEqual(await board(), ['1 Alice 1016 1–0', '2 Bob 984 0–1']);
  assert.equal(await explicitForfeit.forfeit(await inPlay({ a: 'Alice', b: 'Bob' }), ids.Alice), 'done');
  assert.deepEqual(await board(), ['1 Bob 1001 1–1', '2 Alice 999 1–1']);
});

test('an opponent who is suspended, banned or deleted changes nothing for the active player', async () => {
  await addUsers('Alice', 'Bob');
  await fight('Alice', 'Bob');
  for (const status of ['suspended', 'banned', 'deleted']) {
    await pool.query('UPDATE users SET status = $2 WHERE id = $1', [ids.Bob, status]);
    assert.deepEqual(await board(), ['1 Alice 1000 1–0'], status);
  }
});

// --- Reversals (F-H6 is not built; states allowed by the schema and docs) ---

test('reversed to the other side: the new winner gets the win, counted once', async () => {
  await addUsers('Alice', 'Bob');
  await reverse(await fight('Alice', 'Bob'), 'Alice', 'Bob', "result = 'opponent'");
  const rows = await board();
  assert.equal(rows.length, 2);
  assert.match(find(rows, 'Alice'), / 0–1$/);
  assert.match(find(rows, 'Bob'), / 1–0$/);
});

test('reversed to void: no win, no loss, and no qualification from that battle', async () => {
  await addUsers('Alice', 'Bob', 'Carol');
  await reverse(await fight('Alice', 'Bob'), 'Alice', 'Bob', "status = 'voided', result = 'void'");
  assert.deepEqual(await board(), []);
  await fight('Alice', 'Carol');
  const rows = await board();
  assert.match(find(rows, 'Alice'), / 1–0$/);
  assert.equal(find(rows, 'Bob'), undefined);
});

test('a finalized battle with a void result is not counted as a loss', async () => {
  await addUsers('Alice', 'Bob');
  await fight('Alice', 'Bob');
  await pool.query("UPDATE battles SET result = 'void' WHERE id = $1", [await fight('Alice', 'Bob')]);
  const rows = await board();
  assert.match(find(rows, 'Alice'), / 1–0$/);
  assert.match(find(rows, 'Bob'), / 0–1$/);
});

test('voided, then re-decided the other way: counted once, for the new winner', async () => {
  await addUsers('Alice', 'Bob');
  const id = await fight('Alice', 'Bob');
  await reverse(id, 'Alice', 'Bob', "status = 'voided', result = 'void'");
  await reverse(id, 'Alice', 'Bob', "status = 'finalized', result = 'opponent'");
  const rows = await board();
  assert.match(find(rows, 'Alice'), / 0–1$/);
  assert.match(find(rows, 'Bob'), / 1–0$/);
});

test('team ledger rows never appear', async () => {
  await addUsers('Alice', 'Bob', 'Carol');
  // A team row whose id happens to be a user's.
  await ledgerRow(await fight('Alice', 'Bob'), ids.Carol, 'result', { subjectType: 'team', delta: 16 });
  assert.deepEqual(namesOf(await board()).sort(), ['Alice', 'Bob']);
});

// --- Paging ---

test('paging: 25 per page, no repeats or gaps, correct "Showing" text and buttons', async () => {
  const names = await ladder(52);
  const pages = [await page(), await page('?page=2'), await page('?page=3')];
  assert.deepEqual(pages.map((h) => rowsOf(h).length), [25, 25, 2]);
  const all = pages.flatMap(rowsOf);
  assert.deepEqual(namesOf(all), names);
  assert.deepEqual(all.map((r) => Number(r.split(' ')[0])), names.map((_, i) => i + 1));
  assert.match(text(pages[0]), /Showing 1–25 of 52/);
  assert.match(text(pages[1]), /Showing 26–50 of 52/);
  assert.match(text(pages[2]), /Showing 51–52 of 52/);
  assert.deepEqual(pages.map((h) => linkTo(h, 'Previous')), [undefined, '/leaderboards?page=1', '/leaderboards?page=2']);
  assert.deepEqual(pages.map((h) => linkTo(h, 'Next')), ['/leaderboards?page=2', '/leaderboards?page=3', undefined]);
});

test('bad page values show page 1; past the end shows the last page', async () => {
  await ladder(26);
  for (const q of ['page=0', 'page=-1', 'page=abc', 'page=1.5', 'page=', 'page=1&page=2', 'page[x]=2', 'page=%00']) {
    assert.match(text(await page(`?${q}`)), /Showing 1–25 of 26/, q);
  }
  for (const q of ['page=3', 'page=2147483648', 'page=99999999999999999999', `page=${'9'.repeat(400)}`]) {
    assert.match(text(await page(`?${q}`)), /Showing 26–26 of 26/, q);
  }
});

// --- Search ---

test('search ignores case, trims spaces and matches part of a name', async () => {
  await addUsers('Alice', 'Malik', 'Bob', 'Carol');
  await fight('Alice', 'Bob');
  await fight('Malik', 'Carol');
  for (const q of ['ali', 'ALI', '%20ali%20', '+Ali+']) {
    assert.deepEqual(namesOf(await board(`?q=${q}`)).sort(), ['Alice', 'Malik'], q);
  }
});

test('search shows the overall rank, not the rank within the results', async () => {
  await ladder(30);
  const html = await page('?q=p27');
  assert.deepEqual(rowsOf(html).map((r) => r.split(' ').slice(0, 2).join(' ')), ['27 P27']);
  assert.match(text(html), /Showing 1–1 of 1/);
});

// If the SQL reached Postgres as ESCAPE '' the backslash would be an ordinary
// character: a_b would then find nothing at all, not even a_b. Names with % and
// \ cannot be registered; they are written here only to prove a positive match.
test('percent, underscore and backslash are matched literally', async () => {
  await addUsers('a_b', 'axb', 'c%d', 'cxd', 'e\\f', 'exf');
  await fight('a_b', 'axb');
  await fight('c%d', 'cxd');
  await fight('e\\f', 'exf');
  for (const [q, want] of [['a_b', ['a_b']], ['axb', ['axb']], ['_', ['a_b']], ['%', ['c%d']], ['c%d', ['c%d']],
    ['\\', ['e\\f']], ['e\\f', ['e\\f']], ['%%', []], ["a'b", []]]) {
    assert.deepEqual(namesOf(await board(`?q=${encodeURIComponent(q)}`)), want, q);
  }
  const { PAGE_SQL, COUNT_SQL } = require('../lib/leaderboards');
  for (const sql of [PAGE_SQL, COUNT_SQL]) assert.ok(sql.includes(String.raw`ESCAPE '\'`), 'one backslash in the SQL sent');
});

test('empty, whitespace, array and object q show the full list', async () => {
  await addUsers('Alice', 'Bob');
  await fight('Alice', 'Bob');
  for (const q of ['q=', 'q=%20%20', 'q[]=Alice', 'q=Alice&q=Bob', 'q[x]=Alice']) {
    assert.equal((await board(`?${q}`)).length, 2, q);
  }
});

test('too-long and NUL q give "no matches", never a 500', async () => {
  await addUsers('Alice', 'Bob');
  await fight('Alice', 'Bob');
  for (const q of ['x'.repeat(21), 'x'.repeat(5000), '%00', 'Ali%00ce', '%ff', '%F0%9F%A7%A4']) {
    const html = await page(`?q=${q}`);
    assert.equal(rowsOf(html).length, 0);
    assert.match(text(html), /No ranked player matches that search\./);
  }
});

test('Previous and Next keep q, encoded', async () => {
  // 52 players named "p&NN": the & must not end the q value.
  for (let i = 1; i <= 52; i += 1) await addUser(`p&${String(i).padStart(2, '0')}`, { rating: 2000 - i });
  const names = Object.keys(ids);
  for (let i = 0; i < 52; i += 2) await fight(names[i], names[i + 1]);
  const html = await page('?q=p%26&page=2');
  assert.match(text(html), /Showing 26–50 of 52/);
  const prev = linkTo(html, 'Previous').replaceAll('&amp;', '&');
  const next = linkTo(html, 'Next').replaceAll('&amp;', '&');
  assert.equal(prev, '/leaderboards?q=p%26&page=1');
  assert.equal(next, '/leaderboards?q=p%26&page=3');
  assert.match(text(await page(next.slice('/leaderboards'.length))), /Showing 51–52 of 52/);
});

// --- Empty states ---

test('empty state: no ranked players', async () => {
  await addUsers('Alice');
  const html = await page();
  assert.match(text(html), /No ranked players yet\. Players appear after their first rated judged ELO battle\./);
  assert.doesNotMatch(html, /<table|class="pager"|type="search"/);
});

test('empty state: no search matches, with the way back', async () => {
  await addUsers('Alice', 'Bob');
  await fight('Alice', 'Bob');
  const html = await page('?q=zed');
  assert.match(text(html), /No ranked player matches that search\./);
  assert.equal(linkTo(html, 'Show all players'), '/leaderboards');
  assert.match(html, /<input[^>]*type="search"[^>]*value="zed"/);
  assert.doesNotMatch(html, /<table|class="pager"/);
});

// --- Output ---

test('q is escaped in the page', async () => {
  const html = await page(`?q=${encodeURIComponent('"><script>x</script>')}`);
  assert.ok(!html.includes('<script>x'));
  assert.ok(html.includes('&lt;script&gt;x'));
});

test('no email, date of birth, user id, battle id or account status in the page', async () => {
  await addUsers('Alice', 'Bob', 'Carol');
  const battles = [await fight('Alice', 'Bob'), await fight('Alice', 'Carol')];
  await pool.query("UPDATE users SET status = 'banned' WHERE id = $1", [ids.Carol]);
  const html = await page();
  assert.equal(rowsOf(html).length, 2);
  assert.doesNotMatch(html, /@example\.com/i);
  assert.ok(!html.includes(DOB));
  for (const id of [...Object.values(ids), ...battles]) assert.ok(!html.includes(id));
  assert.doesNotMatch(text(html), /Carol|banned|suspended|deleted/i);
});

test('pageOf takes a page size and still defaults to 20', () => {
  assert.deepEqual(pageOf('2', 60), { page: 2, pages: 3, offset: 20, from: 21, to: 40, total: 60 });
  assert.deepEqual(pageOf('2', 60, 25), { page: 2, pages: 3, offset: 25, from: 26, to: 50, total: 60 });
  assert.deepEqual(pageOf('9', 51, 25), { page: 3, pages: 3, offset: 50, from: 51, to: 51, total: 51 });
});
