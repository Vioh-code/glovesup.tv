# GlovesUP Feature Spec (V1)

Doc: 01-feature-spec. Related: 02-data-model, 03-state-flows, 04-permissions-matrix, 05-screen-inventory.
Last updated: Dec 22, 2026 (date of birth not stored, last login). Owner: Matt.

## Conventions (read first)
- Feature IDs use the `F-` prefix (example: `F-C1`). Screen IDs use `S-` and live in 05-screen-inventory (example: `S-B1`). `F-B1` (Create team) and `S-B1` (Create call out) are different things.
- `†` marks a detail inferred and not yet confirmed. Everything without `†` is decided.
- If a screen wireframe and this spec disagree on behavior, this spec wins. If they disagree on layout, the wireframe wins.
- Anything not in the V1 list (section 2) is V2 or later. Do not build it.
- Roles and permissions per action are in 04-permissions-matrix. Timers are in 03-state-flows. Fields are in 02-data-model.

## 1. Purpose and definitions
GlovesUP is a competitive gloving platform. Members call out a named opponent, both submit a YouTube video, judges or the community pick the winner, and official battles move ELO. V1 is the core loop (register, call out, accept, submit, judge, ELO, leaderboard) plus the trust and admin tools needed to run it safely.

| Term | Definition |
|---|---|
| Call out | A direct proposition to a named opponent (1v1) or named team (3v3) to hold a battle. Expires after 72 hours. |
| Battle | Two submissions judged against each other. Types: Single (1v1) or Team (3v3), each ELO or Just for fun. |
| Team battle | Three pairings: first listed vs first listed, second vs second, third vs third. Each team's officers pick their own three; neither side has a say in the other's roster. |
| Competition | A bracket (16 or 32 entrants). Deferred to V2. |
| Community event | A competition run by a community member or official member. V2. |
| Judging system | Chosen at draft time: Official judges (3 judges each pick a winner) or Popular community vote. |
| Just for fun | Any battle that does not affect ELO. Judges may enter these. |

## 2. V1 feature list (31 features)
| ID | Feature | V1 scope |
|---|---|---|
| F-A1 | Register and verify | Register, verify email, resend verification, required date of birth with an age gate |
| F-A2 | Log in and out | Login, logout, forgot and reset password, failed-attempt lockout, active-session list |
| F-A3 | Secure account | Change password, change email, MFA (optional for members, required for staff), recovery codes |
| F-A4 | Edit profile | Username (banned-word check), Glover name, avatar, bio, social links (up to 5), profile field visibility |
| F-A5 | Delete account | Self-delete with themed anonymization, request a copy of own data |
| F-A6 | Block and unblock users | Block, unblock |
| F-B1 | Create and edit team | Create, edit profile (owner and officers), tracked change history |
| F-B2 | Team membership | Apply, approve or deny, invite, accept or decline, leave, add, remove, suspend, ban, kick, promote or demote officers |
| F-B4 | Transfer, delete, archive team | Transfer ownership, delete when sole member, archive for history |
| F-B6 | Search teams | Team list and search |
| F-C1 | Call outs | Create to a named opponent or team, edit before accepted, cancel, accept, decline, 72-hour expiry, incoming and outgoing views |
| F-C2 | Choose judging system | Official judges or popular vote, set at draft |
| F-C3 | Submit videos | Submit, cancel, replace before lock, deadline. YouTube links only |
| F-C4 | Judge battles | Randomly drawn judges, pick a winner with a written or video reason, recusal, sub out judges |
| F-C5 | Results and ELO | Result finalization from the judges' majority pick, ELO change on official judging of ELO battles only |
| F-C6 | Forfeit | Either participant |
| F-C8 | Search battle logs | Battle history search. Public to visitors, showing both videos and the judging outcome |
| F-D4 | Invitations | Invite to team (competition invites are V2) |
| F-E1 | Judge application | Apply, two-admin approval, super admin direct assign, revoke |
| F-F1 | Leaderboards | View |
| F-F2 | User stats | View |
| F-G1 | Submit a case | One intake for reports, disputes, appeals, bugs, and tickets |
| F-G2 | Moderation actions | Warn, suspend, ban, lift, handle appeals, ban lists, banned-word list |
| F-G3 | Case review queue | One queue for all case types |
| F-G4 | Case lifecycle | Open, assigned, waiting on user, resolved, closed, reopen, internal staff notes |
| F-H1 | Manage users | Edit any field, MFA reset, password reset, force logout, unlock |
| F-H2 | Roles and permissions | Role-to-permission tables in the database, editable without recoding |
| F-H3 | Audit log | Every action logged with user and timestamp, auth reports, per-user timeline |
| F-H4 | Data requests | Compile a user's data for export, confirm deletion (manual admin process) |
| F-H6 | Fix stuck battles | Admin correction of battles stuck in progress, and two-admin result reversal |
| F-H7 | Email notifications | Verification, reset, call out events, judge requests, case updates |

