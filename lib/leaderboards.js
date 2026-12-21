// S-P2, F-F1 public leaderboard, players only (Matt, Dec 21, 2026). Read-only.
// - a player appears with at least 1 rated judged ELO battle whose result still
//   stands: a ledger row with reason 'result' on a battle that is finalized
//   with a winner. Forfeits and unrated battles alone do not qualify;
// - only active accounts, filtered before the ranks are given (no gaps);
// - W–L counts rated ELO battles (those with ledger rows), forfeits included.
//   The winner is the current battles.result, never the ledger's delta, which
//   can round to 0. Wins and losses are counted one by one, not subtracted: a
//   result later reversed to void is neither;
// - reversal rows (F-H6, not built) are never joined, so a reversed battle
//   counts once, for its current winner. This relies on a reversal updating
//   battles.result and users.elo_rating (OPEN_ITEMS, Result reversal);
// - the rating is users.elo_rating, as everywhere else.
const { pool } = require('../db');
const { pageOf } = require('./profiles');

const PAGE_SIZE = 25;
const USERNAME_MAX = 20;

// The rank is given over everyone, before the search filter and paging.
const RANKED = `WITH record AS (
  SELECT l.subject_id AS user_id,
         count(*) FILTER (WHERE (b.result = 'challenger' AND b.challenger_user_id = l.subject_id)
                             OR (b.result = 'opponent'   AND b.opponent_user_id   = l.subject_id))::int AS wins,
         count(*) FILTER (WHERE (b.result = 'challenger' AND b.opponent_user_id   = l.subject_id)
                             OR (b.result = 'opponent'   AND b.challenger_user_id = l.subject_id))::int AS losses,
         count(*) FILTER (WHERE l.reason = 'result' AND b.status = 'finalized') AS judged
  FROM elo_ledger l
  JOIN battles b ON b.id = l.battle_id
  WHERE l.subject_type = 'user' AND l.reason IN ('result', 'forfeit')
    AND b.kind = 'single' AND b.scoring = 'elo'
    AND b.status IN ('finalized', 'forfeited')
    AND b.result IN ('challenger', 'opponent')
  GROUP BY l.subject_id
), ranked AS (
  SELECT row_number() OVER (ORDER BY u.elo_rating DESC, r.wins DESC, u.created_at, u.id)::int AS rank,
         u.username, u.elo_rating AS rating, r.wins, r.losses
  FROM record r
  JOIN users u ON u.id = r.user_id
  WHERE u.status = 'active' AND r.judged > 0
)`;
// $1: null, or a LIKE pattern from likePattern(). '\\' here is one backslash in
// the SQL; a single one would reach Postgres as ESCAPE '' and turn escaping off.
const MATCHES = "WHERE $1::text IS NULL OR lower(username) LIKE lower($1) ESCAPE '\\'";
const PAGE_SQL = `${RANKED}
SELECT rank, username, rating, wins, losses FROM ranked
${MATCHES}
ORDER BY rank LIMIT ${PAGE_SIZE} OFFSET $2`;
const COUNT_SQL = `${RANKED}
SELECT count(*)::int AS n FROM ranked
${MATCHES}`;

// A "contains" pattern with %, _ and \ matched literally.
const likePattern = (q) => `%${q.replace(/[\\%_]/g, '\\$&')}%`;

// One page for raw ?q and ?page values: { q, rows, paging }. q is the trimmed
// search, '' for none (missing, blank, or not a single string). A search that
// cannot match any username (too long, or with a NUL byte, which Postgres
// refuses with an error) finds nothing without asking the database.
async function leaderboard(rawQ, rawPage) {
  const q = typeof rawQ === 'string' ? rawQ.trim() : '';
  if (q.length > USERNAME_MAX || q.includes('\0')) return { q, rows: [], paging: pageOf(rawPage, 0, PAGE_SIZE) };
  const pattern = q ? likePattern(q) : null;
  const { rows: [{ n }] } = await pool.query(COUNT_SQL, [pattern]);
  const paging = pageOf(rawPage, n, PAGE_SIZE);
  const { rows } = await pool.query(PAGE_SQL, [pattern, paging.offset]);
  return { q, rows, paging };
}

module.exports = { leaderboard, PAGE_SQL, COUNT_SQL };
