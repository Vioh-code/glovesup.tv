// S-P3, F-F2 player profile: rating, record and battle log. Read-only.
// - the record and the log cover the same battles: finished 1v1s with a winner
//   (finalized or forfeited). Voids, call outs and battles in play are in neither;
// - a forfeit is a loss for the side that forfeited and a win for the other, on
//   ELO and Just for fun battles alike (Matt, Dec 18, 2026). Who forfeited comes
//   from battles.forfeited_by: the ledger's reason is 'forfeit' on both rows;
// - the current rating is users.elo_rating, the cached copy of the latest ledger
//   row that the dashboard, stakes and applyResult() also read. Rating changes
//   are the stored elo_ledger values. Nothing here calculates ELO;
// - columns are named one by one, so email and date of birth never get near a view.
const { pool } = require('../db');

const PAGE_SIZE = 20;
const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;

// $1 is the profile's user id in both queries below.
const WON = "(b.result = 'challenger') = (b.challenger_user_id = $1)";
const FINISHED = `b.kind = 'single' AND (b.challenger_user_id = $1 OR b.opponent_user_id = $1)
  AND b.status IN ('finalized', 'forfeited') AND b.result IN ('challenger', 'opponent')`;

// { id, username, glover_name, elo_rating }, or null for an unknown, malformed
// or deleted username. Banned and suspended members show as normal.
async function findProfile(username) {
  if (typeof username !== 'string' || !USERNAME_RE.test(username)) return null;
  const { rows } = await pool.query(
    `SELECT id, username, glover_name, elo_rating FROM users
     WHERE lower(username) = lower($1) AND status <> 'deleted'`,
    [username],
  );
  return rows[0] || null;
}

async function recordFor(userId) {
  const { rows: [r] } = await pool.query(
    `SELECT count(*)::int AS battles,
            count(*) FILTER (WHERE won)::int AS wins,
            count(*) FILTER (WHERE NOT won)::int AS losses,
            count(*) FILTER (WHERE forfeited_by = $1)::int AS forfeits,
            count(*) FILTER (WHERE scoring = 'elo' AND won)::int AS elo_wins,
            count(*) FILTER (WHERE scoring = 'elo' AND NOT won)::int AS elo_losses,
            count(*) FILTER (WHERE scoring = 'fun' AND won)::int AS fun_wins,
            count(*) FILTER (WHERE scoring = 'fun' AND NOT won)::int AS fun_losses
     FROM (SELECT b.scoring, b.forfeited_by, ${WON} AS won FROM battles b WHERE ${FINISHED}) t`,
    [userId],
  );
  return r;
}

// Which page of `total` rows to show for a raw ?page value. Anything but a
// whole number of 1 or more is page 1; past the end is the last page. The
// clamp runs before the offset is worked out, so no value can overflow it.
// `size`: rows per page (the leaderboard uses its own).
function pageOf(raw, total, size = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(total / size));
  const asked = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : 1;
  const page = Math.min(Math.max(1, asked), pages);
  const offset = (page - 1) * size;
  return { page, pages, offset, from: offset + 1, to: Math.min(offset + size, total), total };
}

// One page of finished battles, newest first. finalized_at is never null on
// these rows (CHECKs battles_forfeit and battles_finalized_result) and a user
// with battles cannot be hard-deleted (foreign keys), so the JOIN drops nothing.
// opponent_name is null when that account is deleted (Hung Up). The reason
// filter keeps later reversal rows (F-H6) from repeating a battle.
async function battleLog(userId, offset) {
  const { rows } = await pool.query(
    `SELECT b.id, b.scoring, b.status, b.finalized_at, b.elo_unrated_reason, ${WON} AS won,
            CASE WHEN o.status <> 'deleted' THEN o.username END AS opponent_name,
            l.rating_before, l.rating_after, l.delta
     FROM battles b
     JOIN users o ON o.id = CASE WHEN b.challenger_user_id = $1 THEN b.opponent_user_id ELSE b.challenger_user_id END
     LEFT JOIN elo_ledger l ON l.battle_id = b.id AND l.subject_type = 'user' AND l.subject_id = $1
                           AND l.reason IN ('result', 'forfeit')
     WHERE ${FINISHED}
     ORDER BY b.finalized_at DESC, b.id DESC
     LIMIT $2 OFFSET $3`,
    [userId, PAGE_SIZE, offset],
  );
  return rows;
}

module.exports = { findProfile, recordFor, battleLog, pageOf };