## 3. V2 parking lot (not a commitment, not in priority order)
| ID | Feature |
|---|---|
| F-A1b | Real age verification and phone verification |
| F-B3 | Custom team application forms |
| F-B5 | Team bulletin board and team messages |
| F-C7 | Public comments on submissions |
| F-C9 | No-show penalties for repeated expired call outs (rules to be defined) |
| F-C5b | ELO decay for inactive accounts |
| F-D4b | Invite users to the website |
| F-F3 | Achievements (admin-defined) |
| F-F4 | Hall of Fame and Hall of Shame |
| F-F5 | Tutorial library |
| F-H5 | Site statistic reports and export |
| F-H6b | Clean up inactive accounts |
| F-H7b | In-site notifications |
| F-G1b | Report types for V2 content (comments, tutorials, hall entries) |
| F-D3 | Brackets: 16 and 32 entrants, ELO or Just for fun, random seeding, 7-day sign-up that auto-closes if not full |
| F-D1 | Create community event (verified email, 1 battle, 1 competition). Admins create official events |
| F-D2 | Register for events |
| F-D4c | Invite users to a competition |

V1 battles that do not affect ELO (Just for fun) use official judges or popular vote.

## 4. Feature rules
| ID | Rules |
|---|---|
| F-A1 | Date of birth is required at signup. Minimum age is 13; younger signups are blocked. Under 18 needs a parent or guardian's permission: the form says so to everyone, and the required checkbox confirms it. DOB is checked on the server, then discarded: never stored, logged or sent back to the form. Only `age_gate_passed` is kept, with no under-18 flag (Matt, Dec 22, 2026). Self-declared in V1. Age gate: 13 or older on the day of signup (UTC calendar date); a Feb 29 birthday counts from Mar 1 in non-leap years. A refused signup writes nothing. Username: 3 to 20 characters from A-Z, a-z, 0-9, `_`, `-`; unique regardless of case. Email: unique regardless of case. Password: 12 to 72 bytes (UTF-8), not equal to the username or email (ignoring case), no composition rules, stored with bcrypt cost 12. A Terms and Privacy checkbox is required. |
| F-A2 | Lockout after repeated failed logins. Staff accounts must use MFA. Log in with email or username. Sessions are stored in Postgres. Without "Keep me logged in" the cookie ends when the browser closes and the session expires after 12 hours idle; with it, the session lasts 30 days from login. The session cookie is HttpOnly, SameSite=Lax, and Secure in production. The app refuses to start without SESSION_SECRET. Each successful login records the time in `users.last_login_at`, shown nowhere; if that write fails the login still works (Matt, Dec 22, 2026). |
| F-A3 | MFA reset is a staff action under F-H1. |
| F-A4 | Username, Glover name and bio are checked against the banned-word list (F-G2). Profile image, username, Glover name and battle history are always public. Email is never shown; date of birth is not stored. Social links: up to 5 rows, each a platform dropdown (YouTube, Instagram, TikTok, Facebook, X, Discord, Twitch, Website) plus a URL; one public or private toggle covers all links. Users can hide any other profile field. |
| F-A5 | Anonymization keeps battle history but hard-deletes every identifying field. The account becomes the Hung Up placeholder: a pair of darkened gloves hanging over a wire, in muted monochrome. Also covers the right to a copy of data (F-H4). |
| F-A6 | Blocked users cannot message, invite, or call out the blocker. |
| F-B1 | Every change is logged by user for griefing review and corrections. |
| F-B2 | Leave lives on the user profile. Owner cannot leave without passing ownership to an officer. Owner and officers can add, remove, suspend, ban, invite, and kick. Officers cannot act on other officers †. Applications use a fixed form with a message field in V1. |
| F-B4 | Owner may delete the team only when they are the sole member, and can first kick everyone else, including inactive members. Deleted teams are archived so battle history stays readable. |
| F-B6 | Searchable team list showing ELO and member count. |
| F-C1 | Direct to a named opponent or named team only. No open call outs. Team call outs name three members, picked by each team's own officers. Creator may edit until accepted. Expires after 72 hours. ELO call outs are limited to opponents within 400 ELO above or below the caller, for 1v1 and team battles. Due date is chosen from a dropdown: 3, 5 or 7 days after acceptance. |
| F-C2 | Set when the call out is drafted. Official judges (3 judges each pick a winner) or popular community vote. ELO battles must use official judges. Popular vote is not built yet, so it is not offered and the server refuses it at review, Send, edit and accept; a call out already sent with it stays proposed and can be changed to Official judges, declined or cancelled (Matt, Dec 22, 2026). |
| F-C3 | YouTube links only, no hosting or uploads. Validate the URL format, then confirm the video exists and is viewable (see 03-state-flows, YouTube checks). Link, title and thumbnail are saved at submission. Lock at the due date, or earlier when the second video goes in: the second video locks both submissions, and neither player can replace or cancel after that. Before the lock a player can replace their video or cancel it (withdraw: the slot is empty again and they can submit again). The opponent's video (title, link and thumbnail) stays hidden, showing only "Submitted", until both are in or the due date passes. If YouTube cannot be reached the video is refused ("Couldn't check the video, try again."), never saved unchecked. Judge review videos use the same YouTube-only rule and the same checks. |
| F-C4 | See Judging rules below. Every battle gets 3 judges. Who may watch the battle videos is in 04-permissions-matrix, section 2. Judge reasons become public once all judging is complete. |
| F-C5 | ELO moves only when official judges decide an ELO battle. Popular vote never changes ELO. |
| F-C6 | Counts as a loss on ELO battles. Ends the battle. Either player can forfeit their own side from the battle page, after a confirm page, at any point before the result is final (judging included). Not once the submission due date has passed with a video missing: the missed due date decides that battle (forfeit or void). No verified email needed. Judgments already submitted are kept but do not count, and stay private (Matt, Dec 18, 2026). |
| F-C8 | See Battle log rules below. |
| F-D4 | Team invites only in V1. Competition invites come with events in V2. |
| F-E1 | Two admins approve an application. A super admin can assign the judge role directly, bypassing approval. Judges cannot enter ELO battles. They may enter Just for fun battles that have no official sponsor. |
| F-F1 | See Leaderboard rules below. |
| F-F2 | See User stats rules below. |
| F-G1 | Case types are listed under Case system. |
| F-G2 | Moderators and admins can lift bans and suspensions, and handle appeals and unblocks. Until the case system is built, appeals come in by email or Discord. The decision after review is final (Matt, Dec 22, 2026). |
| F-G3 | One queue for every case type. |
| F-G4 | Lifecycle: open, assigned, waiting on user, resolved, closed, reopen allowed. |
| F-H1 | Only site admins can change another user's account. |
| F-H2 | See Roles. |
| F-H3 | Needed for oversight and for answering data requests. Every action is traceable to a user with a timestamp. |
| F-H4 | Manual admin process in V1: pull all of a user's data, hand it over, or confirm deletion. |
| F-H6 | Admins correct battles stuck past their windows. Reversing a result after an appeal needs two different admins to approve (see ELO). |
| F-H7 | Email only in V1. Provider: Gmail, once the site is ready. |

