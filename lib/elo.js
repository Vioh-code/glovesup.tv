// F-C5, F-C6 ELO (slice 2d, Matt, Nov 30, 2026; 01-feature-spec, ELO):
// - start 1000, K = 32 for players and teams;
// - expected score E_a = 1 / (1 + 10^((R_b - R_a) / 400));
// - no draws (judges never pick void): the winner gains
//   round(K * (1 - E_winner)) and the loser loses the same number, so every
//   result is exactly zero-sum in whole numbers;
// - a forfeit uses the same formula: the side that forfeited scores 0;
// - ratings are read when the result lands (row locks), never snapshot at accept;
// - Just for fun and voids never move a rating;
// - pair limits (slice elo-pair-guard, Matt, Dec 21, 2026; lib/pair-guard.js):
//   a battle over R1 (one rated forfeit per pair in 30 days) or R2 (3 rated
//   battles per pair in 30 days) is unrated: no ledger rows, no rating move,
//   battles.elo_unrated_reason says why. The result itself stands.
// eloChange() and stakes() know nothing about players or teams; the teams
// slice reuses them with team ratings. applyResult() writes player rows only
// until then.
const pairGuard = require('./pair-guard');

const K = 32;
const START = 1000;
const SIDES = ['a', 'b'];
const REASONS = ['result', 'forfeit'];

function expectedScore(ra, rb) {
  return 1 / (1 + 10 ** ((rb - ra) / 400));
}

// { deltaA, deltaB } for a result between rating A and rating B.
function eloChange({ ratingA, ratingB, winner, k = K } = {}) {
  if (!Number.isInteger(ratingA) || !Number.isInteger(ratingB)) throw new Error('ratings must be whole numbers');
  if (!SIDES.includes(winner)) throw new Error("winner must be 'a' or 'b'");
  if (!Number.isInteger(k) || k <= 0) throw new Error('K must be a positive whole number');
  const ew = winner === 'a' ? expectedScore(ratingA, ratingB) : expectedScore(ratingB, ratingA);
  const gain = Math.round(k * (1 - ew));
  // `0 - gain` keeps a zero gain from turning into -0.
  return winner === 'a' ? { deltaA: gain, deltaB: 0 - gain } : { deltaA: 0 - gain, deltaB: gain };
}

// What a player gains on a win and loses on a loss (S-B2 "Rating at stake").
function stakes(mine, theirs) {
  return {
    win: eloChange({ ratingA: mine, ratingB: theirs, winner: 'a' }).deltaA,
    loss: eloChange({ ratingA: mine, ratingB: theirs, winner: 'b' }).deltaA,
  };
}

// Moves both players' ratings for a battle that has just been finalized or
// forfeited. Runs in the caller's transaction, which holds the battle row
// lock and has already set the result and finalized_at. Does nothing for Just
// for fun or a void. Locks both users rows in id order (so two battles
// finishing at once wait instead of deadlocking), then checks the pair limits,
// then reads the ratings, adds one ledger row per player and updates the
// cached ratings. A battle that already moved ratings, or was already settled
// as unrated, throws, and the elo_ledger_one_result index refuses a second
// result in the database too: the caller's transaction rolls back.
// Returns { challenger, opponent } deltas, { unrated: reason } when the pair
// limits stop the move, or null when nothing moves.
async function applyResult(client, battleId, reason) {
  if (!REASONS.includes(reason)) throw new Error(`unknown ELO reason ${reason}`);
  const { rows: [b] } = await client.query(
    `SELECT kind, scoring, result, challenger_user_id, opponent_user_id, finalized_at, elo_unrated_reason
     FROM battles WHERE id = $1`, [battleId],
  );
  if (!b) throw new Error('no such battle');
  if (b.scoring !== 'elo') return null;
  if (b.kind !== 'single') throw new Error('team ELO is applied from the teams slice on');
  if (b.result === 'void') return null;
  if (b.result !== 'challenger' && b.result !== 'opponent') throw new Error('battle has no result');
  if (b.elo_unrated_reason) throw new Error('ELO already settled (unrated) for this battle');
  const { rows: done } = await client.query(
    "SELECT 1 FROM elo_ledger WHERE battle_id = $1 AND reason IN ('result', 'forfeit') LIMIT 1", [battleId],
  );
  if (done.length) throw new Error('ELO already applied to this battle');

  const { rows: users } = await client.query(
    'SELECT id, elo_rating FROM users WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE',
    [[b.challenger_user_id, b.opponent_user_id]],
  );
  // Pair limits (R1, R2). A new statement after the users locks: under READ
  // COMMITTED it sees every battle of this pair that settled while this one
  // waited for those locks, so two battles of one pair settling at once can
  // never both be the rated one.
  const history = await pairGuard.pairHistory(client, b.challenger_user_id, b.opponent_user_id, {
    at: b.finalized_at, exclude: battleId,
  });
  const unrated = pairGuard.unratedReason({ priorRated: history.rated, priorForfeits: history.forfeits, reason });
  if (unrated) {
    await client.query('UPDATE battles SET elo_unrated_reason = $2 WHERE id = $1', [battleId, unrated]);
    return { unrated };
  }
  const ratingOf = (id) => users.find((u) => u.id === id).elo_rating;
  const before = { challenger: ratingOf(b.challenger_user_id), opponent: ratingOf(b.opponent_user_id) };
  const { deltaA, deltaB } = eloChange({
    ratingA: before.challenger, ratingB: before.opponent, winner: b.result === 'challenger' ? 'a' : 'b',
  });
  const moves = [
    [b.challenger_user_id, before.challenger, deltaA],
    [b.opponent_user_id, before.opponent, deltaB],
  ];
  for (const [userId, rating, delta] of moves) {
    await client.query(
      `INSERT INTO elo_ledger (subject_type, subject_id, battle_id, rating_before, rating_after, delta, k_factor, reason)
       VALUES ('user', $1, $2, $3, $4, $5, $6, $7)`,
      [userId, battleId, rating, rating + delta, delta, K, reason],
    );
    await client.query('UPDATE users SET elo_rating = $2 WHERE id = $1', [userId, rating + delta]);
  }
  return { challenger: deltaA, opponent: deltaB };
}

// A player's own ledger row for a battle's result or forfeit, or null
// (S-B2 "Rating +N (old → new)").
async function changeFor(db, battleId, userId) {
  const { rows } = await db.query(
    `SELECT rating_before, rating_after, delta FROM elo_ledger
     WHERE battle_id = $1 AND subject_type = 'user' AND subject_id = $2 AND reason IN ('result', 'forfeit')`,
    [battleId, userId],
  );
  return rows[0] || null;
}

module.exports = { K, START, expectedScore, eloChange, stakes, applyResult, changeFor };
