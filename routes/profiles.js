// S-P3 Player profile (F-F2): public, read-only, no login needed
// (04-permissions-matrix, "View leaderboards, profiles, ...").
// The owner is the logged-in user whose session id is the profile's id; never
// the username or anything in the request. The owner also gets a link on each
// row to their own battle page, which checks its own access (participantOnly).
const express = require('express');
const { notFound } = require('../lib/web');
const { LABELS: labels } = require('../lib/labels');
const { findProfile, recordFor, battleLog, pageOf } = require('../lib/profiles');

const router = express.Router();

router.get('/players/:username', async (req, res, next) => {
  try {
    const profile = await findProfile(req.params.username);
    if (!profile) return notFound(req, res);
    const isOwner = Boolean(req.user) && String(req.user.id) === String(profile.id);
    const record = await recordFor(profile.id);
    const paging = pageOf(req.query.page, record.battles);
    const log = await battleLog(profile.id, paging.offset);
    return res.render('profile', {
      labels,
      profile: { username: profile.username, gloverName: profile.glover_name, rating: profile.elo_rating },
      record,
      paging,
      // Battle ids reach the view for the owner only.
      log: log.map(({ id, ...row }) => ({ ...row, href: isOwner ? `/callouts/${id}` : null })),
      isOwner,
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
