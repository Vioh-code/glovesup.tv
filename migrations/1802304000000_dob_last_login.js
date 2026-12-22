// Slice dob-last-login, Matt, Dec 22, 2026 (F-A1, F-A2; 02-data-model, users).
// - Dates of birth are no longer stored. Dropping users.dob_encrypted erases
//   every stored date and makes storing one impossible; age_gate_passed stays
//   as the only record of the age check. The CHECK users_live_account_fields
//   named the column, so it is replaced by the same rule without it.
// - users.last_login_at: when the person last logged in. Null until the first
//   login after this migration. No index: nothing searches by it.
// Runs BEFORE the new code deploys. Until then the old code cannot register
// anyone (its INSERT names dob_encrypted: a 500, nothing saved). Everything
// else in the old code never touches the column.
// Postgres leaves the dropped bytes in the table file until the table is
// rewritten: run VACUUM FULL users afterwards (it cannot run in a migration's
// transaction).
//
// Down cannot restore dates. Live accounts get a one-byte placeholder so the
// original CHECK holds; the old code never decrypts the column. The last login
// times are lost.

exports.up = (pgm) => {
  pgm.dropConstraint('users', 'users_live_account_fields');
  pgm.dropColumn('users', 'dob_encrypted');
  pgm.addConstraint('users', 'users_live_account_fields', {
    check: `status = 'deleted' OR (email IS NOT NULL AND password_hash IS NOT NULL
            AND terms_accepted_at IS NOT NULL)`,
  });
  pgm.addColumn('users', { last_login_at: { type: 'timestamptz' } });
};

exports.down = (pgm) => {
  pgm.dropColumn('users', 'last_login_at');
  pgm.dropConstraint('users', 'users_live_account_fields');
  pgm.addColumn('users', { dob_encrypted: { type: 'bytea' } });
  pgm.sql("UPDATE users SET dob_encrypted = '\\x00' WHERE status <> 'deleted'");
  pgm.addConstraint('users', 'users_live_account_fields', {
    check: `status = 'deleted' OR (email IS NOT NULL AND password_hash IS NOT NULL
            AND dob_encrypted IS NOT NULL AND terms_accepted_at IS NOT NULL)`,
  });
};
