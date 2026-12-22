# GlovesUP V1 Screen Inventory

Doc: 05-screen-inventory. Related: 01-feature-spec (F- IDs), 04-permissions-matrix (who sees what). The wireframes show layout, not what is built. The build order and open items are in OPEN_ITEMS.md.
Last updated: Dec 22, 2026 (register form age notice). Owner: Matt.

## Conventions (read first)
- Screen IDs use the `S-` prefix (example: `S-B1`). Feature IDs use `F-` (example: `F-B1` is Create team; `S-B1` is Create call out).
- `†` marks a detail inferred and not yet confirmed.
- V1 has 48 screens in 6 areas. Staff and judge areas appear only for people who hold those roles. Visitors stay in the public screens until they register or log in; members then work from the dashboard.
- Wireframes and the themed HTML for the key screens live in the wireframe package. Layout comes from the wireframe; behavior comes from 01-feature-spec.

## Design rules
- **Dropdowns over typing.** Use a dropdown or toggle whenever the answer comes from a fixed set: due date (3, 5 or 7 days), format, scoring, judging type, sort, filters, social link platform. Typed text only for names, bio, passwords, messages, reasons, URLs and search.
- **Navigation.** Member nav: Dashboard, Battles (opens S-B3 My battles), Leaderboards. Visitor nav: Leaderboards. Judge nav adds Judging. Teams (both navs) and Battle log (visitors) are added back when those screens are built (Matt, Dec 22, 2026). Footer, on every page: Rules, About, Terms, Privacy. Staff nav: Cases, Moderation, Users, Audit log.
- Staff, judge and settings screens use the same layout, navigation and form styles as the member screens.

```mermaid
flowchart LR
  Public[Public screens] -->|register or log in| Dash[Dashboard]
  Dash --> Account[Account and settings]
  Dash --> Teams[Team screens]
  Dash --> Battles[Battle screens]
  Dash --> Cases[Cases]
  Dash -.judge role.-> Judge[Judge screens]
  Dash -.staff role.-> Staff[Staff screens]
```

## Public screens (16)
Visitors can reach all of these without logging in. Battle detail is the most important: it shows both videos and the judging outcome.

| ID | Screen | What it holds | Features |
|---|---|---|---|
| S-P1 | Home | Top of the leaderboard, recent finalized battles, sign-up and log-in buttons. Upcoming events stay hidden in V1 † | F-F1, F-C8 |
| S-P2 | Leaderboards | Players tab and Teams tab, ranked by ELO, with search. Deleted accounts do not appear. Built (Dec 21, 2026) at `/leaderboards`, players only (no tabs until the teams slice): Rank, Player (link to the profile), Rating and W–L, 25 per page, username search that shows the overall rank, and an empty state for no ranked players and for no matches. No avatars or Team column yet | F-F1 |
| S-P3 | Player profile | Avatar, username, Glover name, ELO, stats, team, battle history, social links when public, and any field the user left visible. Members also see Report and Block buttons. Built (Dec 18, 2026) at `/players/:username`: username, Glover name when set, rating, Battles, Wins, Losses and Forfeits with the ELO and Just for fun split, and the battle history, newest first, 20 per page: opponent, scoring, date, the stored rating change ("+16 1000 → 1016") and Win, Loss, "Win by forfeit" or "Loss by forfeit". An unrated ELO battle shows "Unrated" in place of the rating change and still counts in the record (Dec 21, 2026). Rows link to the battle page for the owner only, until S-P7. A deleted opponent shows as Hung Up, not linked. The rest waits for its slices | F-F2, F-A4, F-A6, F-G1 |
| S-P4 | Team profile | Avatar, name, description, team ELO, roster, team battle history. Members see Apply to join. Archived teams show a read-only history | F-B1, F-B6 |
| S-P5 | Team search | Searchable team list with ELO and member count | F-B6 |
| S-P6 | Battle log | Finalized battles, newest first. Filters: name search, format, ELO or Just for fun, result | F-C8 |
| S-P7 | Battle detail | Both videos, the judging outcome, per-pairing results for team battles, judge reasons (text and review videos) once all judging is complete, and the popular vote when used. A dead video shows the gravestone | F-C8, F-C2, F-C4, F-C5 |
| S-P8 | Register | Email, username, password, date of birth, terms checkbox. Subtitle: "Free to join. Verify your email to call out and join teams." Under-13 signups are blocked. The date of birth hint gives the age and permission rules and says the date is discarded; the checkbox also confirms a parent or guardian's permission for under 18 | F-A1 |
| S-P9 | Verify email | Landing page for the emailed link, with a resend option | F-A1 |
| S-P10 | Log in | Email or username, password, and a Keep me logged in checkbox, then an MFA code step when the account has MFA. Lockout message after repeated failures. Every failed login shows the same message | F-A2, F-A3 |
| S-P11 | Forgot and reset password | Request form, then the reset form behind the emailed link | F-A2 |
| S-P12 | Locked-out help | Ticket form for people who cannot log in or lost their MFA device † | F-G4 |
| S-P13 | Legal pages | Terms of Service (`/terms`) and Privacy Policy (`/privacy`), linked from the footer and the register screen. The conduct rules are section 2 of the Terms; there is no separate community guidelines page (Matt, Dec 22, 2026) | F-A1 |
| S-P14 | Error pages | Not found, no access, and maintenance | All |
| S-P15 | Rules and how it works | `/rules`: call outs, videos, judging, forfeits, ratings, who can see what, reporting a problem, and the flashing lights warning. States the rules as built, so it changes in the same commit as a rule it describes. Not drawn; uses the S-P13 layout | F-C1, F-C3, F-C4, F-C5, F-C6 |
| S-P16 | About | `/about`: what GlovesUP is, its purpose, 13 and older, contact. Not drawn; uses the S-P13 layout | - |

