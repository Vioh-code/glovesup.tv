// Slice elo-pair-guard, Matt, Dec 21, 2026 (02-data-model, battles; 01-feature-spec, ELO).
// Adds battles.elo_unrated_reason: null, or why an ELO battle's result moved
// no rating because of the pair limits in lib/pair-guard.js:
//   pair_forfeit_limit  the pair already had a rated forfeit in the 30 days before;
//   pair_battle_limit   the pair already had 3 rated battles in the 30 days before.
// An unrated battle has no ledger rows; this column is its only record.
// - CHECK battles_elo_unrated: only on ELO battles that have ended. Voided is
//   allowed as well as finalized and forfeited, so a later void (a reversal,
//   F-H6) never fails on it; the reason stays as the record of how the result
//   was settled when it landed;
// - index battles_elo_pair: the pair lookups (either player order) by finalized_at.
// Safe to run before the code deploys: the column is nullable with no default
// (no table rewrite), every existing row is null and passes the CHECK, and the
// old code never reads or writes it.
// Down refuses while any battle has a reason, since it would lose that record.

exports.up = (pgm) => {
  pgm.addColumn('battles', { elo_unrated_reason: { type: 'text' } });
  pgm.addConstraint('battles', 'battles_elo_unrated', {
    check: `elo_unrated_reason IS NULL OR (elo_unrated_reason IN ('pair_forfeit_limit', 'pair_battle_limit')
            AND scoring = 'elo' AND status IN ('finalized', 'forfeited', 'voided'))`,
  });
  pgm.sql(`CREATE INDEX battles_elo_pair ON battles
           (least(challenger_user_id, opponent_user_id), greatest(challenger_user_id, opponent_user_id), finalized_at)
           WHERE scoring = 'elo' AND kind = 'single'`);
};

exports.down = (pgm) => {
  pgm.sql(`DO $$
    DECLARE n integer;
    BEGIN
      SELECT count(*) INTO n FROM battles WHERE elo_unrated_reason IS NOT NULL;
      IF n > 0 THEN
        RAISE EXCEPTION 'unrated battles exist (%). Down would lose why they moved no rating. Stop and ask.', n;
      END IF;
    END $$`);
  pgm.sql('DROP INDEX battles_elo_pair');
  pgm.dropConstraint('battles', 'battles_elo_unrated');
  pgm.dropColumn('battles', 'elo_unrated_reason');
};
