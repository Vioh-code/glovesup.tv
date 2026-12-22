# GlovesUP V1 Data Model

Doc: 02-data-model. Related: 01-feature-spec (F- IDs), 03-state-flows (timers and statuses), 04-permissions-matrix.
Last updated: Dec 22, 2026 (date of birth not stored, last login). Owner: Matt.

## Conventions (read first)
- `†` marks a detail inferred and not yet confirmed. Everything without `†` is decided.
- Types: `uuid`, `text`, `integer`, `boolean`, `timestamp`, `json`, `bytes`, `enum`. Database is Postgres.
- Every table has an `id uuid` primary key unless stated otherwise. Foreign keys are named `<table>_id` or `<role>_id` and point at `id`.
- "On deletion" column (account deletion, F-A5): **Delete** removes it, **Anon** replaces it with the Hung Up placeholder, **Keep** leaves it so history stays intact.
- A call out and a battle are one table. A call out is a battle in the `proposed` state.

## Entity map
This diagram was reconstructed from the field lists below. Check it against the tables if they ever disagree: the tables win.

```mermaid
erDiagram
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  roles ||--o{ role_permissions : has
  permissions ||--o{ role_permissions : in
  users ||--o{ team_members : joins
  teams ||--o{ team_members : has
  users ||--o{ battles : creates
  teams ||--o{ battles : fights
  battles ||--|{ battle_slots : splits_into
  battle_slots ||--o{ submissions : collects
  battle_slots ||--o{ votes : collects
  battles ||--o{ judge_assignments : drawn_for
  judge_assignments ||--o{ judgments : picks
  battle_slots ||--o{ judgments : judged_in
  battles ||--o{ elo_ledger : moves
  battles ||--o{ result_reversals : may_have
  users ||--o{ cases : opens
  cases ||--o{ case_events : has
  cases ||--o{ moderation_actions : causes
  users ||--o{ audit_log : acts
```

## 1. Accounts and profiles

### users
| Field | Type | Notes | On deletion |
|---|---|---|---|
| id | uuid | Primary key. Every other table points here | Keep |
| username | text, unique (case-insensitive) | 3 to 20 characters: A-Z, a-z, 0-9, `_`, `-`. Banned-word checked | Anon |
| glover_name | text | Always public | Anon |
| email | text, unique (case-insensitive) | Never shown to other users. Required unless status is deleted | Delete |
| email_verified_at | timestamp | Null until verified. Every account is a Member from registration; this gates call outs and voting | Delete |
| password_hash | text | bcrypt, cost 12. Required unless status is deleted | Delete |
| age_gate_passed | boolean | Computed at signup (13 or older on the day of signup). The only record of the age check: the date of birth is never stored (Matt, Dec 22, 2026). A refused signup writes no row | Keep |
| terms_accepted_at | timestamp | When the user ticked the Terms and Privacy box at signup. Required unless status is deleted | Delete |
| mfa_secret, recovery_codes | bytes | Required for staff | Delete |
| avatar_url, bio | text | Avatar is always public | Delete |
| status | enum | active, suspended, banned, deleted | Keep (set to deleted) |
| elo_rating | integer | Starts at 1000. Cached copy of the latest ledger row | Keep |
| last_login_at | timestamp | Set on each successful login. Null until the first login after Dec 22, 2026. A "Keep me logged in" session can stay active up to 30 days without a new login. Never displayed | Delete |
| created_at, deleted_at | timestamp | | Keep |

### profile_settings
| Field | Type | Notes | On deletion |
|---|---|---|---|
| user_id | uuid | One row per user | Delete |
| hidden_fields | json | Fields the user chose to hide. Avatar, username, Glover name and battle history cannot be hidden | Delete |
| social_links_public | boolean | One public or private toggle for all links | Delete |

### social_links
| Field | Type | Notes | On deletion |
|---|---|---|---|
| user_id | uuid | | Delete |
| platform | enum | youtube, instagram, tiktok, facebook, x, discord, twitch, website | Delete |
| url | text | Max 5 rows per user. `position integer` orders them | Delete |

