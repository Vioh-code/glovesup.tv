// Slice 2d (ELO), the pure math (01-feature-spec, ELO; Matt, Nov 30, 2026):
// - expected score E_a = 1 / (1 + 10^((R_b - R_a) / 400));
// - K = 32 for players and teams; start 1000;
// - no draws: the winner gains round(K * (1 - E_winner)), the loser loses the
//   same number (exactly zero-sum, integers only);
// - the same function serves players and teams (the teams slice reuses it).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { K, START, expectedScore, eloChange, stakes } = require('../lib/elo');

const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg}: ${a} vs ${b}`);

// 1
test('expected score: 0.5 at equal ratings, and the two sides always add to 1', () => {
  assert.equal(K, 32);
  assert.equal(START, 1000);
  close(expectedScore(1000, 1000), 0.5, 'equal');
  close(expectedScore(1400, 1000), 1 / 1.1, '+400');
  for (const a of [600, 1000, 1234, 1400, 2000]) {
    for (const b of [600, 999, 1000, 1401, 2000]) close(expectedScore(a, b) + expectedScore(b, a), 1, `${a}/${b}`);
  }
});

// 2
test('1000 vs 1000: the winner gets +16 and the loser -16', () => {
  assert.deepEqual(eloChange({ ratingA: 1000, ratingB: 1000, winner: 'a' }), { deltaA: 16, deltaB: -16 });
  assert.deepEqual(eloChange({ ratingA: 1000, ratingB: 1000, winner: 'b' }), { deltaA: -16, deltaB: 16 });
});

// 3
test('band edge, 1400 vs 1000: the favourite winning gives +3 / -3, the underdog winning +29 / -29', () => {
  assert.deepEqual(eloChange({ ratingA: 1400, ratingB: 1000, winner: 'a' }), { deltaA: 3, deltaB: -3 });
  assert.deepEqual(eloChange({ ratingA: 1400, ratingB: 1000, winner: 'b' }), { deltaA: -29, deltaB: 29 });
});

// 4 Checked by hand: E(1200 vs 1000) = 0.75975; 32 * 0.24025 = 7.69 -> 8; 32 * 0.75975 = 24.31 -> 24.
test('reference table, checked by hand, including the rounding direction', () => {
  const table = [
    [1200, 1000, 'a', 8, -8],
    [1200, 1000, 'b', -24, 24],
    [1000, 1200, 'a', 24, -24],
    [1016, 1200, 'a', 24, -24], // E = 0.2575; 32 * 0.7425 = 23.76 -> 24
    [1024, 1000, 'a', 15, -15], // E = 0.5345; 32 * 0.4655 = 14.90 -> 15
    [1100, 1000, 'a', 12, -12], // E = 0.6401; 32 * 0.3599 = 11.52 -> 12
    [1050, 1000, 'b', -18, 18], // E_b = 0.4285; 32 * 0.5715 = 18.29 -> 18
  ];
  for (const [ratingA, ratingB, winner, deltaA, deltaB] of table) {
    assert.deepEqual(eloChange({ ratingA, ratingB, winner }), { deltaA, deltaB }, `${ratingA} vs ${ratingB}, ${winner} wins`);
  }
});

// 5
test('zero-sum and whole numbers across a grid of ratings, for both winners', () => {
  for (let a = 500; a <= 2100; a += 37) {
    for (let b = 500; b <= 2100; b += 53) {
      for (const winner of ['a', 'b']) {
        const { deltaA, deltaB } = eloChange({ ratingA: a, ratingB: b, winner });
        assert.ok(Number.isInteger(deltaA) && Number.isInteger(deltaB), `${a}/${b}`);
        assert.equal(deltaA + deltaB, 0, `${a}/${b}`);
        const won = winner === 'a' ? deltaA : deltaB;
        assert.ok(won >= 0 && won <= 32, `${a}/${b} ${winner}: ${won}`);
      }
    }
  }
});

// 6
test('K defaults to 32; an explicit K is used', () => {
  assert.deepEqual(eloChange({ ratingA: 1000, ratingB: 1000, winner: 'a' }), { deltaA: 16, deltaB: -16 });
  assert.deepEqual(eloChange({ ratingA: 1000, ratingB: 1000, winner: 'a', k: 16 }), { deltaA: 8, deltaB: -8 });
  assert.deepEqual(eloChange({ ratingA: 1400, ratingB: 1000, winner: 'b', k: 64 }), { deltaA: -58, deltaB: 58 });
});

// 7
test('stakes: what the viewer gains on a win and loses on a loss', () => {
  assert.deepEqual(stakes(1000, 1200), { win: 24, loss: -8 });
  assert.deepEqual(stakes(1200, 1000), { win: 8, loss: -24 });
  assert.deepEqual(stakes(1000, 1000), { win: 16, loss: -16 });
});

// 8
test('non-whole ratings, a bad winner or a bad K throw', () => {
  for (const bad of [
    { ratingA: 1000.5, ratingB: 1000, winner: 'a' },
    { ratingA: '1000', ratingB: 1000, winner: 'a' },
    { ratingA: 1000, ratingB: null, winner: 'a' },
    { ratingA: 1000, ratingB: 1000, winner: 'draw' },
    { ratingA: 1000, ratingB: 1000 },
    { ratingA: 1000, ratingB: 1000, winner: 'a', k: 0 },
  ]) assert.throws(() => eloChange(bad), undefined, JSON.stringify(bad));
  assert.throws(() => stakes(1000, NaN));
});