## 5. Business rules

### Judging
- Every battle gets 3 judges, drawn at random from free judges. Neither side picks judges, approves them, or can ask for different ones. A free judge holds the judge role, is active and verified, is not a player in the battle, and has not already been drawn for it (including a judge who declined). No cap on battles per judge in V1.
- A team battle uses the same 3 judges for all three pairings. Each judge picks a winner for every pairing.
- Judges have 48 hours to accept. A judge who declines or does not reply is replaced by another random free judge.
- If fewer than 3 free judges exist, the battle waits. Moderators and admins are notified and can sub in.
- Judges have 5 days to submit their picks once both videos are submitted and the 3 judges have accepted, then are replaced. A replacement judge gets a fresh 5 days; the other judges keep their own due dates (Matt, Nov 25, 2026).
- Judges can recuse themselves: an accepted judge who has not submitted, while the battle is still in play (a judge who has not accepted uses Decline). A recused or removed judge is replaced by another random free judge, drawn at once, and the battle goes back to waiting for its panel. Moderators and admins can sub in. A moderator or admin cannot sub in on a battle they are in †.
- A judge on the same team as a participant is avoided where possible, but allowed when the pool is too small.
- A judge cannot compete in ELO battles. A judge may enter Just for fun battles that have no official sponsor.
- Each judge picks a winner for every pairing (one pick in a 1v1, three in a team battle). After picking, the judge must give a reason: type it, add a YouTube link to a video of themselves watching and judging, or both. At least one is required. A typed reason is 1 to 2,000 characters. Submitting locks the judgment; it cannot be changed or withdrawn. The majority of the 3 picks decides each pairing. The result is decided only once all 3 judges have submitted, never on fewer picks; a judge who never picks is replaced, and a judgment already submitted always counts (Matt, Nov 25, 2026), unless a player forfeits before the result: then no judgment counts (Matt, Dec 18, 2026). Popular vote is open to verified members who have completed at least one battle.
- Judge reasons (text and video) become public once all judging is complete. Before that, players see each judge's status only (J1 to J3) and a judge sees only their own judgment. The judging outcome names each judge with their pick and reason (Matt, Nov 25, 2026).
- An event organizer may request specific judges (V2); each must accept or the slot is filled at random.

