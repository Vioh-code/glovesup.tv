// F-C1, F-C2: S-B1 Create call out, S-B2 Call out detail, S-B3 My battles.
// F-C6: S-B6 Forfeit (the two players only; the rules are in lib/explicit-forfeit).
// Permission rules are enforced here, never only in the views:
// - logged in (requireLogin), and a verified email to send, edit or accept;
// - only the two participants can see a call out; strangers get 404;
// - only the opponent accepts or declines, only the creator edits or cancels (403);
// - judges are barred from ELO battles (04-permissions-matrix NO, F-E1): no
//   ELO call out from or to a member without battle.elo.enter, checked at
//   review, send, edit and accept (either side may have become a judge since).
// - ELO call outs need both players within 400 points, checked at review,
//   send, edit and accept (slice 2d: ratings move in between). Out of band at
//   accept is a 409 and the call out stays proposed.
// - R3 (slice elo-pair-guard, lib/pair-guard.js): at most one ELO call out or
//   battle per pair, proposed or in play. Checked at review, at Send (after
//   the double-click check), at edit to ELO, and at accept, where only battles
//   in play block, so a call out stacked before this slice can still be
//   declined, cancelled or changed to Just for fun. Send, Save and Accept
//   check again under the pair's advisory lock. Lock order: battle row
//   (withBattle) first when there is one, then the pair lock.
// - R1 and R2 only warn here (S-B1 review, S-B2, S-B6); applyResult() decides.
// - popular vote is not built: parseCalloutForm refuses it at review, Send and
//   edit, and accept refuses a stored one (409, it stays proposed).
// Every state change is one UPDATE whose WHERE clause carries all of its
// conditions (status proposed, not expired, actor, and for accept the terms
// version the opponent saw). Zero rows updated means refuse with 409.
const express = require('express');
const { pool } = require('../db');
const { requireLogin } = require('../lib/auth');
const { notFound: notFoundPage } = require('../lib/web');
const { NO_POPULAR, parseCalloutForm, eloBandOk, withinEloBand, timeLeft, reviewKey } = require('../lib/callouts');
const elo = require('../lib/elo');
const { LABELS: labels } = require('../lib/labels');
const {
  VERSION_SQL, TOUCH_SQL, markExpired, viewer, findOpponent, loadCallout, myBattles,
} = require('../lib/battles');
const subs = require('../lib/submissions');
const { can } = require('../lib/permissions');
const panel = require('../lib/panel');
const judging = require('../lib/judging');
const explicitForfeit = require('../lib/explicit-forfeit');
const pairGuard = require('../lib/pair-guard');

const VERSION_RE = /^\d{1,20}$/;

const VERIFY = 'Verify your email to send or accept call outs.';
const NOT_AVAILABLE = 'That member cannot be called out.';
const SELF = 'You cannot call yourself out.';
const OUT_OF_BAND = 'ELO call outs need an opponent within 400 points of your rating.';
const JUDGE_SELF = 'Judges cannot enter ELO battles. Pick Just for fun.';
const JUDGE_OPP = 'That member is a judge and cannot enter ELO battles. Pick Just for fun.';
const JUDGE_ACCEPT = 'This ELO call out cannot be accepted: judges cannot enter ELO battles.';
const OUT_OF_BAND_ACCEPT = "Your ratings have moved more than 400 apart since this call out was sent. It can't be accepted as ELO.";
const TERMS_CHANGED = 'The terms changed. Review them again.';
const OPEN_ELO = 'You already have an ELO call out or battle with this player. Finish it first, or pick Just for fun.';
const STACKED_ACCEPT = "You two already have an ELO battle in play. This call out can't be accepted until it ends. "
  + 'You can decline it, and the sender can cancel it or change it to Just for fun.';