### sessions and blocks
| Table | Fields | On deletion |
|---|---|---|
| sessions | user_id, device, ip, last_seen_at, revoked_at. Active-session list (F-A2). Not built yet | Delete |
| session | sid, sess, expire. Login session store used by connect-pg-simple. Created by a migration, never auto-created | Delete |
| blocks | blocker_id, blocked_id, created_at | Delete |

### user_roles
| Field | Type | Notes |
|---|---|---|
| user_id, role_id | uuid | Links a user to a role |
| scope_type, scope_id | text, uuid | Null for site-wide roles. Team roles carry the team id |
| granted_by, granted_at | uuid, timestamp | Who assigned it |

## 2. Teams
Teams are never hard-deleted. A deleted team is archived so battle history stays readable.

### teams
| Field | Type | Notes |
|---|---|---|
| id | uuid | |
| name, description, avatar_url | text | Edited by owner and officers |
| owner_id | uuid | Points to users. Changes on ownership transfer |
| elo_rating | integer | One score for the whole team. Starts at 1000 |
| status | enum | active or archived |
| created_at, archived_at | timestamp | |

### team_members
| Field | Type | Notes |
|---|---|---|
| team_id, user_id | uuid | One row per membership |
| role | enum | member or officer. The owner is `teams.owner_id` |
| status | enum | active, suspended, banned, left, removed |
| joined_at, ended_at | timestamp | |
| ended_by | uuid | Who removed or banned them. Null when they left |

### team_applications and team_invites
| Field | Type | Notes |
|---|---|---|
| team_id, user_id | uuid | |
| message | text | Applications only. Fixed form with a message in V1 |
| invited_by | uuid | Invites only |
| status | enum | pending, approved, denied, withdrawn, accepted, declined, expired † |
| decided_by, decided_at | uuid, timestamp | |

### team_change_log
| Field | Type | Notes |
|---|---|---|
| team_id, changed_by | uuid | Every profile and roster change is logged by user |
| field, old_value, new_value | text | |
| changed_at | timestamp | |

## 3. Battles, submissions, judging, ELO
Every battle has one or more slots. A 1v1 has one slot. A team battle has three, each a pairing judged on its own.

### battles
| Field | Type | Notes |
|---|---|---|
| kind | enum | single or team |
| scoring | enum | elo or fun. Set at draft, locked after acceptance |
| judging | enum | official or popular. Set at draft. ELO battles must be official |
| challenger_user_id, opponent_user_id | uuid | Single battles |
| challenger_team_id, opponent_team_id | uuid | Team battles |
| created_by | uuid | Who sent the call out |
| status | enum | proposed, accepted, declined, cancelled, expired, awaiting_panel, submissions_open, judging, finalized, forfeited, voided. `stuck` is added with F-H6. `accepted` stays in the enum but is never stored (CHECK): accept goes straight to awaiting_panel (slice 2c-1) |
| elo_band_ok | boolean | Opponent was within 400 ELO (inclusive) when the call out was created or last edited. Must be true on ELO battles; null on Just for fun |
| submission_days | integer | 3, 5, or 7, chosen by the creator from a dropdown |
| created_at, updated_at | timestamp | updated_at changes on every edit; accept checks it so the opponent accepts the terms they saw |
| expires_at | timestamp | Creation plus 72 hours. Editing does not move it |
| accepted_at, submissions_due_at, judging_due_at, finalized_at | timestamp | Due dates computed from acceptance and from the second submission. A day is a fixed 24 hours (no daylight saving shift). finalized_at is when the result became final: the third judgment, the due date on a missed-due-date forfeit or a void (worker slice), or the moment of the click on an explicit forfeit |
| result | enum | challenger, opponent, or void. Set at finalize (CHECK: a finalized battle has result and finalized_at), and on a forfeit (the side that did not forfeit) or a void (void) |
| forfeited_by | uuid | User or team that forfeited, or null. Set exactly when status is forfeited (CHECK battles_forfeit, with forfeit_reason, a challenger or opponent result and finalized_at) |
| forfeit_reason | enum | explicit or missed_deadline. The worker sets missed_deadline; the Forfeit button (F-C6, S-B6) sets explicit. Both write through `applyForfeit()` in `lib/forfeit.js` |
| elo_unrated_reason | text | Null, or why an ELO result moved no rating under the pair limits (01-feature-spec, ELO): `pair_forfeit_limit` or `pair_battle_limit`. Set by `applyResult()` (`lib/elo.js`) in the result's transaction; such a battle has no ledger rows. CHECK battles_elo_unrated: only on ELO battles that are finalized, forfeited or voided. Voided is allowed so a later void (reversal, F-H6) keeps the record (Matt, Dec 21, 2026). Index battles_elo_pair: least and greatest player id, then finalized_at, ELO 1v1 only. Migration `1801440000000_elo_pair_guard` |