## Member and account screens (10)
| ID | Screen | What it holds | Features |
|---|---|---|---|
| S-M1 | Dashboard | A My profile link to S-P3 on the rating card. An action list (call outs to answer, videos due, judge requests, battles ready to judge), active battles, and recent results. Each item shows its countdown | F-C1, F-C3, F-C4, F-H7 |
| S-M2 | Edit profile | Username (banned-word check), Glover name, avatar, bio, social links (up to 5 rows: platform dropdown plus URL) | F-A4 |
| S-M3 | Privacy and visibility | Hide-field toggles and the social links public or private toggle. Avatar, username, Glover name and battle history show as locked on. Email is listed as never shown | F-A4 |
| S-M4 | Security | Change password, change email, MFA setup and recovery codes, active sessions with a sign-out-everywhere button. Staff are forced through MFA setup here | F-A2, F-A3 |
| S-M5 | Blocked users | List with Unblock. Blocking happens from a profile | F-A6 |
| S-M6 | My teams and invites | Team invites received, applications sent, current memberships with Leave | F-B2 |
| S-M7 | Delete account and data | Shows blockers (team ownership, battles in progress), explains the Hung Up outcome, asks for password, plus an MFA code when the account has MFA. Also holds Request a copy of my data | F-A5, F-H4 |
| S-M8 | My cases | List of the user's reports, tickets, disputes, and appeals, with a thread view where staff replies appear | F-G1, F-G4 |
| S-M9 | New case | Type picker (report user, report content, dispute a result, appeal, bug, ticket, data request), the subject, and a details box. Opened from Report buttons across the site | F-G1 |
| S-M10 | Apply to be a judge | Statement box, then a status view (pending, approved, denied) | F-E1 |

## Team screens (4)
Team management sits on one screen with tabs. Leaving a team is on the member side (S-M6).