const POPULAR_ACCEPT = `${NO_POPULAR} You can decline this call out, and the sender can change it to Official judges or cancel it.`;
const UNREVIEWED = 'You changed the terms after Review. Check them below and send again.';
// A repeat of the same Send within this window is the same click (double-click
// or resubmit), so it lands on the call out already made instead of a copy.
const DUPLICATE_WINDOW = '10 seconds';

// A refusal names the action that did not happen and the call out's current
// state, so it never reads like a confirmation (browser test, Nov 20).
const REFUSED = {
  accept: { heading: 'Not accepted', lead: 'This call out was not accepted.' },
  decline: { heading: 'Not declined', lead: 'This call out was not declined.' },
  cancel: { heading: 'Not cancelled', lead: 'This call out was not cancelled.' },
  edit: { heading: 'Cannot edit', lead: 'This call out can no longer be edited.' },
  save: { heading: 'Not saved', lead: 'Your changes were not saved.' },
};
const ALREADY = {
  declined: 'It has already been declined.',
  cancelled: 'It has already been cancelled.',
  expired: 'It has already expired.',
  finalized: 'It has already finished.',
  forfeited: 'It has already finished.',
  voided: 'It has already finished.',
};
// Why a battle cannot be forfeited (S-B6), by explicitForfeit.whyNot key and status.
const cannotForfeit = (why, status) => {
  if (why === 'pastDue') return 'The due date has passed. The result comes in shortly.';
  return ALREADY[status] || 'It has not been accepted yet.';
};
const already = (status) => ALREADY[status] || 'It has already been accepted.';
// Finding the call out already where an action leaves it means this viewer's
// own earlier click did it (only one role can take each action). An accepted
// call out has moved on to awaiting_panel or later, so accept checks accepted_at.
const DONE = { decline: 'declined', cancel: 'cancelled' };
const alreadyDone = (action, b) => (action === 'accept' ? Boolean(b.accepted_at) : b.status === DONE[action]);

// R1 and R2 preview for the pair (partials/pair-limits): the dates each limit
// lifts, or null when neither is hit now.
async function pairLimits(a, b) {
  const h = await pairGuard.pairHistory(pool, a, b);
  if (!h.forfeitUntil && !h.battleUntil) return null;
  return {
    forfeitUntil: h.forfeitUntil, battleUntil: h.battleUntil,
    maxBattles: pairGuard.MAX_RATED_BATTLES, windowDays: pairGuard.WINDOW_DAYS,
  };
}

