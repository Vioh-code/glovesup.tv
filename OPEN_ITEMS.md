# GlovesUP V1 open items

46 of the 48 screens are drawn in the wireframe package (index.html and pages/); S-P15 Rules and S-P16 About are not, and use the S-P13 layout. The wireframes are the record of what is done. This list holds only what is still open. Screen IDs are S- (Screen Inventory), features are F-.

## Design gaps (not drawn yet)
- Hung Up placeholder: needs artwork direction. Used for deleted accounts (profile history, battle logs).
- Empty states: lists with no rows (My battles, My cases, Blocked users, battle log search, and so on).
- Permission gate: what a user sees on a screen they cannot use.
- Verification banner: shown to unverified members. Blocks call outs and voting until verified.
- Report button: only a link on the profile is drawn. Needs a standard placement on battle detail and content.
- ELO badge: plain number only, no player or team mark.
- Leaderboards: Teams tab not drawn (same table as players).
- Team battles: S-J2 and the battle outcome show one pairing. Build repeats it per pairing.

## Content pages (S-P13, S-P15, S-P16): launch blockers
Built Dec 22, 2026 on slice/content-pages: `/rules`, `/about`, the Terms and Privacy text, the footer links, and the nav without Battle log and Teams. No migration. The text is written for the launch state (Matt), so **every item here must be done before deploys are re-enabled**.

Placeholders to fill in:
- `[LLC name]`: `views/legal/terms.ejs`, `views/legal/privacy.ejs`.
- `[Email provider]`: `views/legal/privacy.ejs`.
- `[date]` (Last updated, on Terms and Privacy): `views/legal.ejs`.

