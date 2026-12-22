# GlovesUP V1

Competitive gloving platform. Members call out a named player or team, both submit a YouTube video, 3 judges (or a popular vote) pick the winner, and official judged ELO battles move ratings. Owner and only developer: Matt (City of Elk City IT).

## Where things stand
- Features come first. All data is disposable and will be wiped before launch.
- The deploy workflow is disabled, so a merge to main does not deploy. The Linode gets rebuilt fresh at launch prep.
- Work through the build order in OPEN_ITEMS.md. Launch prep comes after it.

## Hard stops
Only these two:
1. Matt does every merge. Never merge, run `gh pr merge` or push to main.
2. No Linode access. Never connect to it, run anything on it, or ask Matt to change it before launch prep.

## Source of truth
Read these before building. If code and docs disagree, ask at the start of the slice; do not guess.

| File | Use |
|---|---|
| docs/00-README.md | Index and conventions |
| docs/01-feature-spec.md | Features (F- IDs), rules, judging rules, ELO |
| docs/02-data-model.md | Tables and fields |
| docs/03-state-flows.md | Timers, battle states, YouTube checks, jobs |
| docs/04-permissions-matrix.md | Who can do what. Enforce on the server, never only in the UI |
| docs/05-screen-inventory.md | Screens (S- IDs), what each shows |
| wireframes/ | Static HTML layout and theme reference. Open pages/ in a browser |
| OPEN_ITEMS.md | Build order, open decisions and bugs, launch prep |

Items marked with a dagger in the docs are undecided. Ask about them at the start of the slice.

Known differences, not conflicts: the spec requires a verified email for call outs and voting, and MFA for staff. Both are deferred to launch prep. Build without them and leave the spec as it is.

These files live in this repo and are the master copies. Edit them here, in the same commit as the code.

## Stack
**Machines**
- Dev box: Ubuntu 24.04 LTS, user `edmin`, repo at `~/glovesup`, local Postgres 16. Nothing is served from it; run Node directly.
- Production (Linode, domain glovesup.tv): out of date and off limits until the rebuild. Settings to reuse are in OPEN_ITEMS.md, Launch prep.

**Stack**
- Runtime: Node 24 LTS. Dev box 24.22.3, npm 11.19.1. `package.json` sets `engines.node` to `>=24`.
- App: Express 4, EJS server-rendered views, Passport (local), express-session with connect-pg-simple (table from a migration), bcrypt, helmet. CSRF is hand-written (`lib/csrf.js`, session-bound token, `crypto.timingSafeEqual`). The app refuses to start without `SESSION_SECRET` (see `.env.example`).
- Data access: plain `pg` with SQL. Shared pool in `db.js`. Sequelize and pg-hstore are removed.
- Database: Postgres. Settings: PORT, DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME. Node loads them with `--env-file` (no dotenv). Dev box: `.env.dev` (`glovesup_dev`) and `.env.test` (`glovesup_test`), both as role `glovesup_dev`.
- Migrations: node-pg-migrate 9 via `scripts/migrate.js` (runner API, reads DB_* from the env file). Files in `migrations/`, CommonJS, `<timestamp>_<name>.js`. Tracking table `pgmigrations`. Pick migration timestamps by hand, 10 days after the previous one.
- Tests: Node's built-in runner (`node --test`, files in `test/*.test.js`) against `glovesup_test`. No linter. The test setup and the migration tests refuse to run unless DB_NAME ends in `_test` (`test/helpers/guard.js`, preloaded by `npm test`). Never export an env file into the shell: `--env-file` does not override a variable that is already set.
- Timers: one-minute worker (`scripts/worker.js`) that sweeps the due columns (no `scheduled_jobs` table). Dev box: `npm run worker:dev` by hand, no cron.
- The app binds to 127.0.0.1.

**Commands**
| Task | Command |
|---|---|
| Install | `npm ci` |
| Run dev | `npm run dev` (`node --env-file=.env.dev --watch index.js`), serves http://127.0.0.1:3000/health |
| Run tests | `npm test` (`node --env-file=.env.test --require ./test/helpers/guard.js --test --test-concurrency=1`; files share `glovesup_test`, so they run one at a time) |
| Migrate dev | `npm run migrate` (up, all pending). `npm run migrate -- down` reverts the latest one |
| Migrate test DB | `npm run migrate:test` (same, against `.env.test`) |

## Session start (every session)
1. `git pull`, confirm the working tree is clean and you are on a feature branch from main, not main itself.
2. Run the test suite. If it fails before you change anything, report that first.
3. Read STATE.md (project root, never committed), then the slice in OPEN_ITEMS.md and the docs it names.
4. Ask everything the slice needs decided (daggers, open decisions, conflicts) at once. Then build without stopping.
5. Do NOT run dependency updates here. See Monthly updates.

## Working rules
- One slice per session: a user-facing path built end to end (schema, server, screen, tests). Follow the build order in OPEN_ITEMS.md.
- Branch per slice from main, named `slice/<short-name>`. Push it after tests pass and give Matt the compare link and pull request description (`gh` is not installed). Only Matt merges, in the GitHub UI.
- Write tests first for rules that cannot be wrong: ELO math (K=32, start 1000), the +/-400 band, 2-of-3 judge majority and 2-of-3 pairings in a team battle, the two-admin reversal, permission checks, 72h/48h/5-day timers.
- Commit small. Commit messages name the IDs touched, for example `S-J2, F-C4: judge pick plus reason`.
- Change a decision in the docs in the same commit as the code. Do not leave docs behind.
- Use the wireframes for layout and the theme tokens in wireframes/css/theme.css. Do not invent new colors or fonts.
- Dropdowns over typing wherever the answer comes from a fixed set.
- Videos are YouTube links only (no uploads). Validate format, then confirm with oEmbed; recheck daily and mark dead_link.
- Keep the repo lean: only files that belong in the deployed project.
- No score cards in V1. Do not add them.
- When Matt pastes an error, go straight to diagnosis and a fix.

## Session end (every session)
1. Tests green, branch pushed, compare link and pull request description given to Matt.
2. Overwrite STATE.md (do not append): only what's built and what's next. Keep it to one screen.
3. Update any docs whose decisions changed. Update OPEN_ITEMS.md: delete what is done, add new items under the slice they belong to.
4. Commit with IDs in the message.

STATE.md is gitignored. Make sure `.gitignore` contains `STATE.md`.

## Monthly updates (first Monday of each month)
A dedicated session, never mixed with feature work. Branch `chore/updates-YYYY-MM`. Dev box only. Update OS packages and dependencies, run the full tests, check for security advisories, note anything skipped and why, and hand Matt the pull request.

## Do not
- Commit secrets, .env files or database dumps.
- Build outside the current slice. Note what you find in OPEN_ITEMS.md and move on.
- Chase edge cases not in the docs. Note them in OPEN_ITEMS.md too.
