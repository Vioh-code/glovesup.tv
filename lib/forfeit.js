// F-C6 forfeit: the one place that writes a forfeited result (moved out of
// closeSubmissions in lib/worker.js, unchanged).
const { TOUCH_SQL } = require('./battles');
const { applyResult } = require('./elo');
const { LIVE } = require('./panel');

// Ends a 1v1 as a forfeit by the player `by`: the other side wins. Caller holds
// the battle row lock, then the slot row lock (`slot` is that row), and has
// checked that the battle may be forfeited and that `by` is one of its players.
// `reason`: forfeit_reason. `at`: when the result became final; null means the
// submission due time (the worker's missed due date).
async function applyForfeit(client, b, slot, { by, reason, at = null }) {
  if (by !== slot.challenger_user_id && by !== slot.opponent_user_id) {
    throw new Error('forfeit: `by` is not a player in this battle');
  }
  const winner = by === slot.challenger_user_id ? 'opponent' : 'challenger';
  await client.query(
    `UPDATE submissions SET locked_at = $2 WHERE slot_id = $1 AND status IN ${LIVE} AND locked_at IS NULL`,
    [slot.id, at || b.submissions_due_at],
  );
  await client.query('UPDATE battle_slots SET result = $2 WHERE id = $1', [slot.id, winner]);
  await client.query(
    `UPDATE battles SET status = 'forfeited', forfeited_by = $2, forfeit_reason = $4, result = $3,
            finalized_at = coalesce($5::timestamptz, submissions_due_at), ${TOUCH_SQL}
     WHERE id = $1`,
    [b.id, by, winner, reason, at],
  );
  // Slice 2d: an ELO forfeit moves both ratings, in this same transaction
  // (reason 'forfeit', the side that forfeited loses, normal formula).
  await applyResult(client, b.id, 'forfeit');
}

module.exports = { applyForfeit };