Must be true before these go live:
- Done in code: date of birth is checked, then discarded, and last login is recorded (PR #29). See the date of birth section for the production steps.
- Email works: verification at signup, and a way to email everyone about major changes. No email code exists.
- Accounts can be deleted within 30 days of a request. No tool exists; needs at least a tested manual procedure. The schema blocks parts of it today: `submissions.youtube_url`, `video_id` and `title_snapshot` are NOT NULL, and a judgment with only a review video must keep it (CHECK `judgments_reason_required`). It also has to forfeit open battles, cancel open call outs, and take the user off judge panels.
- Backups are deleted after 30 days. No schedule found; `~/backups` on the Linode is written by hand and nothing removes old dumps.
- Admins can warn, void, suspend and ban, and answer appeals. No screens; needs at least a written manual procedure. A reversal also needs two admins (01-feature-spec, ELO), and its math is open (F-H6).
- Done: Nginx access logs rotate daily, 14 kept (Matt checked on the Linode, Dec 22, 2026).

Also open:
- Launch prep: review all content pages (Rules, About, Terms, Privacy) for placeholders and untrue statements before deploys are re-enabled.
  - Untrue now: Privacy (`views/legal/privacy.ejs`) says the age confirmation is deleted with the account. It is kept (Matt, Dec 22, 2026). `test/pages.test.js` checks that sentence, so change both together.
  - Untrue now: Rules (`views/rules.ejs`) and Privacy say "Judges drawn for the battle" can watch the videos. Only judges who accepted can, once both videos are in.
- The contact details (iamvioh@gmail.com, Discord vioh) are temporary. They live in `views/partials/contact.ejs`.
- Legal review of the Terms and Privacy text, above all minors, prizes and liability.

## Blockers for public leaderboards
- None open. Forfeit farming (ELO collusion) is closed by the ELO pair guard (see that section): R1, R2 and R3, decided Dec 21, 2026, merged the same day (PR #25). Leaderboards (F-F1, S-P2): see that section.

## Decisions still open
- Do forfeits count? Decided for player stats (F-F2, S-P3; Matt, Dec 18, 2026): yes, a loss for the side that forfeited and a win for the other, on ELO and Just for fun. Decided for leaderboards (Matt, Dec 21, 2026; built): a player appears with at least 1 rated judged ELO battle, so forfeit-only records do not qualify; W–L counts rated battles only, rated forfeits included. Still open for the public battle log (F-C8) and team stats, which count finalized battles only today, and whether a forfeit is a "completed battle" for popular vote.
- Limit open call outs between the same two players? Decided for ELO (Matt, Dec 21, 2026): one ELO call out or battle per pair (R3, ELO pair guard). Just for fun stays unlimited; revisit only if spam shows up (see the next item).
- Cap or rate limit on call outs one member can send (spam risk). Not in the docs.
- What a ban, suspension or deletion does to that member's open call outs and battles (moderation slice, F-G2). Decided for results (slice 2d, Matt, Nov 30): a rated battle's result still moves both ratings, and ledger rows are never changed. Today a call out from a member banned after sending can still be accepted, and edit does not recheck the opponent's status or verification (only the band), so a creator can still edit, even to ELO, against an opponent banned after it was sent.
- Result reversal math (F-H6) †: how the `appeal_reversal` ledger rows are computed. Option raised in slice 2d: undo the original change and apply the new result, both from the original `rating_before` pair, one row per side. Left undecided (Matt, Nov 30); only the ledger CHECK allows the reasons `appeal_reversal` and `adjustment` today. No reversal table, route or screen yet. What the leaderboard (S-P2, `lib/leaderboards.js`) relies on: a reversal must update `battles.result` (with the matching status) and `users.elo_rating`, not only add ledger rows. An unrated battle that a reversal makes rated has no `result` ledger row, so the leaderboard would not count it: decide that with F-H6.
- Repeat Send window: a same-terms Send within 10 seconds lands on the call out already made. The window is not in the docs; confirm or change it.
- Rate limit on Check link? S-B5 (`/battles/:id/video/check`): each Check and Submit makes one oEmbed request from the server; only the two players of an open, unlocked battle can trigger it (from slice 2b). S-J2 (`/judging/:id/check-link`): the same, for the review video; only a panel judge who may pick now can trigger it (from slice 2c-2). Not in the docs. No limit built.
- Accept a YouTube link typed without http:// or https://? Today "youtu.be/ID" is refused with the format message. Not in the docs (from slice 2b).
- Does joining a team also need a verified email? The S-P8 subtitle says "Verify your email to call out and join teams"; spec section 8 and the verification banner name call outs and voting only. Decide before the teams slice (from slice 1a).

## Content to supply
- Email templates (verification, reset, call out events, judge requests, case updates).

## Deferred to later
- ELO seed data for the dev box (no ELO battles exist there yet; build them through the app).
- Logging design (separate chat).
- Fight card (not V1).
- Score cards and a score card builder (future feature, not in V1).
- Per-user time zone setting on the profile page (later slice). Dates show in the browser's time zone until then.

## Open after the Nov 17, 2026 cutover
- The base unit `/etc/systemd/system/glovesup.service` still names `/home/matt/glovesup.tv` (deleted Dec 2, 2026; the service runs from `/home/glovesup/glovesup.tv`). `override.conf` replaces those lines, so it is harmless. Fix the base unit at a later cleanup (a Linode change: stop and wait for Matt).
- Nginx uses `proxy_pass http://localhost:3000` and the app binds 127.0.0.1. Works today (health returns 200). If 502s appear, change it to `http://127.0.0.1:3000`.
- `npm audit`: 5 findings left (3 moderate, 1 high, 1 critical) after the December 2026 update session (was 10). `tar`, `@mapbox/node-pre-gyp`, `rimraf` and one `glob` come from bcrypt 5 and need bcrypt 6, a major bump: do it in its own PR (password hashing). `minimatch` and the other `glob` come from node-pg-migrate 9.0.0: 9.0.1 moves to glob 14, a new major; review it next monthly session.
- Optional deploy.yml hardening: add `permissions: contents: read` and a test job gate. Tests run on the dev box only; the Action has no gate.
- Worker cron: set up on the Linode Nov 30, 2026 (see the worker slice section): cron as `glovesup`, `flock -n`, absolute paths, output appended to `/var/log/glovesup/worker.log`, logrotate daily, 14 kept.
- DB roles: split an owner role (runs migrations, owns tables) from a least-privilege app role (runtime queries). Today the dev box uses one role, `glovesup_dev`, for the dev and test databases.
- Dev box has no backup of `glovesup_dev` (it was wiped by a test run on Nov 24; tests now refuse any database not ending in `_test`). Take a `pg_dump -Fc` before any destructive dev step. Dev accounts gloverb and gloverc are recreated with `~/dev-seed.js` (outside the repo).
- Dev box old databases: `glovesup` was dropped Dec 2, 2026 (backup `~/old-db-backups/glovesup-old.dump` on the dev box, not in the repo). `gloveleague` is kept on purpose: pg_cron lives in it, with 5 active jobs from the scrapped old app (apply_weekly_decay, sweep_no_show_deadlines, the expire/sweep batch, sweep_time_based_achievements, sweep_team_leaderboard). Dropping it needs the Postgres pg_cron config changed and Postgres restarted. Leave it until Matt says so. Backup: `~/old-db-backups/gloveleague-old.dump`.
- Old archive at ~/Downloads/Glovesup arch has Privacy_Policy.md, Terms_of_Service.md, ELO_Reference.md. Review for reuse later.

## Slice 1a (register and log in), Nov 17, 2026
- Age gate uses the server's UTC calendar date as "the day of signup". In US evening hours UTC is already the next day, so someone turning 13 tomorrow (local) can pass a few hours early. Not in the docs; left as is.
- After an under-13 refusal nothing stops the person from going back and entering a different date. Not in the docs; no retry block built.
- Nav links to screens not built yet (Battle log, Teams): removed on slice/content-pages, Dec 22, 2026. Add each back with its slice.
- A form body over 10 kB is refused, but shows the generic "Something went wrong" page (500) instead of a 413 message.
- After registering, the user goes to the log-in page with an "Account created" notice; there is no automatic login.
- Banned, suspended and deleted accounts get the generic "Wrong email, username or password." message at login, so a banned user is not told why. How they learn about a ban and reach an appeal (F-G2) is undecided.
- A user who is banned or suspended while logged in is treated as logged out on their next request. The session row stays until it expires; a sign-out-everywhere action comes with the session list.
- Active-session list (S-M4, `sessions` table) not built. Deferred with MFA and lockout.

## Production
- GitHub: main is protected by a ruleset (pull request required, force pushes and deletions blocked, empty bypass list), confirmed Dec 2, 2026.
- A test account (glovera) exists in the production database, email marked verified by hand on Nov 24, 2026. gloverb and gloverc exist only on the dev box. Delete it before launch, only when Matt says so.
- No password reset flow yet; production test account password was reset by hand on the Linode (Nov 24).
- Production submit pages are untested. The Nov 25 smoke test after slice 2b passed, but glovera is the only verified production account, so no accepted battle exists to open S-B5 (Submit video) or the S-B2 Battle status card. Test them once a second verified production account exists (created and verified by hand, only when Matt says so).
- Production has no battles yet: the slice 2b migration backfilled 0 slots, and the slice 2c-1 migration moved 0 battles to `awaiting_panel`.
- The worker runs every minute in production since Nov 30, 2026 (16:19) and acts on real battles: call out expiry, forfeit or void at a missed due date, judge replacement, panel top-up and the daily link recheck. The forfeit and void path (S-B2 Result card) and the gravestone are untested in production.
- ELO is live in production since Nov 30, 2026 (slice 2d), but no ELO battle exists there yet: the stake, the accept band recheck, the rating moves at finalize and forfeit, and the rating line are untested in production. Testing needs the same accounts as the judging flow (below).
- No judge role is granted in production yet. The judge panel (S-B4 section, S-J1 Judging, the S-M1 judge request item, the ELO bar for judges) and the judging flow from slice 2c-2 (S-J2 pick and reason, recusal, finalize, the outcome card, the S-M1 "Judge this battle" item) are untested in production. Testing it needs a verified judge account and a second verified player account, created and verified by hand, only when Matt says so.
- The Linode has 20 pending OS updates (3 security) and shows "System restart required" (Dec 2, 2026). Do the updates and the reboot in the Dec 7, 2026 monthly update session, then confirm the worker cron still fires (a new heartbeat in `/var/log/glovesup/worker.log`).
- `DOB_ENC_KEY` is not used by the code since slice/dob-last-login. Destroy the production key (Linode `.env`, then Matt's password manager) only after that deploy is verified and Matt has decided not to roll back: the old code will not start without a key. See the next section.

## Date of birth and last login (F-A1, F-A2), slice/dob-last-login: built Dec 22, 2026, not deployed
Migration `1802304000000_dob_last_login` drops `users.dob_encrypted` and adds `users.last_login_at`. Registration fails (500, nothing saved) between the migration and the deploy; accepted (Matt, Dec 22). To roll back, run the migration `down` before reverting the code.
- **Delete every database dump made before this migration within 30 days of running it on production** (`~/backups` on the Linode, and any copies elsewhere). They still hold the encrypted dates of birth. Production migration date: [not run yet]. Delete by: [that date + 30 days].
- **Check whether Linode's own backup service is on for the server.** Its images would hold both the database and `.env` with the key, so they must expire or be deleted too.
- After the migration, run `VACUUM FULL users` on production: Postgres keeps the dropped bytes in the table file until then.
- If an older dump is ever restored, run the migrations before starting the app. That erases the dates again.

## Judge video access (F-C3, F-C4, F-C2): done, merged Dec 22, 2026 (PR #28, c435a28)
Built: declined, recused, replaced and unanswered judges, revoked judges, and the panel of a forfeited battle no longer get the battle videos on S-J2 (`videosFor()` in `lib/judging.js`). No migration, no Linode steps.
- Popular vote (F-C2) is no longer offered on S-B1, and the server refuses it at review, Send, edit and accept. The popular vote slice turns it back on: `JUDGING` in `lib/callouts.js`, the accept check in `routes/callouts.js`, the S-B1 option. A battle accepted with it earlier would get no result without a forfeit; production has none: checked Dec 22, 2026 (21:27 UTC), 0 battles of any kind. Closed.
- **Before deploys are re-enabled**, the Rules page must match this slice: "Judges drawn for the battle" may not watch; only judges who accepted may, once both videos are in (Q1). The Privacy page says the same ("Judges drawn for the battle"). The 7-day rule must read the same in Rules, S-B5 and 01-feature-spec (Q6).
- A judge who opened a video before leaving the panel can keep its YouTube link. The app cannot take that back.

## Slice 2a (call outs): done, live Nov 24, 2026 (PR #7)
Built: S-B1, S-B2, S-B3, S-M1 call out parts; F-C1, F-C2 (1v1 only). Migration 1796256000000_battles ran on the Linode Nov 24. Open decisions from this slice moved to "Decisions still open". Known gaps left:
- "Rating at stake +N −N" on S-B2: built in slice 2d (`lib/elo.js`).
- Team call outs (3v3) wait for the teams slice. `battles.challenger_team_id` and `opponent_team_id` get their foreign keys then.
- Rules not enforced yet because their tables do not exist: blocked users cannot call out the blocker (blocks), call out emails (F-H7), audit log rows for call out actions (F-H3). Judges barred from ELO call outs is enforced from slice 2c-1.
- Expiry: the worker expires call outs every minute (worker slice). Actions still refuse a call out past `expires_at`, and page loads still mark past-due call outs expired, so a page is never a minute behind. An expired call out sorts on Past by `expires_at`.
- S-B2 "Your opponent" card shows the rating only. Battles, record and View profile wait for user stats (F-F2) and the profile slice. The wireframe's "Accepting draws three judges at random" hint is back from slice 2c-1 (Official judges only).
- Header nav clipped at phone width (375 px, LEADERBOARDS cut off): fixed Dec 21, 2026 (fix/phone-layout, PR #27 merged at 04e20ee). At 810 px and below the nav sits on its own row under the logo, and its links wrap when they do not fit. Every link fits on one line above that, for visitors, members and judges.

## Slice 2b (submit videos): done, live Nov 25, 2026 (PR #9)
Built: S-B5, S-B2 Battle status card, S-M1 "Submit your video"; F-C3 (1v1). Migration 1797120000000_submissions ran on the Linode Nov 25 after a backup (indexes and constraints checked). Open decisions from this slice moved to "Decisions still open". Known gaps left:
- Forfeit or void at a missed due date, the daily oEmbed recheck (`dead_link`) and the gravestone came with the worker slice. Between the due date and the next worker run (under a minute) the battle shows "Submissions are closed".
- Battle statuses after accept came with slice 2c-1 (awaiting_panel, submissions_open, judging). The popular vote clock waits for the popular vote slice.
- The battle page for players (S-B7) is the S-B2 call out page plus a Battle status card for now. The public battle detail (S-P7) and embedded players come with the battle log slice.
- Team battles get three slots in the teams slice; today accept creates slot 1 only.

## Slice 2c-1 (judge panel): done, live Nov 25, 2026 (PR #11)
Migration `1797984000000_judge_panel` ran on the Linode before the merge, after a backup (6 roles, judge_assignments and the migration record checked; smoke test passed). PR #11 also carried c8fd628 from docs/slice-2b-close, so that commit is already in main and docs/slice-2b-close needs no PR of its own.
Built: roles tables (F-H2 part), the random draw of 3 judges at accept, S-J1 Judge dashboard (Accept and Decline), S-B4 as a section of the battle page, the Judging nav link, the S-M1 judge request item, the ELO bar for judges, `scripts/grant-role.js`, and one transactional status function (awaiting_panel, submissions_open, judging). Migration `1797984000000_judge_panel`. The S-B5 closed-reason wording (slice 2b review finding 3) is fixed: one reason for the notice and every refusal. Known gaps left:
- Recusal came with slice 2c-2.
- Timers came with the worker slice: a judge past `respond_by` (48 hours) or `score_due_at` (5 days) is replaced when a free judge exists; until then a late reply or pick is still taken (Matt, Nov 25).
- Fewer than 3 free judges: the battle waits and the worker tops up the panel when judges become free. The "moderators and admins are notified" step is a daily stuck line in the worker log until staff sub-ins and email (F-H7).
- Moderator and admin sub-ins are deferred (`replaced_by`, `replaced_reason` exist, unused).
- Judges get no email about a request (F-H7). The S-J1 list and the S-M1 item are the only notice.
- The 5-day judging clock (`score_due_at`) is acted on by the worker slice. `judging_due_at` triggers nothing; it is the panel's latest date.
- Battles accepted before this slice (dev box only; production had 0) moved to `awaiting_panel` with no judges drawn; the worker's top-up draws their panel on its first run (if their due date has not passed; otherwise they are forfeited or voided first).
- Do not build yet (Matt, Nov 25): what happens when the judge role is granted to a member who already has open ELO call outs or battles as a player. Today the grant goes through; that member's open ELO call outs can no longer be accepted, and ELO battles already accepted carry on.
- A judge whose role is revoked, or who is banned or suspended, while on a panel keeps the assignment (it still counts toward the 3) but can no longer reply. The worker replaces them only through the normal clocks (48 hours drawn, 5 days in judging); an accepted one in `submissions_open` has no clock until judging starts. Not in the docs (worker slice: note only).
- Only the permissions this slice enforces are seeded (`battle.elo.enter`, `judge.assignment.respond`). Each later slice adds its own rows. No revoke script; revoke is the admin slice (S-S5).
- `scripts/grant-role.js` grants site roles only. Production use is a manual Linode step, only when Matt says so.
- Team battles: the same 3 judges for all pairings, with the teams slice.
- Decided (Matt, Nov 25): judge panels are drawn only for battles with Official judges. A Just for fun battle with Popular vote gets no panel and stays `awaiting_panel` (videos open) until the popular vote slice. The popular vote slice must set its own status flow for these battles (they never reach `submissions_open` or `judging` through the panel rules).

## Slice 2c-2 (judging): done, live Nov 25, 2026 (PR #13)
Migration `1798848000000_judgments` ran on the Linode before the merge, after a backup (judgments table, `judge_assignments.recused_at`, the 5 `judge.judgment.submit` grants and the migration record checked). Smoke test passed: `/judging` as glovera shows "Only judges", health ok. Browser test on the dev box passed (picks, video-only review, 2-of-3 finalize, outcome card, S-J1 history); recusal is covered by tests only.
Built: S-J2 (pick plus a typed reason, a checked YouTube review video, or both; Check link; Submit locks), the 2-of-3 majority and finalize (slot and battle result, finalized_at, reasons_public_at; team rule as a tested function for the teams slice), recusal (S-J1 and S-J2), the outcome card on the battle page with judge usernames after finalize, "Judged" on S-B4, S-J1 Ready to judge, Judge and View, and the S-M1 "Judge this battle" item. The settle() fix: a seat is an accepted or scored assignment. Migration `1798848000000_judgments` (judgments, judgment_pick, judge_assignments.recused_at, the battles finalized check, the judge.judgment.submit seed). Known gaps left:
- ELO moves on finalize from slice 2d.
- Picks, recusals and finalize write no audit log rows (F-H3 not built) and send no email (F-H7).
- A judge who never picks is replaced by the worker after `score_due_at` when a free judge exists; until then a pick after it is still taken. No replacement free: the battle waits and shows in the daily stuck log (the `stuck` status and S-S10 come with F-H6).
- Battle videos are rechecked daily by the worker (judges judge whatever is linked; a dead one shows the gravestone). Judge review videos are not rechecked (Matt, Nov 25): they are hidden until finalize and rechecks stop at finalize.
- Moderator and admin sub-ins stay deferred: those roles hold `judge.judgment.submit` but there is no route to sub in.
- The outcome shows to the two players and the panel judges only. Visitors read it on the public battle page (S-P7) in the battle log slice, which reads `reasons_public_at`.
- S-J2 shows video thumbnails and links, no embedded players (CSP frame-src, battle log slice).
- S-J2 reason fields always show, without JavaScript (the wireframe shows them after the pick).
- Rate limit on Check link: `/judging/:id/check-link` is in the Check link item under "Decisions still open". No limit built.
- Team battle judging waits for the teams slice: `finalize()` and `teamResult()` handle three slots, but the S-J2 form and submit take one slot, so a team battle throws until the teams slice builds the three-pick form.
- The S-B4 hint and the S-B3 Past tab do not show who won yet (Past shows "Finalized"). Recent results on S-M1 wait for a later slice.
- Production: no judge role granted yet, so the judging flow is untested there (see Production). ELO call outs are allowed in production since slice 2d went live (Nov 30, 2026).

## Worker slice (timers): done, live Nov 30, 2026 (PR #15)
Migration `1799712000000_worker` ran on the Linode before the merge, after a backup (the 4 checks, the 4 partial indexes and the migration record checked). Set up on the Linode by hand (Matt, Nov 30):
- `/var/log/glovesup`, owned by `glovesup`.
- `/etc/logrotate.d/glovesup-worker`: daily, rotate 14, compress, delaycompress, missingok, notifempty, `create 0640 glovesup glovesup`, plus `su glovesup glovesup`. The `su` line was not in the plan: logrotate refuses to rotate in a folder writable by a non-root user unless it is told which user to rotate as.
- The cron line in `glovesup`'s crontab (`sudo crontab -u glovesup -l` shows it): `* * * * * cd /home/glovesup/glovesup.tv && /usr/bin/flock -n /run/lock/glovesup-worker.lock /usr/bin/node --env-file=/home/glovesup/glovesup.tv/.env scripts/worker.js >> /var/log/glovesup/worker.log 2>&1`. Rollback: comment it out with `sudo crontab -u glovesup -e`.
- The worker has run every minute since 16:19 UTC Nov 30; the heartbeat is in the log.

Built: `scripts/worker.js` and `lib/worker.js` (the one-minute worker, sweeping the due columns; no `scheduled_jobs` table), call out expiry, forfeit or void at a missed due date (F-C1, F-C3, F-C6 part), judge replacement after 48 hours and 5 days, panel top-up, the daily oEmbed recheck (`dead_link` and back), the gravestone on S-B5, S-B2 and S-J2, the S-B2 Result card for forfeits and voids, the S-J1 "Time ran out" message, `npm run worker:dev`. Migration `1799712000000_worker` (`judge_assignments.replaced_at`, the replaced_reason, forfeit and void checks, four partial indexes). Known gaps left:
- Production: the worker acts on real battles from now on. The judging flow and the forfeit and void path are still untested in production (see Production). ELO call outs are allowed in production since slice 2d went live (Nov 30, 2026).
- Team battles: the due-date close logs an error for a team battle and leaves it (teams slice); replacement, top-up and the stuck report skip team battles.
- No `stuck` status: stuck battles are a daily log line (12:00 UTC) until F-H6. If the 12:00 or a minute-0 run is skipped (flock), that day's report or that hour's heartbeat is missed.
- A battle that stays stuck is looked at again every minute. Each handler takes at most 100 battles per run, so with over 100 stuck battles newer ones would wait. Not a concern at today's size.
- Error lines in the log carry the database error message, which can include a value from the row. The log is readable by `glovesup` only (0640). The separate logging design chat may change the format.
- The gravestone shows the saved title, not the saved thumbnail (05 marks the thumbnail †).
- Popular vote battles with both videos in stay `awaiting_panel` until the popular vote slice; the worker leaves them alone.

## Slice 2d (ELO): done, live Nov 30, 2026 (PR #17)
Migration `1800576000000_elo_ledger` ran on the Linode before the merge, after a backup. Its safety check passed (no ELO battles existed). Checked: the table, the 4 CHECKs, the `elo_ledger_one_result` unique index, both foreign keys, the append-only trigger and the migration record. Service restarted clean, health ok, worker heartbeats in the log; smoke test passed (dashboard and Create a call out load for glovera). Browser test on the dev box passed (stake, accept, judging, rating line, dashboard rating). The rule "no ELO call outs in production until slice 2d is live" ended with this deploy (Matt, Nov 30).
Built: `lib/elo.js` (the formula, K = 32, zero-sum whole numbers; `stakes()`; `applyResult()` for 1v1), rating moves inside `finalize()` (reason `result`) and the worker's missed-due-date forfeit (reason `forfeit`), the 400-band recheck at accept (409, the call out stays proposed), S-B2 "Rating at stake" and the "Rating +N (old → new)" line on the Outcome and Result cards. Migration `1800576000000_elo_ledger` (elo_ledger, the append-only trigger, the one-result index, the guard). Test cleanup truncates (`TRUNCATE battles CASCADE`) because the trigger and RESTRICT block DELETE. Known gaps left:
- Team ELO: `eloChange()` takes any two ratings; `applyResult()` throws for team battles until the teams slice.
- Reversals and manual adjustments: no table, route or screen (F-H6, S-S10). The reversal math is † (Decisions still open).
- Rating changes write no audit log rows (F-H3).
- S-B3 My battles, the dashboard and the battle log show no rating changes yet (their slices). The dashboard "Your rating" card already shows the current rating.
- Rating at stake asymmetry (reported by Matt, Dec 18, 2026; open, not reproduced): at 1016 vs 984 the battle page was seen showing +15/−17 to the higher player and +17/−16 to the lower. The lower player's loss should be 15. The applied forfeit was right (−17/+17). Read-only check the same day: `stakes()` (`lib/elo.js:34`) takes the loss from `eloChange()` with the other side winning, and gives +15/−17 and +17/−15 here. For every pair of ratings from 600 to 1600 the two views mirror each other, and no pair gives +17/−16. The view (`views/callout.ejs:31`) prints the values unchanged. Next: reproduce it with both pages loaded fresh at the same ratings. `lib/elo.js` is stop-and-wait.
- The accept band check reads both ratings without locking them; a result landing at the same moment counts as after the accept.
- The ledger's trigger blocks UPDATE and DELETE, not TRUNCATE or a table owner dropping the trigger. The DB role split (Open after the Nov 17 cutover) would close that.
- Production: no ELO battles exist yet, so the ELO flow (stake, accept band recheck, rating moves at finalize and forfeit, the rating line) is untested there (see Production).

## Forfeit button (F-C6): done, live Dec 18, 2026 (PR #21)
Merge commit baddd19. No migration. Checked in production by Matt after the deploy: service active, `/health` 200.
Built: the Forfeit link on the battle page (S-B2, Your actions), S-B6 the confirm page, `POST /callouts/:id/forfeit` (F-C6, 1v1). The result write moved from the worker to `applyForfeit()` in `lib/forfeit.js`, used by both; the button's rules are in `lib/explicit-forfeit.js`. No migration, no Linode steps. Forfeited and voided battles no longer show due dates, Submit video or the judge panel. Known gaps left:
- A forfeit cannot be undone: there is no reversal yet (F-H6).
- The opponent gets no notice (F-H7). They see it on the battle page and the Past tab.
- A forfeit writes no audit log row (F-H3).
- A judge who had already submitted when a player forfeits still reads "Reasons become public once all three judges have finished" on S-J2. They never will.
- A finalized battle still shows a "Videos due" line in its terms, and the Battle status card on a forfeited or voided battle still says "Waiting" or "Not submitted" for a missing video.
- Team forfeits wait for the teams slice (who may forfeit is † in 04). Today a team battle gives 404 on S-B2 and S-B6, because `loadCallout()` (`lib/battles.js`) returns 1v1 battles only. Once the teams slice lets team battles through it, `participantOnly` (`routes/callouts.js`) and `whyNot()` (`lib/explicit-forfeit.js`) need a kind check: neither has one, so the Forfeit link would show and the POST would throw (500). Required until team forfeits are built: link hidden, and 409 on GET and POST. `test/forfeit.test.js` has no team test; add one then.
- `lib/submissions.js` still defines its own copy of `LIVE` (same value). `lib/panel.js` is the single source, used by `lib/worker.js` and `lib/forfeit.js`. Consolidate later.
- Untested in production, like the rest of the battle flow (see Production).

## Player profile and battle history (S-P3, F-F2): built, merged and deployed Dec 18, 2026 (PR #23)
Built: `/players/:username` (public, read-only), `lib/profiles.js`, `routes/profiles.js`, the My profile link on the dashboard. No migration, no Linode steps.
- **The current rating comes from `users.elo_rating`, not from the ledger.** The dashboard, the stakes, the 400 band and `applyResult()` all read that column, so every page shows the same number, and it covers members with no ledger rows (1000). `applyResult()` writes it in the same transaction as the ledger rows, so the two can only differ after a manual database edit. `test/profile.test.js` checks that they agree. Rating changes in the battle history are the stored ledger values. Whatever adds reversal or adjustment rows (F-H6) must update the column too.
Prod check (Matt, Dec 18, 2026): `/players/glovera` gives 200 (empty state) and an unknown username gives 404 on the Linode. No real battle has been seen on a prod profile yet; check the first prod ELO battle against its profile page.
Known gaps left:
- Only the owner gets links from the battle history to battles; the public battle page (S-P7) adds them for everyone.
- The visitor top-nav "Battle log" link is removed until the public battle log (S-P6, F-C8) is built.
- The battle page (S-B2) has no View profile link: left out on purpose while the stake report (slice 2d section) is open.
- If the stake display mismatch (slice 2d section) recurs, compare the reported stake with the stored delta shown in the profile battle history.
- Not built: avatar, bio, social links, team, Call out (S-B1 cannot prefill an opponent), Block, Report, battles judged.
- Ratings are public from this slice on. Farming is limited from the ELO pair guard on; ratings already moved before it stay as they are (the ledger is never changed). Forfeits are labelled, and unrated battles show Unrated.
- A missed-due-date forfeit is dated at its due time, but the rating moves when the worker runs, up to a minute later. Two results that close together can list in a different order from the rating chain; each row's own change is right.
- Dates show no year, like every date on the site.
- A reversed result (F-H6) will add ledger rows this page does not show. Decide there how a reversed battle reads.
- A username change (F-A4) breaks old profile links.

## ELO pair guard (F-C5, F-C6, F-C1): done, merged Dec 21, 2026 (PR #25)
Merge commit 6165caf. Migration `1801440000000_elo_pair_guard` was applied in production on Dec 21, 2026.
Decided by Matt (Dec 21, 2026), constants in `lib/pair-guard.js`: R1 one rated forfeit per pair in any 30 days; R2 at most 3 rated battles per pair in any 30 days; R3 at most one ELO call out or battle per pair, proposed or in play. Over R1 or R2 the battle ends normally, moves no rating, writes no ledger rows and gets `battles.elo_unrated_reason`; it still counts in the profile record, labelled Unrated. Pages warn, never block. Migration `1801440000000_elo_pair_guard` (column, CHECK `battles_elo_unrated`, index `battles_elo_pair`).
Known gaps left:
- Several alt accounts can each farm against one player within the limits (about ±16 a month per pair from forfeits, about ±48 with judged results). Every account needs a verified email (set by hand today), which caps this. No per-player limit across opponents; revisit if it shows up.
- Reversals (F-H6, math †): how an unrated battle reads once reversed is undecided. The CHECK lets a voided battle keep its reason; a reversal that changes the winner keeps it too. An unrated battle has no ledger rows, so there is nothing to undo; whether a reversal should then rate it is for F-H6.
- Rated forfeits from before the deploy count in the window from then on; nothing is changed after the fact.
- The warning is a preview from current data; the decision is made when the result lands. A missed-due-date forfeit is dated at its due time, so it can fall outside the window the page showed.
- S-B3 My battles and the dashboard do not show Unrated (they show no rating changes yet).
- The accept band check still reads both ratings without locking them (slice 2d item); the R3 check at accept runs under the pair lock.
- Edit (Save changes) now runs in `withBattle` so it can take the pair lock after the battle row lock; its UPDATE and conditions are unchanged.
- Team battles: pair limits for team ELO are for the teams slice (`applyResult()` still throws for team battles).

## Leaderboards (F-F1, S-P2): done, live Dec 21, 2026 (PR #26)
Merge commit 1f53d3d. No migration. Verified in production by Matt on Dec 21, 2026.
Built: `/leaderboards` (public, read-only, players only), `lib/leaderboards.js`, `routes/leaderboards.js`; `pageOf()` in `lib/profiles.js` takes an optional page size. Rules are in 01-feature-spec, Leaderboard rules. No migration, no Linode steps.
Known gaps left:
- Teams tab and Team column: the teams slice. Avatars: with avatars on profiles.
- Reversals (F-H6): see "Result reversal math" under Decisions still open for what this page needs from them.
- Every page view ranks all players from the ledger. About 35 ms with 5,000 players and 40,000 battles on the dev box, no index would help; cache or store counters if it gets slow.
- The count and the page are two queries, so a result landing between them can put one view off by a row.
- The nav does not mark the current page (no built screen does yet; the wireframes do).
- The top of the leaderboard on Home (S-P1) comes with the home slice.
- W–L wrapping on `/leaderboards` in narrow windows: fixed Dec 21, 2026 (fix/phone-layout). The number columns never wrap and a long username breaks instead; checked at 360 px with 20-character usernames.
