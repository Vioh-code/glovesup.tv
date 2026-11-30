// Slice 2d (ELO), Matt, Nov 30, 2026. Adds elo_ledger (02-data-model, section 3):
// - append-only: a trigger refuses UPDATE and DELETE (TRUNCATE is left for
//   test cleanup; the app never truncates);
// - one `result` or `forfeit` row per battle and subject (partial unique
//   index), so a battle can never move a rating twice. Reversal and
//   adjustment rows (F-H6) are not limited by it;
// - battle_id is null exactly on `adjustment` rows; battles with ledger rows
//   cannot be deleted (RESTRICT);
// - subject_id has no foreign key: it points at users or, from the teams
//   slice, teams;
// - created_at defaults to clock_timestamp(), read after the row locks are
//   taken, so a later row never carries an earlier time than the one before.
// Guard: ELO battles finalized or forfeited before this slice would have no
// ledger rows. Production must have none (rule: no ELO call outs in
// production until slice 2d is live) and the dev box had none on Nov 30. If
// any exist the migration stops and changes nothing.

exports.up = (pgm) => {
  pgm.sql(`DO $$
    DECLARE n integer;
    BEGIN
      SELECT count(*) INTO n FROM battles WHERE scoring = 'elo' AND status IN ('finalized', 'forfeited');
      IF n > 0 THEN
        RAISE EXCEPTION 'ELO battles finalized before slice 2d exist (%). Stop and ask.', n;
      END IF;
    END $$`);

  pgm.createTable('elo_ledger', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    subject_type: { type: 'text', notNull: true },
    subject_id: { type: 'uuid', notNull: true },
    battle_id: { type: 'uuid', references: 'battles', onDelete: 'RESTRICT' },
    rating_before: { type: 'integer', notNull: true },
    rating_after: { type: 'integer', notNull: true },
    delta: { type: 'integer', notNull: true },
    k_factor: { type: 'integer', notNull: true },
    reason: { type: 'text', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('clock_timestamp()') },
    created_by: { type: 'uuid', references: 'users', onDelete: 'RESTRICT' },
  });
  pgm.addConstraint('elo_ledger', 'elo_ledger_subject_type', { check: "subject_type IN ('user', 'team')" });
  pgm.addConstraint('elo_ledger', 'elo_ledger_reason', {
    check: "reason IN ('result', 'forfeit', 'appeal_reversal', 'adjustment')",
  });
  pgm.addConstraint('elo_ledger', 'elo_ledger_delta', { check: 'delta = rating_after - rating_before' });
  pgm.addConstraint('elo_ledger', 'elo_ledger_battle', { check: "(reason = 'adjustment') = (battle_id IS NULL)" });
  pgm.createIndex('elo_ledger', ['battle_id', 'subject_type', 'subject_id'], {
    name: 'elo_ledger_one_result', unique: true, where: "reason IN ('result', 'forfeit')",
  });
  pgm.createIndex('elo_ledger', ['subject_type', 'subject_id', 'created_at'], { name: 'elo_ledger_subject' });
  pgm.createIndex('elo_ledger', 'battle_id', { name: 'elo_ledger_battle_id' });

  pgm.sql(`CREATE FUNCTION elo_ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'elo_ledger is append-only';
    END $$`);
  pgm.sql(`CREATE TRIGGER elo_ledger_append_only BEFORE UPDATE OR DELETE ON elo_ledger
           FOR EACH ROW EXECUTE FUNCTION elo_ledger_append_only()`);
};

exports.down = (pgm) => {
  pgm.sql('DROP TRIGGER elo_ledger_append_only ON elo_ledger');
  pgm.sql('DROP FUNCTION elo_ledger_append_only()');
  pgm.dropTable('elo_ledger');
};