| ID | Screen | What it holds | Features |
|---|---|---|---|
| S-T1 | Create team | Name, description, avatar | F-B1 |
| S-T2 | Manage team | Tabs for Roster (promote, demote, suspend, ban, kick, remove), Applications (approve or deny, with the applicant's message), and Invites (send and track). Officers cannot act on other officers † | F-B2 |
| S-T3 | Edit team profile | Name, description, avatar, and a Change history tab showing who changed what and when | F-B1 |
| S-T4 | Team settings | Transfer ownership to an officer, and Delete team, enabled only when the owner is the last member. Shows the blocker when it is not. Deleting archives the team | F-B4 |

## Battle screens (7)
These follow the battle lifecycle in order. Every screen shows its countdown.

| ID | Screen | What it holds | Features |
|---|---|---|---|
| S-B1 | Create call out | A four-step form: opponent (named player or team, with ELO and a within-400 check on ELO call outs), format (1v1 or 3v3, with the roster picker for team battles), scoring and judging (ELO or Just for fun; Official judges only until popular vote is built; ELO always requires official judges), and due days (dropdown: 3, 5 or 7). Ends with a review screen. Pair limits (Matt, Dec 21, 2026): an ELO call out to a player you already have an ELO call out or battle with is refused ("You already have an ELO call out or battle with this player. Finish it first, or pick Just for fun."); when the pair is at a rated limit the Review card warns, with the date it lifts: "You two already had a rated forfeit in the last 30 days. A forfeit in this battle won't change ratings if it happens before [date]. A judged result still counts." or "You two already have 3 rated battles in the last 30 days. This battle won't change ratings if it ends before [date]." Send still works | F-C1, F-C2 |
| S-B2 | Call out detail | The proposal, a 72-hour countdown, and the buttons that fit the viewer: Accept and Decline for the opponent, Edit and Cancel for the creator. After a missed due date, a Result card: "[name] missed the due date. [name] wins by forfeit." or "Neither video came in. The battle is void." (worker slice); after the Forfeit button, "[name] forfeited. [name] wins by forfeit." A Your actions card links to S-B6, shown only while the viewer can forfeit. A forfeited or voided battle shows no due dates, no Submit video button and no judge panel. On ELO battles (slice 2d): "Rating at stake" in the terms card while proposed and in play, the viewer's own "+N" on a win and "−N" on a loss from current ratings, with the hint "Based on current ratings. The final change uses the ratings when the result is in."; after the result, the viewer's own line "Rating +N (old → new)" on the Outcome card (finalize) and the Result card (forfeit). Not drawn in the wireframes; uses the `elo-delta` style. Judges (S-J2) and Just for fun battles show none. Accepting an ELO call out whose players are now more than 400 apart is refused: "Your ratings have moved more than 400 apart since this call out was sent. It can't be accepted as ELO." Pair limits (Matt, Dec 21, 2026): the same warning as S-B1 under the stake while proposed and in play; after an unrated result, "Unrated. You two already had a rated forfeit in the 30 days before this one." (or "…3 rated battles…") replaces the rating line on the Outcome and Result cards, for both players. Accepting while the pair already has an ELO battle in play is refused (409, the call out stays proposed): "You two already have an ELO battle in play. This call out can't be accepted until it ends. You can decline it, and the sender can cancel it or change it to Just for fun." | F-C1, F-C5, F-C6 |
| S-B3 | My battles | Tabs for Incoming, Outgoing, Active, and Past. Past links to battle detail. Target of the Battles nav link | F-C1, F-C8 |
| S-B4 | Panel status | A section of S-B7 (the battle page), not its own page. Read-only. Each drawn judge as J1, J2, J3 with their status (Waiting for reply, Accepted, or Judged once they submit) and a reply countdown. Players see statuses only, never judge names or picks (Matt, Nov 25, 2026). After finalize the battle page adds the Judging outcome card: winner, "2 of 3" or "3 of 3", and each judge's username, pick and reason. Shows a waiting message when fewer than 3 judges are drawn. No buttons | F-C4 |
| S-B5 | Submit video | Paste a YouTube link, preview with the saved title and thumbnail, Replace and Cancel before the lock (the due date, or the second video going in), and the due-date countdown. The link field says to keep the video viewable until 7 days after the result (01-feature-spec, Videos). The opponent shows as Waiting or Submitted; their video appears once both are in or the due date passes | F-C3 |
| S-B6 | Forfeit confirmation | Its own page (`/callouts/:id/forfeit`, as the wireframe draws it), opened from the battle page; works without JavaScript. States the ELO loss at current ratings on ELO battles, or no rating change on Just for fun, or, when the pair limits would make the forfeit unrated, "Unrated: your rating won't change." and why (Matt, Dec 21, 2026), with Yes, forfeit and Go back. A battle that cannot be forfeited shows an error page with the reason and no form. For team battles it will state who is forfeiting (teams slice) | F-C6 |
| S-B7 | Battle detail, member view | The public battle detail (S-P7) plus participant actions: Submit video, Forfeit, Report or dispute the result. Eligible voters see the vote buttons when popular vote is on | F-C3, F-C6, F-C2, F-G1 |

Submission and judging deadlines show as countdowns on S-B2, S-B4, S-B5 and S-B7, so no separate deadline screen is needed.

## Judge and staff screens (11)
Staff screens are shown by permission. Which role sees which screen follows 04-permissions-matrix.

| ID | Screen | Who | What it holds | Features |
|---|---|---|---|---|
| S-J1 | Judge dashboard | Judge | Requests with Accept and Decline; Accepted with judging deadlines, Recuse while waiting on videos, and Judge (opens S-J2) once both videos are in; History with View on submitted and finalized rows. Shows only the judge's own assignments, never co-judges | F-C4, F-E1 |
| S-J2 | Judging | Judge, or a moderator or admin subbing in | Both videos side by side (thumbnail and link; embedded players come with the battle log slice), only while the judge may watch (04-permissions-matrix, Battle videos); otherwise a notice says why they can't judge. The judge picks the winner (once in a 1v1, once per pairing in a team battle) and gives a typed reason (up to 2,000 characters), a YouTube link to a video of themselves watching and judging (Check link shows the title), or both. At least one is required. Without JavaScript the reason fields always show. Submit locks the judgment; Recuse myself until then. After submitting the judge sees their own judgment only; after finalize, the judging outcome | F-C4 |
| S-S1 | Case queue | Moderator and up | One queue for every case type, filterable by type, status, and assignee | F-G3 |
| S-S2 | Case detail | Moderator and up | The reporter's thread, internal staff notes, the linked subject, status and assignee controls, and shortcut actions: warn, suspend, ban, remove content. Moderators can note a recommended reversal here | F-G3, F-G4, F-G2 |
| S-S3 | Moderation lists | Moderator and up | Active bans and suspensions with Lift, plus the banned-word list | F-G2 |
| S-S4 | User admin | Admin and up | User search, a record view where any field can be edited, MFA reset, password reset, force logout, unlock, and role assignment | F-H1, F-H2 |
| S-S5 | Judge applications | Admin and up | Pending applications with the approval count (two admins required), plus direct assign for super admins and Revoke | F-E1 |
| S-S7 | Roles and permissions | Admin and up | Role list and a role-by-permission grid. Changes are data edits | F-H2 |
| S-S8 | Audit log | Admin and up | Searchable log by actor, action, and date, plus a per-user timeline and authentication reports | F-H3 |
| S-S9 | Data requests | Admin and up | Access and deletion requests with a compile-and-export action and a deletion confirmation step | F-H4 |
| S-S10 | Stuck battles and reversals | Admin and up | Battles past their windows with no result, with actions to set the result or void. Also reversal requests: an admin starts one (approval 1), a second admin approves, then ELO is recalculated for that battle only | F-H6, F-C5 |

## Shared elements and states
Designed once, reused everywhere.

| Element | Where it appears | Behavior |
|---|---|---|
| Gravestone | Battle detail and any video slot | Replaces a video whose YouTube link is dead or private (`dead_link`, set by the worker's daily recheck). Shows the saved title and a note that the video is gone ("This video is gone. The link is dead or the video was made private."), with no link. Built on S-B5, the S-B2 battle status card and S-J2 (worker slice); S-P7 with the battle log slice. The saved thumbnail is not shown yet † |
| Hung Up placeholder | Battle logs, rosters, leaderboard history | Darkened gloves hanging over a wire in muted monochrome. Replaces the name and avatar of a deleted account. Not clickable |
| Countdown | Call out, judge response, submission, judging | Shows time left and the exact due date. Time left is whole days, rounded down, from 48 hours out ("2 days left"), whole hours below that ("47 hours left"), and "Less than 1 hour left" under an hour. The due date is page text, not only a tooltip, shown as a separate item next to the time left (they wrap onto two lines on a narrow screen). It displays in the viewer's browser time zone with the short zone name ("Due Nov 25, 4:54 PM CST"); without JavaScript it falls back to UTC, labelled UTC ("Due Nov 25, 22:54 UTC"). Turns urgent in the last 24 hours, inclusive |
| Report button | Profiles, battles, submissions | Opens S-M9 with the subject filled in |
| ELO badge | Profiles, leaderboards, call outs | Shows rating, and a small mark for team versus player |
| Empty states | Every list | A plain sentence and one next action, such as Create a call out |
| Permission gate | Any restricted screen | Logged-out visitors go to log in. Logged-in users without access see the no-access page |
| Verification banner | Member screens | Shown until the email is verified. Blocks call outs and voting until then |
