// Display words for battle fields, shared by the call out, My battles and
// dashboard views. Keys are the enum values in 02-data-model.
const { WINDOW_DAYS, MAX_RATED_BATTLES } = require('./pair-guard');

const LABELS = {
  kind: { single: '1v1', team: '3v3' },
  scoring: { elo: 'ELO', fun: 'Just for fun' },
  judging: { official: 'Official judges', popular: 'Popular vote' },
  status: {
    proposed: 'Waiting for reply',
    accepted: 'Accepted',
    declined: 'Declined',
    cancelled: 'Cancelled',
    expired: 'Expired',
    awaiting_panel: 'Waiting for judges',
    submissions_open: 'Submissions open',
    judging: 'Judging',
    finalized: 'Finalized',
    forfeited: 'Forfeited',
    voided: 'Voided',
  },
  // battles.elo_unrated_reason (slice elo-pair-guard): why an ELO result moved no rating.
  unrated: {
    pair_forfeit_limit: `Unrated. You two already had a rated forfeit in the ${WINDOW_DAYS} days before this one.`,
    pair_battle_limit: `Unrated. You two already had ${MAX_RATED_BATTLES} rated battles in the ${WINDOW_DAYS} days before this one.`,
  },
  // The same, on S-B6 before the forfeit (a preview from current data).
  unratedForfeit: {
    pair_forfeit_limit: `You two already had a rated forfeit in the last ${WINDOW_DAYS} days.`,
    pair_battle_limit: `You two already have ${MAX_RATED_BATTLES} rated battles in the last ${WINDOW_DAYS} days.`,
  },
};

module.exports = { LABELS };