A missed due date (worker slice): one side in, the other side forfeits (status forfeited); neither in, the battle is voided (status voided, result void; CHECK battles_voided). The slot result matches.

`awaiting_panel` means the 3 judges have not all accepted yet. Submissions are open in this state. `submissions_open` means the panel is complete and videos are still coming in. `judging` means both videos are in and 3 judges have accepted; `judging_due_at` is set (5 days) when the battle enters it (CHECK: judging needs judging_due_at). Every status move runs in one transaction holding the battle row lock.

### battle_slots
| Field | Type | Notes |
|---|---|---|
| battle_id | uuid | |
| position | integer | 1 to 3. Pairs first listed vs first listed, and so on |
| challenger_user_id, opponent_user_id | uuid | Who fights in this slot. A 1v1 slot (position 1) is created in the same statement as the accept |
| result | enum | challenger, opponent, or void. Set at finalize, and on a forfeit or void |

### submissions
| Field | Type | Notes |
|---|---|---|
| slot_id, user_id | uuid | |
| youtube_url, video_id | text | YouTube links only |
| title_snapshot, thumbnail_snapshot | text | Saved at submission so a dead link still shows context. The thumbnail is kept only from https://i.ytimg.com (the one image host the CSP allows), otherwise null |
| status | enum | submitted, replaced, cancelled, dead_link |
| last_checked_at | timestamp | Last time the worker re-checked the link (see 03-state-flows). A dead answer sets dead_link; a later live answer sets it back to submitted |
| submitted_at, locked_at | timestamp | locked_at is set on both live submissions, in one statement, when the second video goes in. One live submission (submitted or dead_link) per player per slot; replaced and cancelled rows stay as history |

### judge_assignments
One panel of three judges per battle. A team battle uses the same three for all its slots.
| Field | Type | Notes |
|---|---|---|
| battle_id, judge_user_id | uuid | Three active judges per battle. Unique pair: one row per judge per battle ever, so a judge who declined is never drawn again for that battle |
| status | enum | drawn, accepted, declined, recused, replaced, scored. The worker sets replaced (worker slice) |
| drawn_at, respond_by | timestamp | Judges have 48 hours to accept before replacement (CHECK: respond_by = drawn_at + 48 hours) |
| responded_at | timestamp | When the judge accepted or declined |
| recused_at | timestamp | When the judge recused. Set exactly when status is recused (CHECK) |
| score_due_at | timestamp | Five days after the battle enters judging. Set once per judge: a replacement gets a fresh 5 days, the others keep theirs |
| replaced_at | timestamp | When the worker replaced the judge. Set exactly when status is replaced (CHECK) |
| replaced_reason | text | no_reply (past respond_by) or no_pick (past score_due_at). Set exactly when status is replaced (CHECK). Staff sub-in reasons are added with their slice |
| replaced_by | uuid | Moderators and admins can sub in (unused until that slice) |

