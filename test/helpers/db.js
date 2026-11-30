// Test cleanup only. Battles, slots, submissions, judge assignments, judgments
// and ELO ledger rows are never deleted by the app (02-data-model: Keep). The
// ledger is append-only (a trigger refuses DELETE) and battles with ledger rows
// cannot be deleted (RESTRICT), so tests truncate instead: TRUNCATE fires no
// row triggers, and CASCADE clears every table that points at battles
// (slots, submissions, judge assignments, judgments, elo_ledger) whichever
// of them exist. user_roles rows go with their user (ON DELETE CASCADE).
async function clearBattles(pool) {
  await pool.query('TRUNCATE battles CASCADE');
}

module.exports = { clearBattles };