### Popular vote safeguards
- Verified members only, minimum account age 7 days, at least one completed battle (ELO or Just for fun).
- One vote per account per battle. Participants and members of the participants' teams cannot vote.
- Results stay hidden until the voting window closes.
- Votes are logged with account, time, and hashed device or IP. Bursts from one source, or many new accounts voting together, flag the battle into the case queue.
- Rate limits on voting actions.
- Admins can void votes and recompute the result. Every void is audit-logged.
- Popular vote never affects ELO.

### ELO
- ELO changes only when official judges decide an ELO battle. Popular vote never does.
- New players and teams start at 1000. K = 32 for individuals and teams.
- A forfeit on an ELO battle is a loss. Judges never earn ELO.
- Formula (Matt, Nov 30, 2026): expected score E_a = 1 / (1 + 10^((R_b − R_a) / 400)). There are no draws (judges never pick void), so the winner gains round(K × (1 − E_winner)) and the loser loses the same number: every result is exactly zero-sum, in whole numbers. Examples: 1000 vs 1000 moves ±16; at the 400 band edge the favourite winning moves ±3 and the underdog winning ±29. No rating floor and no minimum change.
- A forfeit uses the same formula: the side that forfeited scores 0, the other 1 (Matt, Nov 30, 2026).
- The ratings used are the ones when the result lands (finalize or forfeit), never a snapshot from accept. A player can have several battles open, so the stake shown before the result is an estimate from current ratings.
- A ban, suspension or deletion does not stop a rated battle's result from moving both ratings, and never changes ledger rows already written (Matt, Nov 30, 2026).
- Pair limits against rating farming (Matt, Dec 21, 2026; `lib/pair-guard.js`). Counted per pair of players in either direction, over the 30 days before the battle's result (`finalized_at`); a battle exactly 30 days earlier no longer counts. "Rated" means the battle moved ratings (it has ledger rows):
  - R1: one rated forfeit per pair in any 30 days (the Forfeit button and a missed due date alike). A later forfeit in that window is unrated.
  - R2: at most 3 rated battles per pair in any 30 days, judged or forfeited. The 4th and later are unrated.
  - An unrated battle ends normally (status, result, judging outcome) but moves no rating and writes no ledger rows; `battles.elo_unrated_reason` records why. Unrated battles never count toward the limits, so they never extend the window. The check runs when the result lands, inside the same transaction, after both players' rows are locked, so two battles of one pair finishing at once cannot both be rated.
  - Players are warned (S-B1 review, S-B2, S-B6), never blocked. Rows already in the ledger are never changed.
