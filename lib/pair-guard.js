// F-C5, F-C6, F-C1 pair limits (slice elo-pair-guard, Matt, Dec 21, 2026;
// 01-feature-spec, ELO and Call outs). They stop two players farming rating
// off each other with call outs and forfeits:
// - R1: one rated forfeit per pair in any WINDOW_DAYS (either reason, either side);
// - R2: at most MAX_RATED_BATTLES rated battles per pair in any WINDOW_DAYS,
//   judged or forfeited;
// - R3: at most MAX_OPEN_ELO ELO call out or battle per pair, proposed or in play.
// R1 and R2 are applied where ratings move, in applyResult() (lib/elo.js): a
// battle over a limit still ends normally but writes no ledger rows and moves
// no rating, and battles.elo_unrated_reason says why. Pages only warn
// (preview), never block. R3 is checked by the call out routes.
// "Rated" means the battle has its result or forfeit ledger rows. The window
// is counted back from the battle's finalized_at: a battle counts when its
// finalized_at is later than that minus WINDOW_DAYS (exactly WINDOW_DAYS
// before does not count). Unrated battles never count, so they never extend it.
// Locks: lockPair() takes a transaction-level advisory lock on the pair, in
// the two-int4 form (PAIR_LOCK_SPACE, hash of "least:greatest"). User ids are
// uuids, so they cannot be the two keys; the ':' keeps two ids from running
// together, and the two-key form keeps these locks apart from the one-key
// locks used elsewhere (the worker, the call out creator). Order: battle row
// lock first (when the caller holds one), then the pair lock. Settlement
// never takes the pair lock; it relies on the users row locks instead.
// No database module at load: lib/labels.js reads the constants below.
const WINDOW_DAYS = 30;
const MAX_RATED_FORFEITS = 1;
const MAX_RATED_BATTLES = 3;
const MAX_OPEN_ELO = 1;
const UNRATED_REASONS = ['pair_forfeit_limit', 'pair_battle_limit'];
const PAIR_LOCK_SPACE = 20261221; // first key of the two-int4 advisory lock
const DAY_MS = 24 * 3600 * 1000;
const REASONS = ['result', 'forfeit'];

const count = (n) => Number.isInteger(n) && n >= 0;

// Why a battle settling now with `reason` ('result' or 'forfeit') moves no
// rating, or null when it is rated. priorRated and priorForfeits: the pair's
// other rated battles, and rated forfeits among them, in the window.
function unratedReason({ priorRated, priorForfeits, reason } = {}) {
  if (!count(priorRated) || !count(priorForfeits) || priorForfeits > priorRated) {
    throw new Error('unratedReason: counts must be whole numbers, forfeits no more than battles');
  }
  if (!REASONS.includes(reason)) throw new Error(`unratedReason: unknown reason ${reason}`);
  if (reason === 'forfeit' && priorForfeits >= MAX_RATED_FORFEITS) return 'pair_forfeit_limit';
  if (priorRated >= MAX_RATED_BATTLES) return 'pair_battle_limit';
  return null;
}

// Counts and lift dates from the pair's rated battles in the window, newest
// first ({ finalized_at, forfeit }). forfeitUntil: from then a forfeit is rated
// again; battleUntil: from then any battle is. Null when that limit is not hit.
function limitsFrom(rows) {
  const lift = (d) => new Date(d.getTime() + WINDOW_DAYS * DAY_MS);
  const forfeits = rows.filter((r) => r.forfeit);
  return {
    rated: rows.length,
    forfeits: forfeits.length,
    forfeitUntil: forfeits.length >= MAX_RATED_FORFEITS ? lift(forfeits[MAX_RATED_FORFEITS - 1].finalized_at) : null,
    battleUntil: rows.length >= MAX_RATED_BATTLES ? lift(rows[MAX_RATED_BATTLES - 1].finalized_at) : null,
  };
}

// The pair's rated ELO battles in the window ending at `at` (null: the
// database clock), leaving out `exclude`. Uses the battles_elo_pair index.
async function pairHistory(db, a, b, { at = null, exclude = null } = {}) {
  const { rows } = await db.query(
    `SELECT bt.finalized_at, bt.status = 'forfeited' AS forfeit
     FROM battles bt
     WHERE bt.scoring = 'elo' AND bt.kind = 'single'
       AND least(bt.challenger_user_id, bt.opponent_user_id) = least($1::uuid, $2::uuid)
       AND greatest(bt.challenger_user_id, bt.opponent_user_id) = greatest($1::uuid, $2::uuid)
       AND bt.finalized_at > coalesce($3::timestamptz, now()) - make_interval(days => ${WINDOW_DAYS})
       AND bt.id IS DISTINCT FROM $4::uuid
       AND EXISTS (SELECT 1 FROM elo_ledger l WHERE l.battle_id = bt.id AND l.reason IN ('result', 'forfeit'))
     ORDER BY bt.finalized_at DESC, bt.id`,
    [a, b, at, exclude],
  );
  return limitsFrom(rows);
}

// How many ELO call outs or battles between the pair are open: proposed or in
// play (any status not past, so a later `stuck` counts too), leaving out
// `exclude`. inPlayOnly: leave out proposed ones (the accept check).
async function openElo(db, a, b, { exclude = null, inPlayOnly = false } = {}) {
  const { PAST } = require('./battles'); // loaded here, not at the top (see above)
  const { rows: [r] } = await db.query(
    `SELECT count(*)::int AS n FROM battles
     WHERE scoring = 'elo' AND kind = 'single'
       AND least(challenger_user_id, opponent_user_id) = least($1::uuid, $2::uuid)
       AND greatest(challenger_user_id, opponent_user_id) = greatest($1::uuid, $2::uuid)
       AND status <> ALL($3::battle_status[])
       AND ($5 OR status <> 'proposed')
       AND id IS DISTINCT FROM $4::uuid`,
    [a, b, PAST, exclude, !inPlayOnly],
  );
  return r.n;
}
// R3: true when one more ELO call out between the pair would be over the cap.
const atOpenLimit = async (db, a, b, opts) => (await openElo(db, a, b, opts)) >= MAX_OPEN_ELO;

// Takes the pair's advisory lock until the end of the caller's transaction.
async function lockPair(client, a, b) {
  await client.query(
    `SELECT pg_advisory_xact_lock($3::int4,
       hashtext(least($1::uuid, $2::uuid)::text || ':' || greatest($1::uuid, $2::uuid)::text))`,
    [a, b, PAIR_LOCK_SPACE],
  );
}

module.exports = {
  WINDOW_DAYS,
  MAX_RATED_FORFEITS,
  MAX_RATED_BATTLES,
  MAX_OPEN_ELO,
  UNRATED_REASONS,
  PAIR_LOCK_SPACE,
  unratedReason,
  limitsFrom,
  pairHistory,
  openElo,
  atOpenLimit,
  lockPair,
};
