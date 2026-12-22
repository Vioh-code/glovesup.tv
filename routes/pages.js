// Content pages: S-P13 Terms and Privacy, S-P15 Rules, S-P16 About. Public, static text.
// The square-bracket placeholders in the text are merge blockers (OPEN_ITEMS, Content pages).
const express = require('express');

const router = express.Router();

const LEGAL = { terms: 'Terms of Service', privacy: 'Privacy Policy' };
for (const page of Object.keys(LEGAL)) {
  router.get(`/${page}`, (req, res) => res.render('legal', { page, heading: LEGAL[page] }));
}
router.get('/rules', (req, res) => res.render('rules'));
router.get('/about', (req, res) => res.render('about'));

module.exports = router;