- Team battles change only team ELO, never individual ELO. One ELO score per team, same formula, zero-sum.
- Each of the three pairings is judged individually. The team that wins at least two of three wins the battle.
- A team can only call out teams within 400 ELO above or below its own.
- The judges' majority is final. A result may be voided or corrected only for cheating, a judge's conflict of interest, a video that breaks the rules, or a technical error, reported within 7 days of the result; serious cheating can be reported at any time (Matt, Dec 22, 2026).
- Result reversal after an appeal: needs approval from two different admins. The site owner counts as one of the two. An admin starts the request (that is approval 1); a second admin approves. No one else can reverse a result. Moderators can recommend a reversal in the case notes only.
- A reversal recalculates ELO for that battle only, by adding ledger rows. Adjustments are logged. Later battles are not recalculated. How the reversal rows are computed is decided with F-H6 † (see OPEN_ITEMS).

### Timing and outcomes
- If a participant misses the submission due date, they forfeit (a loss on ELO battles). If neither submits, the battle is voided with no ELO change.
- The popular vote runs from when the second video is submitted until the 5-day judging window ends.
- ELO or Just for fun is set at draft time and cannot change after acceptance.
- Moderators handle content and user conduct. Admins handle account data, roles and the audit log.

### Call outs
- Direct to a named opponent or named team. No open call outs.
- Valid for 72 hours, then they expire. The creator may edit until the opponent accepts.
- The creator picks the due date from a dropdown: 3, 5 or 7 days after acceptance.
- The 400-point band on ELO call outs is checked at create, at edit, and again at accept against both players' current ratings (Matt, Nov 30, 2026). Out of band at accept: the accept is refused and the call out stays proposed; the creator can cancel it or edit it to Just for fun. Battles already accepted are never rechecked.
- R3 (Matt, Dec 21, 2026): at most one ELO call out or battle per pair, proposed or in play, in either direction. A second ELO call out is refused at review, Send and edit to ELO ("You already have an ELO call out or battle with this player. Finish it first, or pick Just for fun."). At accept only battles in play block: a call out stacked before this rule is refused with a 409 and stays proposed, so the opponent can still decline it and the sender can cancel it or change it to Just for fun. Just for fun call outs are not limited.
- Repeated expiries will carry a penalty. Rules to be defined (F-C9, V2).

### Team battles
- Each team puts up three members, chosen by that team's own officers.
- Pairings follow listed order: first vs first, second vs second, third vs third.

### Teams
- The owner cannot leave without passing ownership to an officer.
- A team can be deleted only when its owner is the sole member. The owner may kick everyone else first.
- Deleted teams are archived. Battle history stays readable. Every team profile and roster change is logged by user.

