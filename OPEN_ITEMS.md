# GlovesUP V1 open items

Only what is still open: the build order, what each slice has to settle or fix, and launch prep. Finished work is in git history. Delete an entry when it is done. Features are F-, screens are S-.

## 1. Build order
All data is disposable and will be wiped before launch, so features come first.

1. Visible fixes: wrong or stale messages, the oversized-request error, and the email verification gate off
2. Public battle log and battle page (F-C8; S-P6, S-P7, S-B7)
3. Home page (S-P1)
4. Winners and rating changes on My battles and the dashboard (S-B3, S-M1)
5. Teams: create and search (F-B1, F-B6; S-T1, S-T3, S-P4, S-P5)
6. Team members and invites (F-B2, F-D4; S-T2, S-M6)
7. Team transfer and delete (F-B4; S-T4)
8. Team battles and team ELO (F-C1, F-C3 to F-C6, F-F1, F-F2)
9. Audit log, then user admin and roles (F-H3, F-H1, F-H2; S-S8, S-S4, S-S7)
10. Judge applications (F-E1; S-M10, S-S5)
11. Cases, then moderation (F-G1, F-G3, F-G4, F-G2; S-M8, S-M9, S-S1, S-S2, S-S3)
12. Stuck battles, reversals, judge sub-ins (F-H6, F-C4; S-S10, S-J2)
13. Edit profile and block users (F-A4, F-A6; S-M2, S-M3, S-M5)
14. Delete account and data requests (F-A5, F-H4; S-M7, S-S9)
15. Popular vote (F-C2; S-B1, S-B7)

## 2. Open decisions and bugs, by slice

**1. Visible fixes**
- Bug: a form body over 10 kB shows the "Something went wrong" page (500), not a 413 message.
- Bug: Register says "We send a verification link" and "Verify your email to call out and join teams". No email is sent.
- Bug: editing or accepting an ELO call out with a banned or suspended player is refused with "judges cannot enter ELO battles" (`judgeBar()` in `routes/callouts.js`).
- Bug: after a forfeit, S-J2 still tells a judge who submitted that reasons will become public. They never do.
- Bug: a finalized battle still shows "Videos due". A forfeited or voided one still says "Waiting" or "Not submitted" for a missing video.
- The verification gate is also in the opponent lookup (`lib/battles.js`), the judge draw (`lib/panel.js`) and `scripts/grant-role.js`. The Rules page says a verified email is needed.
- Decide: accept a YouTube link typed without https://? "youtu.be/ID" is refused today.

**2. Battle log and battle page**
- Decide: do forfeits show in the public log? The spec says finalized battles only.
- Put the Battle log link back in the visitor nav.
- Add embedded players here and on S-J2 (needs a CSP `frame-src`), battle links for everyone on S-P3, and a View profile link on S-B2.
- Judge names, picks and reasons become public. Rules and Privacy say only the players and judges see them.

**4. My battles and dashboard**
- Show Unrated as well as rating changes. The dashboard also needs recent results.

**5. Teams: create and search**
- Decide: where avatars are stored (teams here, players in slice 13).
- Decide: does creating or joining a team need a verified email once the gate is back? The spec names call outs and voting only; S-P8 and the S-T1 wireframe say teams too.
- Put the Teams link back in both navs.

**8. Team battles**
- Decide: pair limits for team ELO, who may forfeit for a team (†), and whether forfeits count in team stats.
- Today's code is 1v1 only: `loadCallout()`, `applyResult()`, the S-J2 form and the worker. `participantOnly` and `whyNot()` need a kind check before team battles get through, or the Forfeit link shows and its POST fails.
- Add the Teams tab and Team column on Leaderboards. The ELO badge has no player or team mark yet.

**9. Audit log, user admin and roles**
- Earlier slices write no audit rows. Add them for call outs, judging, forfeits, rating changes and team changes.

**10. Judge applications**
- Decide: what happens to a member's open ELO call outs and battles when they become a judge.
- Decide: what happens to a seat when its judge is revoked or banned. Today they keep it until a timer runs out.
- Decide: who can revoke. The matrix says admins (†); the S-S5 wireframe says super admins only.
- Decide: where "battles judged" shows. The spec lists it but keeps it off the public profile.

**11. Cases and moderation**
- Decide: what a ban or suspension does to open call outs and battles. A Just for fun call out from a banned member can still be accepted.
- Decide: how a banned user learns of the ban and appeals. Login shows only the generic message.
- Decide: where the Report button goes on battles and submissions.
- The banned-word list must also cover team names from slice 5.

