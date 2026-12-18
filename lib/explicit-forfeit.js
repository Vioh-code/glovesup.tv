// F-C6 the Forfeit button (S-B2, S-B6): who may forfeit and when. The result
// and the rating move are written by applyForfeit() in lib/forfeit.js, the
// same code the worker uses for a missed due date. Decisions (Matt, Dec 18, 2026):
// - only the battle's two players, each for their own side;
// - while the battle is in play (judging too: picks already in stay stored,
//   private and unused);
// - not once the due date has passed with a video missing: the worker decides
//   that battle, so a click never turns a void into a loss.
// Lock order, the same as closeSubmissions and finalize: battle row
// (withBattle), then the slot row (here), then both users rows in id order
// (applyResult). Pinned by the "lock order" test in test/forfeit.test.js.
const { pool } = require('../db');
const { IN_PLAY, PANEL_OPEN, videosLockedSql, withBattle } = require('./panel');
const { applyForfeit } = require('./forfeit');

// Why this battle (a battles row) cannot be forfeited now, or null:
// 'notStarted' (never accepted), 'over', or 'pastDue'. `db` is the caller's
// client when it holds the battle lock.
async function whyNot(b, { db = pool, now = new Date() } = {}) {
  if (!b.accepted_at) return 'notStarted';
  if (!IN_PLAY.includes(b.status)) return 'over';
  if (PANEL_OPEN.includes(b.status) && b.submissions_due_at <= now) {
    const { rows: [{ videos_in: videosIn }] } = await db.query(`SELECT ${videosLockedSql('$1')} AS videos_in`, [b.id]);
    if (!videosIn) return 'pastDue';
  }
  return null;
}

// Forfeits the battle for this player. Returns 'done', 'same' (a repeat of
// their own forfeit), 'notFound' (not a player, or no such battle), or a
// whyNot key. Everything is checked under the battle lock.
async function forfeit(battleId, userId) {
  return withBattle(battleId, async (client, b) => {
    if (!b) return 'notFound';
    if (b.kind !== 'single') throw new Error('team battles are forfeited from the teams slice on');
    if (userId !== b.challenger_user_id && userId !== b.opponent_user_id) return 'notFound';
    if (b.status === 'forfeited' && b.forfeit_reason === 'explicit' && b.forfeited_by === userId) return 'same';
    const now = new Date(); // read after the lock is taken, so waiting for it counts
    const why = await whyNot(b, { db: client, now });
    if (why) return why;
    const { rows: [slot] } = await client.query('SELECT * FROM battle_slots WHERE battle_id = $1 FOR UPDATE', [b.id]);
    await applyForfeit(client, b, slot, { by: userId, reason: 'explicit', at: now });
    return 'done';
  });
}

module.exports = { whyNot, forfeit };