function calloutRoutes() {
  const router = express.Router();

  const fail = (res, status, heading, message, link) => res.status(status).render('error', { heading, message, link });
  const forbidden = (res, message = 'You cannot do that on this call out.') => fail(res, 403, 'Not allowed', message);
  // 409 for an action that lost to the call out's state. Re-reads the state
  // (after marking any expiry) so the message is current.
  const refuse = async (res, id, action) => {
    await markExpired();
    const now = await loadCallout(id);
    if (alreadyDone(action, now)) return res.redirect(303, `/callouts/${id}`);
    const { heading, lead } = REFUSED[action];
    let why = already(now.status);
    if (now.status === 'proposed') why = action === 'accept' ? TERMS_CHANGED : 'Reload the page and try again.';
    return fail(res, 409, heading, `${lead} ${why}`, `/callouts/${id}`);
  };

  const renderForm = (req, res, status, locals) => res.status(status).render('callout-form', {
    labels, errors: [], values: { scoring: 'elo', judging: 'official', submission_days: '5' }, review: null, edit: null, ...locals,
  });

  // Loads the call out and the viewer; refuses strangers with 404.
  // Sets req.callout, req.viewer, req.role ('creator' or 'opponent').
  const participantOnly = async (req, res, next) => {
    try {
      await markExpired();
      const [b, me] = await Promise.all([loadCallout(req.params.id), viewer(req.user.id)]);
      if (!b || !me) return notFoundPage(req, res);
      if (b.created_by === me.id) req.role = 'creator';
      else if (b.opponent_user_id === me.id) req.role = 'opponent';
      else return notFoundPage(req, res);
      req.callout = b;
      req.viewer = me;
      return next();
    } catch (err) {
      return next(err);
    }
  };

  const onlyRole = (role) => (req, res, next) => (req.role === role ? next() : forbidden(res));
  const verifiedOnly = (req, res, next) => (req.viewer.verified ? next() : forbidden(res, VERIFY));
  const loadViewer = async (req, res, next) => {
    try {
      req.viewer = await viewer(req.user.id);
      return req.viewer ? next() : res.redirect('/login');
    } catch (err) {
      return next(err);
    }
  };

  // The ELO bar for both sides, or null. Only ELO call outs are checked.
  async function judgeBar(scoring, meId, opponentId) {
    if (scoring !== 'elo') return null;
    if (!(await can(meId, 'battle.elo.enter'))) return JUDGE_SELF;
    if (!(await can(opponentId, 'battle.elo.enter'))) return JUDGE_OPP;
    return null;
  }

  // Validates the form and the opponent. Returns { errors, values, opponent,
  // band, limits }. `send`: R3 is checked later, under the pair lock, after
  // the double-click check (insertOnce), so a repeat click is never refused.
  async function checkNew(me, body, { send = false } = {}) {
    const form = parseCalloutForm(body);
    if (form.errors.length) return { ...form, opponent: null };
    const { values } = form;
    if (values.opponent.toLowerCase() === me.username.toLowerCase()) {
      return { ...form, errors: [SELF], opponent: null };
    }
    const opponent = await findOpponent(values.opponent);
    if (!opponent) return { ...form, errors: [NOT_AVAILABLE], opponent: null };
    const barred = await judgeBar(values.scoring, me.id, opponent.id);
    if (barred) return { ...form, errors: [barred], opponent };
    const band = eloBandOk(values.scoring, me.elo_rating, opponent.elo_rating);
    if (band === false) return { ...form, errors: [OUT_OF_BAND], opponent };
    if (values.scoring !== 'elo') return { ...form, opponent, band, limits: null };
    if (!send && await pairGuard.atOpenLimit(pool, me.id, opponent.id)) return { ...form, errors: [OPEN_ELO], opponent };
    return { ...form, opponent, band, limits: await pairLimits(me.id, opponent.id) };
  }

  // --- S-B1 Create ---

  const reviewNew = (r) => ({
    values: r.redisplay,
    review: { ...r.values, opponent: r.opponent.username, opponentElo: r.opponent.elo_rating, limits: r.limits || null },
    reviewed: reviewKey({ ...r.values, opponent: r.opponent.username }),
  });

  // Inserts the call out unless the same creator sent the same terms to the
  // same opponent within DUPLICATE_WINDOW; then returns that one. The advisory
  // lock (per creator) makes simultaneous clicks wait for each other. An ELO
  // call out then takes the pair lock and checks R3. Returns { id } or
  // { openElo: true }.
  async function insertOnce(creatorId, opponentId, v, band) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT pg_advisory_xact_lock(hashtext('callout:' || $1))", [creatorId]);
      const { rows: [dup] } = await client.query(
        `SELECT id FROM battles
         WHERE created_by = $1 AND opponent_user_id = $2 AND status = 'proposed'
           AND scoring = $3 AND judging = $4 AND submission_days = $5
           AND created_at > clock_timestamp() - interval '${DUPLICATE_WINDOW}'
         ORDER BY created_at DESC LIMIT 1`,
        [creatorId, opponentId, v.scoring, v.judging, v.submission_days],
      );
      let id = dup && dup.id;
      if (!id && v.scoring === 'elo') {
        await pairGuard.lockPair(client, creatorId, opponentId);
        if (await pairGuard.atOpenLimit(client, creatorId, opponentId)) {
          await client.query('ROLLBACK');
          return { openElo: true };
        }
      }
      if (!id) {
        ({ rows: [{ id }] } = await client.query(
          `INSERT INTO battles (kind, scoring, judging, challenger_user_id, opponent_user_id, created_by,
                                elo_band_ok, submission_days)
           VALUES ('single', $1, $2, $3, $4, $3, $5, $6) RETURNING id`,
          [v.scoring, v.judging, creatorId, opponentId, band, v.submission_days],
        ));
      }
      await client.query('COMMIT');
      return { id };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  router.get('/callouts/new', requireLogin, loadViewer, (req, res) => {
    if (!req.viewer.verified) return renderForm(req, res, 200, { unverified: VERIFY });
    return renderForm(req, res, 200, {});
  });

  router.post('/callouts/review', requireLogin, loadViewer, async (req, res, next) => {
    try {
      if (!req.viewer.verified) return renderForm(req, res, 403, { unverified: VERIFY });
      const r = await checkNew(req.viewer, req.body);
      if (r.errors.length) return renderForm(req, res, 400, { errors: r.errors, values: r.redisplay });
      return renderForm(req, res, 200, reviewNew(r));
    } catch (err) {
      return next(err);
    }
  });

  router.post('/callouts', requireLogin, loadViewer, async (req, res, next) => {
    try {
      if (!req.viewer.verified) return renderForm(req, res, 403, { unverified: VERIFY });
      const r = await checkNew(req.viewer, req.body, { send: true });
      if (r.errors.length) return renderForm(req, res, 400, { errors: r.errors, values: r.redisplay });
      if (req.body.reviewed !== reviewKey(r.values)) return renderForm(req, res, 400, { ...reviewNew(r), errors: [UNREVIEWED] });
      const made = await insertOnce(req.viewer.id, r.opponent.id, r.values, r.band);
      if (made.openElo) return renderForm(req, res, 400, { errors: [OPEN_ELO], values: r.redisplay });
      return res.redirect(303, `/callouts/${made.id}`);
    } catch (err) {
      return next(err);
    }
  });

  // --- S-B2 Detail ---

  router.get('/callouts/:id', requireLogin, participantOnly, async (req, res, next) => {
    const b = req.callout;
    // F-C3 battle status card once accepted (same hiding rule as S-B5), and
    // S-B4 judge panel: each judge's status, never a name (Matt, Nov 25).
    // F-C4 judging outcome once finalized: judge names, picks and reasons (slice 2c-2).
    let videos = null;
    let judges = null;
    let outcome = null;
    // Slice 2d: on ELO battles, the viewer's own stake (current ratings) while
    // proposed or in play, and their own ledger row once there is a result.
    let stake = null;
    let myChange = null;
    let limits = null;
    let mayForfeit = false;
    try {
      mayForfeit = (await explicitForfeit.whyNot(b)) === null;
      if (b.scoring === 'elo') {
        const mineIsChallenger = b.challenger_user_id === req.viewer.id;
        if (b.status === 'proposed' || panel.IN_PLAY.includes(b.status)) {
          stake = mineIsChallenger ? elo.stakes(b.challenger_elo, b.opponent_elo) : elo.stakes(b.opponent_elo, b.challenger_elo);
          limits = await pairLimits(b.challenger_user_id, b.opponent_user_id);
        } else if (b.status === 'finalized' || b.status === 'forfeited') {
          myChange = await elo.changeFor(pool, b.id, req.viewer.id);
        }
      }
      const slot = await subs.slotFor(b.id, req.viewer.id);
      if (slot) videos = await subs.videoState(slot.id, req.viewer.id, b.submissions_due_at <= new Date());
      if (b.accepted_at && b.judging === 'official') judges = await panel.panelStatus(b.id);
      if (b.status === 'finalized') outcome = await judging.outcome(b.id);
    } catch (err) {
      return next(err);
    }
    return res.render('callout', {
      videos,
      judges,
      outcome,
      stake,
      myChange,
      limits,
      mayForfeit,
      panelSize: panel.PANEL_SIZE,
      timeLeft,
      labels,
      b,
      role: req.role,
      verified: req.viewer.verified,
      countdown: b.status === 'proposed' ? timeLeft(b.expires_at) : null,
      videosDue: b.submissions_due_at ? timeLeft(b.submissions_due_at) : null,
      notice: VERIFY,
    });
  });

  // --- Edit (creator only, before acceptance) ---

  const editLocals = (b) => ({ id: b.id, opponent: b.opponent_name, opponentElo: b.opponent_elo });
  const reviewEdit = (b, r) => ({
    edit: editLocals(b),
    values: r.redisplay,
    review: { ...r.values, opponent: b.opponent_name, opponentElo: b.opponent_elo, limits: r.limits || null },
    reviewed: reviewKey({ ...r.values, opponent: b.opponent_name }),
  });

  // Rechecks the ELO bar, the band against the opponent's current rating, and
  // R3 (other ELO call outs or battles of the pair; this one does not count).
  async function checkEdit(b, me, body) {
    const form = parseCalloutForm({ ...body, opponent: b.opponent_name });
    if (form.errors.length) return form;
    const barred = await judgeBar(form.values.scoring, me.id, b.opponent_user_id);
    if (barred) return { ...form, errors: [barred] };
    const band = eloBandOk(form.values.scoring, me.elo_rating, b.opponent_elo);
    if (band === false) return { ...form, errors: [OUT_OF_BAND] };
    if (form.values.scoring !== 'elo') return { ...form, band, limits: null };
    if (await pairGuard.atOpenLimit(pool, me.id, b.opponent_user_id, { exclude: b.id })) return { ...form, errors: [OPEN_ELO] };
    return { ...form, band, limits: await pairLimits(me.id, b.opponent_user_id) };
  }

  const editGuards = [requireLogin, participantOnly, onlyRole('creator'), verifiedOnly];

  router.get('/callouts/:id/edit', ...editGuards, async (req, res, next) => {
    const b = req.callout;
    if (b.status !== 'proposed') return refuse(res, b.id, 'edit').catch(next);
    return renderForm(req, res, 200, {
      edit: editLocals(b),
      values: { scoring: b.scoring, judging: 'official', submission_days: String(b.submission_days) },
    });
  });

  router.post('/callouts/:id/review', ...editGuards, async (req, res, next) => {
    try {
      const b = req.callout;
      if (b.status !== 'proposed') return await refuse(res, b.id, 'save');
      const r = await checkEdit(b, req.viewer, req.body);
      if (r.errors.length) return renderForm(req, res, 400, { edit: editLocals(b), errors: r.errors, values: r.redisplay });
      return renderForm(req, res, 200, reviewEdit(b, r));
    } catch (err) {
      return next(err);
    }
  });

  router.post('/callouts/:id', ...editGuards, async (req, res, next) => {
    try {
      const b = req.callout;
      if (b.status !== 'proposed') return await refuse(res, b.id, 'save');
      const r = await checkEdit(b, req.viewer, req.body);
      if (r.errors.length) {
        return renderForm(req, res, 400, { edit: editLocals(b), errors: r.errors, values: r.redisplay });
      }
      if (req.body.reviewed !== reviewKey({ ...r.values, opponent: b.opponent_name })) {
        return renderForm(req, res, 400, { ...reviewEdit(b, r), errors: [UNREVIEWED] });
      }
      const v = r.values;
      // Battle row lock, then (ELO) the pair lock and R3 again, then the UPDATE.
      // updated_at always moves forward, so an accept holding the old version fails.
      const out = await panel.withBattle(b.id, async (client) => {
        if (v.scoring === 'elo') {
          await pairGuard.lockPair(client, b.challenger_user_id, b.opponent_user_id);
          if (await pairGuard.atOpenLimit(client, b.challenger_user_id, b.opponent_user_id, { exclude: b.id })) return 'openElo';
        }
        const { rowCount } = await client.query(
          `UPDATE battles SET scoring = $1, judging = $2, submission_days = $3, elo_band_ok = $4,
                  ${TOUCH_SQL}
           WHERE id = $5 AND created_by = $6 AND status = 'proposed' AND expires_at > now()`,
          [v.scoring, v.judging, v.submission_days, r.band, b.id, req.viewer.id],
        );
        return rowCount ? 'saved' : 'refused';
      });
      if (out === 'openElo') return renderForm(req, res, 400, { edit: editLocals(b), errors: [OPEN_ELO], values: r.redisplay });
      if (out !== 'saved') return await refuse(res, b.id, 'save');
      return res.redirect(303, `/callouts/${b.id}`);
    } catch (err) {
      return next(err);
    }
  });

  // --- Accept, decline, cancel ---

  router.post('/callouts/:id/accept', requireLogin, participantOnly, onlyRole('opponent'), verifiedOnly, async (req, res, next) => {
    try {
      const b = req.callout;
      const seen = typeof req.body.terms_version === 'string' && VERSION_RE.test(req.body.terms_version)
        ? req.body.terms_version : null;
      // One transaction under the battle row lock: the ELO bar for both sides
      // (either may have become a judge since the call out was sent), the
      // 400-point band against both players' current ratings (slice 2d:
      // ratings move between create and accept), the accept (straight to
      // awaiting_panel), the battle's slot (F-C3, a 1v1 has one, position 1)
      // and, on official judging, the draw of up to 3 judges (F-C4) land
      // together or not at all. R3: no other ELO battle of the pair in play,
      // checked under the pair lock, taken after the battle row lock.
      const out = await panel.withBattle(b.id, async (client, now) => {
        if (now.status === 'proposed' && await judgeBar(now.scoring, now.challenger_user_id, now.opponent_user_id)) {
          return 'barred';
        }
        if (now.status === 'proposed' && now.judging === 'popular') return 'popular';
        if (now.status === 'proposed' && now.scoring === 'elo') {
          const { rows: [r] } = await client.query(
            `SELECT (SELECT elo_rating FROM users WHERE id = $1) AS c, (SELECT elo_rating FROM users WHERE id = $2) AS o`,
            [now.challenger_user_id, now.opponent_user_id],
          );
          if (!withinEloBand(r.c, r.o)) return 'outOfBand';
          await pairGuard.lockPair(client, now.challenger_user_id, now.opponent_user_id);
          if (await pairGuard.atOpenLimit(client, now.challenger_user_id, now.opponent_user_id, { exclude: now.id, inPlayOnly: true })) {
            return 'stacked';
          }
        }
        const { rows: [acc] } = await client.query(
          `UPDATE battles SET status = 'awaiting_panel', accepted_at = now(),
                  submissions_due_at = now() + make_interval(hours => 24 * submission_days), ${TOUCH_SQL}
           WHERE id = $1 AND opponent_user_id = $2 AND status = 'proposed' AND expires_at > now()
             AND ${VERSION_SQL} = $3
           RETURNING *`,
          [b.id, req.viewer.id, seen],
        );
        if (!acc) return 'refused';
        await client.query(
          'INSERT INTO battle_slots (battle_id, position, challenger_user_id, opponent_user_id) VALUES ($1, 1, $2, $3)',
          [acc.id, acc.challenger_user_id, acc.opponent_user_id],
        );
        if (acc.judging === 'official') await panel.drawJudges(client, acc, panel.PANEL_SIZE);
        return 'accepted';
      });
      if (out === 'barred') return forbidden(res, JUDGE_ACCEPT);
      if (out === 'popular') return fail(res, 409, REFUSED.accept.heading, POPULAR_ACCEPT, `/callouts/${b.id}`);
      if (out === 'outOfBand') return fail(res, 409, REFUSED.accept.heading, OUT_OF_BAND_ACCEPT, `/callouts/${b.id}`);
      if (out === 'stacked') return fail(res, 409, REFUSED.accept.heading, STACKED_ACCEPT, `/callouts/${b.id}`);
      if (out === 'accepted') return res.redirect(303, `/callouts/${b.id}`);
      // Still proposed after the refusal means the terms changed since the page was opened.
      return await refuse(res, b.id, 'accept');
    } catch (err) {
      return next(err);
    }
  });

  const close = (action, column, status) => async (req, res, next) => {
    try {
      const b = req.callout;
      const { rowCount } = await pool.query(
        `UPDATE battles SET status = $1, ${TOUCH_SQL}
         WHERE id = $2 AND ${column} = $3 AND status = 'proposed' AND expires_at > now()`,
        [status, b.id, req.viewer.id],
      );
      if (!rowCount) return await refuse(res, b.id, action);
      return res.redirect(303, `/callouts/${b.id}`);
    } catch (err) {
      return next(err);
    }
  };

  router.post('/callouts/:id/decline', requireLogin, participantOnly, onlyRole('opponent'), close('decline', 'opponent_user_id', 'declined'));
  router.post('/callouts/:id/cancel', requireLogin, participantOnly, onlyRole('creator'), close('cancel', 'created_by', 'cancelled'));

  // --- S-B6 Forfeit (F-C6): a confirm page, then the POST. Never one click. ---

  router.get('/callouts/:id/forfeit', requireLogin, participantOnly, async (req, res, next) => {
    try {
      const b = req.callout;
      const why = await explicitForfeit.whyNot(b);
      if (why) {
        return fail(res, 409, 'Cannot forfeit', `This battle can't be forfeited. ${cannotForfeit(why, b.status)}`, `/callouts/${b.id}`);
      }
      const challenger = b.challenger_user_id === req.viewer.id;
      const [mine, theirs] = challenger ? [b.challenger_elo, b.opponent_elo] : [b.opponent_elo, b.challenger_elo];
      // R1 and R2 preview: would this forfeit, now, move no rating?
      let unrated = null;
      if (b.scoring === 'elo') {
        const h = await pairGuard.pairHistory(pool, b.challenger_user_id, b.opponent_user_id, { exclude: b.id });
        unrated = pairGuard.unratedReason({ priorRated: h.rated, priorForfeits: h.forfeits, reason: 'forfeit' });
      }
      return res.render('forfeit', {
        labels,
        b,
        me: req.viewer.username,
        opponent: challenger ? b.opponent_name : b.challenger_name,
        loss: b.scoring === 'elo' && !unrated ? Math.abs(elo.stakes(mine, theirs).loss) : null,
        unrated,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/callouts/:id/forfeit', requireLogin, participantOnly, async (req, res, next) => {
    try {
      const { id } = req.callout;
      const out = await explicitForfeit.forfeit(id, req.viewer.id);
      if (out === 'notFound') return notFoundPage(req, res);
      if (out === 'done' || out === 'same') return res.redirect(303, `/callouts/${id}`);
      const now = await loadCallout(id);
      return fail(res, 409, 'Not forfeited', `You did not forfeit this battle. ${cannotForfeit(out, now.status)}`, `/callouts/${id}`);
    } catch (err) {
      return next(err);
    }
  });

  // --- S-B3 My battles ---

  const TABS = ['incoming', 'outgoing', 'active', 'past'];

  router.get('/my-battles', requireLogin, async (req, res, next) => {
    try {
      await markExpired();
      const tab = TABS.includes(req.query.tab) ? req.query.tab : 'incoming';
      const lists = await myBattles(req.user.id);
      res.render('my-battles', { labels, tab, tabs: TABS, lists, timeLeft });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

module.exports = { calloutRoutes };