### judgments
One row per judge per slot. A 1v1 has one row per judge; a team battle has three.
| Field | Type | Notes |
|---|---|---|
| assignment_id, slot_id | uuid | |
| pick | enum | challenger or opponent. Required. Judges never pick void |
| reason_text | text | Typed reason, stored trimmed, 1 to 2,000 characters. At least one of reason_text or reason_video_url is required (CHECK) |
| reason_video_url, reason_video_id | text | YouTube link to the judge's review video (canonical watch url) and its id. Both or neither (CHECK). Same format and oEmbed checks as battle videos. No title or thumbnail snapshot |
| submitted_at, reasons_public_at | timestamp | reasons_public_at is set on every judgment of the battle at finalize (once all judging is complete). It stays null when a player forfeits during judging |

Unique (assignment_id, slot_id). Kept for history (no cascade). An assignment becomes `scored` when its judgment is saved. A seat on the panel is an `accepted` or `scored` assignment (slice 2c-2).

### votes (popular vote)
| Field | Type | Notes |
|---|---|---|
| slot_id, voter_id | uuid | One vote per account per slot |
| choice | enum | challenger or opponent |
| cast_at | timestamp | |
| source_hash | text | Hashed IP or device, used only to flag bursts † |
| voided_at, voided_by | timestamp, uuid | Admins can void and recompute |

### elo_ledger
Append-only: a trigger refuses UPDATE and DELETE (slice 2d, migration `1800576000000_elo_ledger`).
| Field | Type | Notes |
|---|---|---|
| subject_type, subject_id | text, uuid | user or team (CHECK). subject_id has no foreign key: it points at users or, from the teams slice, teams |
| battle_id | uuid | Null exactly on `adjustment` rows (CHECK). Battles with ledger rows cannot be deleted (RESTRICT) |
| rating_before, rating_after, delta, k_factor | integer | K is 32. CHECK delta = rating_after − rating_before |
| reason | text | result, forfeit, appeal_reversal, adjustment (CHECK). Finalize writes `result`; a forfeit writes `forfeit` on both rows |
| created_at, created_by | timestamp, uuid | created_at defaults to the clock time (`clock_timestamp()`), read after the row locks, so rows for one subject are in order. created_by is null for system rows (finalize, the worker) and for an explicit forfeit, where `battles.forfeited_by` names the player |

One `result` or `forfeit` row per battle and subject (partial unique index `elo_ledger_one_result`), so a battle can never move a rating twice; reversal and adjustment rows are not limited by it. There are no opening rows: a subject's first row starts from 1000. An unrated battle (pair limits, `battles.elo_unrated_reason`) writes no rows, not zero-change rows, so the ledger holds only real rating moves.

The current rating on users and teams is a cached copy of the latest ledger row (1000 with no rows), written in the same transaction as the row. Both players' rows are locked in id order before the ratings are read. A reversed appeal adds ledger rows for that battle only and does not recalculate later battles; how those rows are computed is decided with F-H6 †.

### result_reversals
A result can change only through this table, and only after two different admins approve.
| Field | Type | Notes |
|---|---|---|
| battle_id, case_id | uuid | Linked to the appeal or dispute case |
| proposed_result | enum | challenger, opponent, or void |
| requested_by | uuid | An admin. Counts as approval 1 |
| approved_by | uuid | A second, different admin. The site owner can be either. Must differ from requested_by |
| status | enum | pending, approved, rejected, withdrawn |
| requested_at, decided_at | timestamp | |

## 4. Cases, roles, audit

### cases and case_events
| Field | Type | Notes |
|---|---|---|
| type | enum | ticket, bug, report_user, report_content, result_dispute, appeal, judge_complaint, data_request |
| subject_type, subject_id | enum, uuid | User, submission, battle, or none |
| reporter_id, assignee_id | uuid | Reporter may be null for a logged-out ticket † |
| status | enum | open, assigned, waiting_on_user, resolved, closed. Reopen returns it to open |
| opened_at, closed_at | timestamp | |
| case_events | case_id, actor_id, kind, body, is_internal, created_at | Comments, status changes, assignments. Internal notes are staff-only |

### moderation_actions
| Field | Type | Notes |
|---|---|---|
| target_user_id | uuid | |
| type | enum | warn, suspend, ban, lift |
| reason, case_id | text, uuid | Linked to the case that caused it |
| starts_at, ends_at | timestamp | Null end means open-ended |
| created_by | uuid | Moderator or admin |