**12. Stuck battles, reversals, sub-ins**
- Decide: Result reversal math †. One option: undo the original change and apply the new result, both from the original ratings, one ledger row per side.
- Decide: is an unrated battle rated after a reversal, and how does a reversed battle read in the history?
- A reversal must update `battles.result`, the status and `users.elo_rating`, not only add ledger rows: the leaderboard and profile read those.

**13. Edit profile and block users**
- Decide: a username change breaks old profile links.
- Add a time zone setting. Dates use the browser's time zone today.
- S-P3 still needs avatar, bio, social links, team, Block and Call out (S-B1 cannot prefill an opponent).

**14. Delete account and data requests**
- The schema blocks part of it: `submissions.youtube_url`, `video_id` and `title_snapshot` are NOT NULL, and a judgment with only a review video must keep it (CHECK `judgments_reason_required`).
- Deletion must also cancel open call outs and take the user off judge panels.
- The Hung Up placeholder needs artwork.

**15. Popular vote**
- Needs its own status flow: these battles get no panel. Turn it back on in `JUDGING` (`lib/callouts.js`), the accept check (`routes/callouts.js`) and S-B1.
- Decide: does a forfeit count as the "completed battle" a voter needs?

## 3. Launch prep

**Email and accounts**
- Email (F-H7): confirm the provider (the spec says Gmail), then templates for verification, reset, call outs, judge requests and cases, plus a way to email everyone.
- What needs it: verification and resend (F-A1, S-P9), password reset (S-P11), change email (F-A3).
- Turn the verification gate back on, with the verification banner.
- MFA (F-A3, S-M4). The spec requires it for staff; deferred until now.
- Lockout (decide the attempts and duration), locked-out help (S-P12), active sessions and sign-out-everywhere, change password.
- Decide: block a retry after an under-13 refusal? Today the person can go back and enter another date.
- Decide: rate limits on sending call outs and on Check link.

**Content pages and legal**
- Fill in `[LLC name]`, `[Email provider]` and `[date]` in `views/legal/` and `views/legal.ejs`, and replace the temporary contact details in `views/partials/contact.ejs`.
- Untrue: Privacy says the age confirmation is deleted with the account. It is kept. `test/pages.test.js` checks that sentence.
- Untrue: Rules and Privacy say judges drawn for a battle can watch the videos. Only judges who accepted can.
- Review all four pages against what is built, then get a legal review (minors, prizes, liability).
- Maintenance page (S-P14).

**Code and database**
- bcrypt 6 in its own pull request; it clears most `npm audit` findings.
- Separate database roles for the owner and the app. The ledger trigger does not stop TRUNCATE.
- Logging design. Worker error lines can include a value from a row.

**Linode rebuild and deploys**
- Before wiping the old server, destroy its database dumps, any Linode backup images, the `DOB_ENC_KEY` copies and `~/old-db-backups/glovesup_dev-2026-12-22-pre-dob.dump` on the dev box. They hold encrypted dates of birth or the key.
- Delete backups after 30 days, as Privacy promises.
- Settings to reuse:
  - App user `glovesup`, repo at `/home/glovesup/glovesup.tv`, `.env` as in `.env.example`, Nginx proxy to `http://127.0.0.1:3000`.
  - systemd runs `/usr/bin/node --env-file=.env /home/glovesup/glovesup.tv/index.js` with `NODE_ENV=production`.
  - Worker cron for `glovesup`: `* * * * * cd /home/glovesup/glovesup.tv && /usr/bin/flock -n /run/lock/glovesup-worker.lock /usr/bin/node --env-file=/home/glovesup/glovesup.tv/.env scripts/worker.js >> /var/log/glovesup/worker.log 2>&1`
  - logrotate for `/var/log/glovesup/worker.log`: daily, 14 kept, compressed, `create 0640 glovesup glovesup`, and `su glovesup glovesup` (it refuses to rotate without that line).
  - Keep docs off the server: `git sparse-checkout set --no-cone '/*' '!/docs/' '!/wireframes/' '!/CLAUDE.md' '!/OPEN_ITEMS.md'`
- Before re-enabling `.github/workflows/deploy.yml`, add `permissions: contents: read` and a test gate. It does not run migrations.
- Run the full battle flow on the new server. Judging, forfeits and ELO were never tested in production.
- Wipe all data, then seed judges. Every battle needs 3.