### Videos
- YouTube links only. Link, title and thumbnail are stored at submission.
- Players must keep their video viewable until 7 days after the result, so a report can be reviewed (Matt, Dec 22, 2026). This is a rule for players: a video that goes down causes no automatic forfeit, and link rechecks stop at the result.
- If a link goes dead or the video is made private, the record shows a gravestone. A better solution is deferred.

### Account deletion
- All identifying information is hard-deleted or anonymized. Battle records stay: results, ratings, judges' picks and written reasons, without the username.
- The user's video links, titles and thumbnails are removed, and so are their judge review videos. The age confirmation is kept. Open battles are forfeited. A request is completed within 30 days, and backups are deleted after 30 days (Matt, Dec 22, 2026).
- The account becomes the Hung Up placeholder. Per-user data compilation (F-H4) answers access and deletion requests.

## 6. Rules added for thin features

### Leaderboard rules (F-F1)
- Ranked by ELO, highest first. Ties go to more rated wins, then the earlier account or team creation date, then id, so no two share a rank.
- Only players or teams with at least 1 rated judged ELO battle appear, and only while that result stands (Matt, Dec 21, 2026). Forfeits, unrated battles (pair limits) and results reversed to void do not qualify anyone.
- W–L counts rated ELO battles, rated forfeits included (Matt, Dec 21, 2026). The profile's ELO record also counts unrated battles, so the two can differ. An opponent's suspension, ban or deletion changes nothing for the other player.
- Banned, suspended and deleted accounts, and archived teams, are hidden and take no rank.
- Two tabs: Players and Teams (Players only, with no tabs, until the teams slice). Name search; results show the overall rank. 25 per page.

### User stats rules (F-F2)
- Player: ELO, ELO record (W-L), Just for fun record (W-L), forfeits, battles judged (judges only).
- Team: ELO, W-L, member count.
- Player record and battle history (S-P3; Matt, Dec 18, 2026): finalized and forfeited battles count; voided ones do not. An unrated ELO battle (pair limits, ELO rules) still counts in the record and the history, labelled Unrated (Matt, Dec 21, 2026). A forfeit is a loss for the side that forfeited and a win for the other, in the ELO or the Just for fun record to match the battle. Forfeits are included in losses and also shown on their own. Leaderboards, the public battle log (F-C8) and popular vote eligibility still follow their own rules.
- Battles judged is not shown on the public profile: it would tell who is a judge.
- Team stats: only finalized battles count until the teams slice decides on forfeits.

### Battle log rules (F-C8)
- The public log shows finalized battles only, newest first.
- Filters: name search (player or team), format (1v1 or 3v3), ELO or Just for fun, result (win or loss, for a searched name).
- No date filter in V1.
- Members also get My battles (S-B3) with Incoming, Outgoing, Active and Past tabs.

## 7. Case system
Reports, disputes, appeals, bugs, and tickets share one case system with one queue. A case has a type, a subject (user, submission, battle, or none), a reporter, an assignee, a status, and internal staff notes.

| Case type | Examples |
|---|---|
| Support ticket | General question, account help, MFA reset request, locked out |
| Bug or system issue | Site error, stuck battle, broken video link |
| Report: user | Harassment, cheating, impersonation, inappropriate name |
| Report: content | Submission or other content that breaks rules |
| Result dispute | Challenge a judged result |
| Appeal | Appeal a ban, suspension, or result decision |
| Judge complaint | Bias or misconduct by a judge |
| Data request | Copy of my data, or delete my data |

Lifecycle: open, assigned, waiting on user, resolved, closed, with reopen allowed.

## 8. Roles
Roles and permissions live in database tables: roles, permissions, role-to-permission mapping, and user-to-role assignments with an optional scope (a team ID for team roles). Changing what a role can do is a data edit, not a code change.