### roles, permissions, role_permissions
| Table | Fields | Notes |
|---|---|---|
| roles | id, key, name, scope_type | Scope is site or team. Adding a role is a data insert. Seeded site roles: member, judge, moderator, admin, super_admin, site_owner. Team roles come with the teams slice |
| permissions | id, key, description | One row per action in 04-permissions-matrix. Each slice seeds the rows it enforces (slice 2c-1: battle.elo.enter, judge.assignment.respond; slice 2c-2: judge.judgment.submit) |
| role_permissions | role_id, permission_id, effect | Changing what a role can do is an edit here, not a code change. effect is allow or deny. A deny on any role the user holds wins over every allow (the matrix's NO, e.g. judges barred from ELO battles) |

Every active account is a Member without a user_roles row; the member role carries the baseline permissions. Inactive accounts (suspended, banned, deleted) can do nothing. user_roles rows are deleted with their user. `granted_by` is null for grants made outside the app (scripts/grant-role.js).

### judge_applications
| Field | Type | Notes |
|---|---|---|
| user_id, statement | uuid, text | |
| status | enum | pending, approved, denied, withdrawn |
| approvals | application_id, admin_id, decision, decided_at | Two admin approvals required. A super admin's direct assignment skips this table and is audit-logged |

### banned_words
| Table | Fields | Notes |
|---|---|---|
| banned_words | id, word, added_by, added_at | Checked on names and bios |

No scheduled_jobs table (Matt, Nov 25, 2026). The one-minute worker sweeps the due columns (expires_at, submissions_due_at, respond_by, score_due_at, and last_checked_at for video rechecks); each has a partial index. scheduled_jobs returns only when email retries need it (F-H7). See 03-state-flows.

### notifications
| Field | Type | Notes |
|---|---|---|
| user_id | uuid | |
| template, payload | text, json | Email only in V1 |
| status, sent_at | enum, timestamp | queued, sent, failed |

### audit_log
Append-only. No update or delete in application code.
| Field | Type | Notes |
|---|---|---|
| actor_id | uuid | Null for system actions |
| action | text | create_battle, ban_user, assign_role, and so on |
| object_type, object_id | text, uuid | |
| before, after | json | Snapshots. Personal values are redacted before storing † |
| ip_hash, created_at | text, timestamp | |

## 5. Deletion and anonymization
When a user deletes their account, every identifying field is removed and battle history stays. The account becomes the Hung Up placeholder: a pair of darkened gloves hanging over a wire, in muted monochrome.

| Data | Action | Reason |
|---|---|---|
| Email, password hash, last login, MFA secrets, sessions | Hard delete | Identifies the person |
| Avatar, bio, social links, profile settings, blocks | Hard delete | Personal content |
| Username and Glover name | Replace with Hung Up placeholder | History needs a name to show |
| Battles, slots, judgments (pick, typed reason), scores | Keep | Battle history preservation |
| Judge review videos (link, id) | Remove (Matt, Dec 22, 2026) | Can identify the person |
| Submissions (link, video id, title, thumbnail) | Remove these fields, keep the row (Matt, Dec 22, 2026) | Can identify the person. The row keeps the battle record whole |
| ELO ledger | Keep | Ratings stay consistent. The account leaves leaderboards |
| Team memberships | End the membership, keep the row | Team history stays readable |
| Audit log | Keep, personal values redacted from before/after † | Oversight needs the trail |
| Case records the user opened | Keep, personal text redacted † | Staff need the outcome |
| Backups | Deleted after 30 days (Matt, Dec 22, 2026). Deletion is complete then | Backups cannot be edited |

Before anonymizing, the system checks:
1. A team owner must first transfer the team or delete it. An owner cannot leave with other members still in the team.
2. Battles still in progress are forfeited so opponents are not left waiting (Matt, Dec 22, 2026).
3. An admin confirms the deletion in the data request case, and the confirmation is audit-logged (F-H4).
