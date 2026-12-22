# GlovesUP V1 theme + wireframes

Open `index.html` in a browser (relative paths, no server needed).

css/theme.css        fonts, tokens, reset, typography, backgrounds
css/components.css   shared components (header, buttons, cards, pills, rows, tables, forms, judge card, auth, team card, ...)
css/screens.css      page-level layouts only
css/fighter-card.css OPTIONAL fighter card + tier badge from the old build (not linked on any page)
fonts/ images/       woff2 files and sample avatars

Load order on every page: theme.css -> components.css -> screens.css

## Screens (pages/)
Home (S-P1) is index.html. The other drawn screens are in pages/:

Public:  leaderboards, profile, team-profile, teams, battle-log, battle, register, verify-email,
         login, forgot-password, locked-out, legal, error
Member:  dashboard, settings, security, blocked-users, my-teams, delete-account, my-cases,
         new-case, apply-judge
Team:    create-team, team-manage, team-edit, team-settings
Battle:  create-callout, callout-respond, my-battles, judge-panel, submit-video, forfeit
Judge:   judging-queue, score
Staff:   staff-queue, staff-case, staff-moderation, staff-users, staff-judge-apps, staff-roles,
         staff-audit, staff-data-requests, staff-stuck

battle covers S-P7 and S-B7. settings covers S-M2 and S-M3.
Not drawn: Rules (S-P15) and About (S-P16), which use the legal layout, and the contents of the
Teams tab on Leaderboards (same table as players).

The grey "Screen ..." strip at the bottom of each page is a wireframe note (.screen-note). Delete before launch.
