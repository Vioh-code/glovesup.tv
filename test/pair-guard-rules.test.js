// Slice elo-pair-guard (F-C5, F-C6, F-C1; Matt, Dec 21, 2026): the pair limits
// that stop two players farming rating off each other. Pure rules only; the
// database side is in test/pair-guard.test.js.
// - R1: one rated forfeit per pair in any 30 days;
// - R2: at most 3 rated battles per pair in any 30 days, forfeits included;
// - R3: at most 1 ELO call out or battle per pair, proposed or in play.
// A battle over a limit still ends normally; it just moves no rating.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const guard = require('../lib/pair-guard');

test('the window and limits are named constants: 30 days, 1 forfeit, 3 battles, 1 open ELO call out', () => {
  assert.equal(guard.WINDOW_DAYS, 30);
  assert.equal(guard.MAX_RATED_FORFEITS, 1);
  assert.equal(guard.MAX_RATED_BATTLES, 3);
  assert.equal(guard.MAX_OPEN_ELO, 1);
  assert.deepEqual(guard.UNRATED_REASONS, ['pair_forfeit_limit', 'pair_battle_limit']);
});

test('R1: the first forfeit is rated; with a rated forfeit already in the window the next is unrated', () => {
  assert.equal(guard.unratedReason({ priorRated: 0, priorForfeits: 0, reason: 'forfeit' }), null);
  assert.equal(guard.unratedReason({ priorRated: 1, priorForfeits: 1, reason: 'forfeit' }), 'pair_forfeit_limit');
  assert.equal(guard.unratedReason({ priorRated: 2, priorForfeits: 1, reason: 'forfeit' }), 'pair_forfeit_limit');
});

test('R1 is about forfeits only: a judged result after a rated forfeit is rated', () => {
  assert.equal(guard.unratedReason({ priorRated: 1, priorForfeits: 1, reason: 'result' }), null);
  assert.equal(guard.unratedReason({ priorRated: 2, priorForfeits: 1, reason: 'result' }), null);
});

test('R2: up to 3 rated battles of any kind; the 4th is unrated, judged or forfeit', () => {
  assert.equal(guard.unratedReason({ priorRated: 2, priorForfeits: 0, reason: 'result' }), null);
  assert.equal(guard.unratedReason({ priorRated: 2, priorForfeits: 0, reason: 'forfeit' }), null);
  assert.equal(guard.unratedReason({ priorRated: 3, priorForfeits: 0, reason: 'result' }), 'pair_battle_limit');
  assert.equal(guard.unratedReason({ priorRated: 3, priorForfeits: 0, reason: 'forfeit' }), 'pair_battle_limit');
  assert.equal(guard.unratedReason({ priorRated: 7, priorForfeits: 0, reason: 'result' }), 'pair_battle_limit');
});

test('both limits hit by a forfeit: the forfeit limit is the reason given', () => {
  assert.equal(guard.unratedReason({ priorRated: 3, priorForfeits: 1, reason: 'forfeit' }), 'pair_forfeit_limit');
  assert.equal(guard.unratedReason({ priorRated: 3, priorForfeits: 1, reason: 'result' }), 'pair_battle_limit');
});

test('bad input throws', () => {
  const bad = [
    {},
    { priorRated: -1, priorForfeits: 0, reason: 'result' },
    { priorRated: 1.5, priorForfeits: 0, reason: 'result' },
    { priorRated: 1, priorForfeits: 2, reason: 'result' }, // more forfeits than rated battles
    { priorRated: 0, priorForfeits: 0, reason: 'void' },
    { priorRated: '0', priorForfeits: 0, reason: 'result' },
  ];
  for (const input of bad) assert.throws(() => guard.unratedReason(input), undefined, JSON.stringify(input));
});

test('limitsFrom: the dates each limit lifts, from rated battles newest first', () => {
  const day = 24 * 3600 * 1000;
  const t = (d) => new Date(Date.UTC(2026, 11, 1) + d * day);
  const lift = (d) => new Date(t(d).getTime() + 30 * day);
  // No history: nothing to lift.
  assert.deepEqual(guard.limitsFrom([]), { rated: 0, forfeits: 0, forfeitUntil: null, battleUntil: null });
  // One rated forfeit on day 5: forfeits are unrated until day 35.
  assert.deepEqual(guard.limitsFrom([{ finalized_at: t(5), forfeit: true }]),
    { rated: 1, forfeits: 1, forfeitUntil: lift(5), battleUntil: null });
  // Three rated battles on days 9, 4 and 2 (newest first): a battle is rated again
  // once the oldest of the three leaves the window, day 32.
  const three = [{ finalized_at: t(9), forfeit: false }, { finalized_at: t(4), forfeit: true }, { finalized_at: t(2), forfeit: false }];
  assert.deepEqual(guard.limitsFrom(three), { rated: 3, forfeits: 1, forfeitUntil: lift(4), battleUntil: lift(2) });
  // Four: still the third newest decides (day 4).
  const four = [{ finalized_at: t(10), forfeit: false }, ...three];
  assert.equal(guard.limitsFrom(four).battleUntil.getTime(), lift(4).getTime());
});
