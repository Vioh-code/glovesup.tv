// S-P2 Leaderboards (F-F1): public, read-only, no login needed
// (04-permissions-matrix, "View leaderboards, profiles, ...").
const express = require('express');
const { leaderboard } = require('../lib/leaderboards');

const router = express.Router();

router.get('/leaderboards', async (req, res, next) => {
  try {
    return res.render('leaderboards', await leaderboard(req.query.q, req.query.page));
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