| Role | How obtained | Key abilities |
|---|---|---|
| Visitor | Default | Register, log in. View leaderboards, profiles, team profiles, battle logs (both videos and the judging outcome) |
| Member | Every account, from registration (DOB checked at signup, not stored) | Core loop, teams, tickets and reports. A verified email (`users.email_verified_at`) is also required for call outs and voting |
| Team Officer | Promoted by owner, scoped to a team | Edit team, manage members, pick battle roster |
| Team Owner | Creator or transfer, scoped to a team | Officer abilities plus transfer, delete, promote |
| Judge | Application plus two-admin approval, or super admin assignment | Judge battles. Barred from ELO battles |
| Event Organizer | V2 | Create community events |
| Moderator | Assigned by admins | Case queue, warn, suspend, ban, lift, handle appeals |
| Admin | Assigned by site owner | Manage users, approve judges, audit log, roles, approve result reversals |
| Super Admin | Assigned by site owner | Everything an Admin can do, plus directly assign judge and organizer roles |
| Site Owner | Account creator | Full control, full audit visibility |

## 9. Accepted risks
- Judge supply at launch. Every battle needs 3 judges. Seed judges through a super admin before launch, or call outs will stall. Moderators and admins can sub in as a backstop.
- Small opponent pool. The 400-point limit applies to 1v1 and teams, so some players and teams may have no valid opponent early on.
- Same-team judges. A small community may force a judge to score a teammate's battle. Log every case.
- Dead YouTube links. Handled with a gravestone marker for now.
- Popular vote can be gamed with new accounts. It never affects ELO, and the safeguards limit the damage.

## 10. Coverage check (original items 1 to 69)
1 Register: F-A1. 2 Create a team: F-B1. 3 Manage team members: F-B2. 4 Join a team: F-B2. 5 Create 1v1 call out: F-C1. 6 Create community event: F-D1 (V2). 7 Manage users: F-H1. 8 Ban users: F-G2. 9 Invite to website: F-D4b (V2). 10 Invite to team: F-D4, F-B2. 11 Delete account: F-A5. 12 Submit a ticket: F-G1, F-G4. 13 Cancel a call out: F-C1. 14 Cancel a submission: F-C3. 15 Submit a video: F-C3. 16 Judge a video: F-C4. 17 (not in V1). 18 Judge a battle: F-C4. 19 Edit profile: F-A4. 20 Change a call out before accepted: F-C1. 21 Decline a battle: F-C1. 22 View user stats: F-F2. 23 Search teams: F-B6. 24 Popular vote: F-C2. 25 Block users: F-A6. 26 Comment on submissions and judging: F-C4 (judge reasons), F-C7 (V2). 27 Search battle logs: F-C8. 28 Achievements: F-F3 (V2). 29 Earn or lose ELO: F-C5. 30 ELO decay: F-C5b (V2). 31-33 Team bulletin board and messages: F-B5 (V2). 34 Team battles: F-C1. 35 Build team applications: F-B3 (V2; V1 uses a fixed form in F-B2). 36 Approve or deny applications: F-B2. 37 Transfer ownership: F-B4. 38 Invite to competition: F-D4c (V2). 39 Leaderboards: F-F1. 40 Site statistic reports: F-H5 (V2). 41 Monitor system logs and auth reports: F-H3. 42 View ban lists: F-G2. 43 Suspend user: F-G2. 44 Compile user interactions: F-H3, F-H4. 45 Export reports: F-H5 (V2). 46 Email notifications: F-H7 (in-site F-H7b, V2). 47 MFA: F-A3. 48 Update bio: F-A4. 49 Add social links: F-A4. 50 Report user: F-G1. 51 Update username: F-A4. 52 Change password: F-A3. 53 Archive info on delete: F-A5. 54 Clean up inactive accounts: F-H6b (V2). 55 Correct stuck battles: F-H6. 56 Sub out judges: F-C4. 57-60, 62 Tutorials: F-F5 (V2). 61 Banned word list: F-G2. 63-66 Hall of Fame and Shame: F-F4 (V2). 67 Verify email: F-A1. 68 Verify age: F-A1 (DOB gate V1, real verification F-A1b V2). 69 Verify phone: F-A1b (V2).
