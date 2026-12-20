# TMS frozen state

**Frozen 2026-12-20 by John.** Terminus has adopted Odoo, and TMS development
for Terminus has stopped. The code is kept so it can be resumed later,
possibly repurposed for Texacal. No product or code change was made in the
freeze round; this file is the only addition.

The final state is tagged `terminus-final-2026-12-20`, on the merge commit of
branch `freeze` into `main`.

This file is written for someone opening the repository a year from now with
no memory of it. It records what was true on 2026-12-20. Treat every number
here as a claim to re-check, not a fact (see "Resuming").

---

## 1. What TMS is

TMS is Terminus's internal sales and delivery tracker. It covers the path from
a contact (lead) through Accounts, Opportunities with pricing and approvals,
and Test Beds (trial installations) with their units and costs, to conversion
of a Test Bed into an Opportunity.

**The shape of it:**

- **One generic records engine.** Every business object is a row in
  `records` with a `record_type`, a JSON `payload`, an append-only history in
  `record_revisions`, and an `audit_log`. Stage gates, approval routing and
  conversion criteria are database rows (`stage_definitions`,
  `stage_gate_rules`, `approval_tracks`, `track_approvers` and friends), not
  code.
- **Backend:** Node (Fastify 5) in `src/`, serving a JSON API under `/api` and
  the frontend as static files. Auth is Supabase Auth (Google OAuth); the
  server verifies the JWT locally against the project's JWKS
  (`src/middleware/auth.js`).
- **Database:** Supabase Postgres, with row-level security on every table.
  Several multi-step writes are `security definer` SQL functions called by RPC.
- **Frontend:** a vanilla JS shell (`frontend/app.js`, `frontend/index.html`)
  with most screens now React, built from `frontend-react/` into
  `frontend-react/dist` and loaded by the shell.
- **Pricing:** two engines, the deal-sheet engine and the term pricing
  calculator. The term pricing calculator follows `docs/pricing-spec.md`
  exactly (no floats for money).

**State it was left in.** The last three rounds were all merged and pushed:

| round | what it did | brief |
|---|---|---|
| TIDY_1 | reference view, pricing method switch, country list, term duration | `TIDY_1_NOV_BRIEF.md`, `TIDY_1_CLOSE_OUT.md` |
| STEADY_1 | purged 100,710 probe-residue records, built the purge engine and its retry fix, the door's one writer | `STEADY_1_DEC_BRIEF.md` |
| STEADY_2 | unchecked reads fixed; harness and `test:db` fixtures purge themselves; the harness residue purged by John; migration C applied | `STEADY_2_DEC_BRIEF.md` |

At the freeze, the last full gate (on `main` at `5da07f2`, 2026-12-18) passed
all 43 stages: pure suite 1235/1235, database suite 115/115, React suite
1574/1574. `origin/main` was `cd2f109` before the freeze commit.

TMS was only ever run on one laptop. **It has never been publicly hosted** and
must not be until sign-in is restricted in the application (see `CLAUDE.md`
build discipline 13: an allowlist in `requireAuth`, mirrored in RLS, proven by
test). Render was planned and never set up.

---

## 2. How to run it

**Requirements:** Node `^20.19.0 || >=22.12.0` (both `package.json` files say
so), npm, and a Supabase project (section 4).

```sh
npm ci                                   # server deps; also sets git hooks (prepare)
npm --prefix frontend-react ci           # React deps
cp .env.example .env                     # then fill in the names in section 3
npm run build:react                      # builds frontend-react/dist
npm run dev                              # http://localhost:3000, restarts on change
```

The dev server serves the frontend from disk and the API from the same tree.
If you change `src/`, confirm the server restarted before trusting any probe
(`ps -o pid,ppid,lstart,command`: a child whose parent is the `--watch`
process is watched).

### The gate

`npm run verify` runs the whole merge gate (`scripts/verify-all.mjs`, 43
stages) and writes its full output to `.verify/`. It needs:

1. `.env` filled in (section 3);
2. the dev server running on port 3000;
3. a live `session-ref.json` for the probe account (section 5);
4. a scratch Puppeteer install for the browser stages. Puppeteer is
   deliberately not a dependency of this repository. The recipe
   (`scripts/lib/puppeteer.mjs`):

   ```sh
   npm i puppeteer --prefix ~/.cache/tms-probe
   PUPPETEER_PATH=~/.cache/tms-probe/node_modules/puppeteer npm run verify
   ```

**Never refresh the session by hand right before `npm run verify`.** The gate
extends the session itself, refresh tokens are single use, and doing both
kills the session (`CLAUDE.md` build discipline 16). A gate in which every
HTTP stage fails in about 130 ms is an expired session or a dead network, not
a set of findings.

### What each npm script does

| script | what it does |
|---|---|
| `start` | `node src/server.js`, no `.env` loading, no watch |
| `dev` | the server with `.env` loaded and `--watch` |
| `db:push` | `npx supabase db push`: applies pending migrations to the linked project (read section 4 first) |
| `db:seed` | `scripts/seed.js`: applies every `supabase/seeds/*.sql` in filename order to the linked project |
| `test` | the pure suite (no database, no network). This is what CI runs |
| `test:db` | the database suite, one file at a time, against the real project with the secret key. Its fixtures purge themselves; `zz-harness-run-residue.test.mjs` runs last and proves it |
| `verify` | the full gate, above |
| `state:dump` | regenerates `CURRENT_STATE.md` from the live database and the source |
| `prepare` | sets `core.hooksPath` to `.githooks` (runs on `npm ci`) |
| `build:react` | builds `frontend-react` into `frontend-react/dist` |
| `test:react` | the React suite (vitest) |
| `typecheck:react` | `tsc --noEmit` on `frontend-react` |
| `goldens` | checks the golden deals against `scripts/golden-deals-check` |
| `goldens:compute` | recomputes the golden deal fixtures |

CI (`.github/workflows/`) runs `npm ci`, the pure suite, and the React
typecheck and suite. It never reaches the database.

### Git hooks

- `.githooks/pre-commit` runs the suites the diff can affect. A
  markdown-only diff runs only pure and typecheck (`scripts/pre-commit-suites.mjs`,
  which fails closed). It also refuses a commit touching a file whose edit
  did not land through `scripts/edit.mjs` (the edit journal).
- `.githooks/pre-push` refuses any push made from an agent session. Pushes
  were John's alone (`CLAUDE.md` build discipline 18).

---

## 3. Environment variables and secrets

**Names only.** No value appears anywhere in this repository; `.env` is
gitignored. `scripts/tests/no-secrets.test.mjs` scans the tree for leaked
keys.

### Needed by the app (`.env`)

| name | used in | where it comes from |
|---|---|---|
| `SUPABASE_URL` | `src/supabase.js`, `src/server.js`, `src/middleware/auth.js` | Supabase dashboard, Project Settings, API (the project URL) |
| `SUPABASE_PUBLISHABLE_KEY` | `src/supabase.js`, `src/server.js` (served to the browser by `GET /api/config`) | Supabase dashboard, Project Settings, API keys (publishable key). Safe in a browser; powerless without a user JWT |
| `SUPABASE_SECRET_KEY` | `src/supabase.js` (the admin client) | Supabase dashboard, API keys (secret key). **Bypasses RLS.** Never sent to a browser |
| `SUPABASE_JWKS_URL` | `src/middleware/auth.js` | the project's JWKS endpoint, `<SUPABASE_URL>/auth/v1/.well-known/jwks.json` |
| `PORT` | `src/server.js` | your choice; the gate assumes 3000 |
| `HOST`, `LOG_LEVEL` | `src/server.js` | optional |
| `TMS_DEV_SESSION_DIR` | `src/server.js` | optional; a directory OUTSIDE the repo from which the dev server serves a session file to browser probes |

### Needed by the gate and the scripts

| name | used in | where it comes from |
|---|---|---|
| `PUPPETEER_PATH` | `scripts/verify-all.mjs`, browser probes | the scratch install path, section 2 |
| `TMS_ACCESS_TOKEN`, `TMS_BASE` | `scripts/api-client.mjs` and some probes | optional overrides; normally read from `session-ref.json` and `http://localhost:3000` |
| `SUPABASE_ANON_KEY` | `scripts/refresh-session.js`, `scripts/api-client.mjs` | optional older name; falls back to `SUPABASE_PUBLISHABLE_KEY` |
| `TMS_TEST_PASSWORD` | `scripts/lib/prompt-password.js` | optional; only for a scratch project's throwaway account. Normally the password is typed at a masked prompt |
| `TMS_DB_RUN_START` | `test:db` | set by the npm script itself |
| `PURGE_APPROVED`, `PURGE_CHECK_ONLY`, `PURGE_DATE`, `PURGE_CUTOFF` | `scripts/steady-1/`, `scripts/steady-2/` purge scripts | set by hand, only when John runs a purge |
| `SUPABASE_ACCESS_TOKEN` | the Supabase CLI (`db:push`, `db:seed`) in CI | Supabase account, Access Tokens. Locally, `npx supabase login` instead |

Many probes read their own one-off variables (`C_*`, `AS_*`, `TP_*` and so
on); those are documented at the top of each probe and none is needed to run
the app or the gate.

### Outside the repository entirely

- **Google OAuth client** (Google Cloud Console): client ID and secret pasted
  into Supabase, Authentication, Providers, Google. The consent screen was
  External, status Testing, with two named test users.
- **Supabase Auth URL configuration:** Site URL and redirect URLs
  (`http://localhost:3000`).
- **The Postgres connection string** (Supabase dashboard, Connect), needed
  only for `pg_dump` and the CLI.

---

## 4. The Supabase project

- **Plan: free.** No automatic backups. A full backup was prepared for John
  at the freeze, to `~/terminus-tms-backups/FREEZE-2026-12-20/` (outside the
  repo). Whether it was run is recorded there, not here.
- **Postgres version: 17** (`supabase/.temp/postgres-version` reads
  `17.6.1.155`, the Supabase image version). `pg_dump` and `pg_restore` must
  be version 17 or later.
- **Extensions used by the migrations:** `pg_trgm` (schema `extensions`),
  added by `20261123000001_record_revisions_name_trigram_index.sql`.
- **Migrations:** 141 files in `supabase/migrations`, from
  `20260801000000_initial_schema.sql` to
  `20261215000001_freshness_skips_a_deleted_record.sql`. **The last applied is
  `20261215000001`** (migration C, applied by John on 2026-12-18, ledger row
  confirmed). `supabase/rollbacks/` holds hand-written rollbacks for the later
  migrations.
- **Seeds:** `supabase/seeds/001_smoke_test.sql`,
  `002_lead_opportunity.sql`, `003_test_bed.sql`.
- **Data:** test data only. Live counts by status are in `CURRENT_STATE.md`.

### How migrations were applied

Mostly **by hand in the Supabase SQL Editor**, then the ledger row recorded
as a separate statement:

```sql
insert into supabase_migrations.schema_migrations (version)
values ('<the file's version prefix>')
on conflict (version) do nothing;
```

The SQL Editor does not write the ledger, so applying and recording must both
happen (`CLAUDE.md` Architecture 10). No session ever had direct Postgres
access, so no migration was parse-checked before John applied it.

### Rebuilding a fresh database from `supabase/migrations`

Possible, with three known traps. Rehearse on a throwaway project first.

1. Create a new Supabase project (Postgres 17 or later), link it
   (`npx supabase login`, `npx supabase link --project-ref <ref>`).
2. Apply the migrations in filename order, either with `npm run db:push` or
   file by file in the SQL Editor.
3. **Trap 1: 20 migration files insert their own ledger row.** Under
   `supabase db push` the CLI then inserts the same row without a conflict
   clause and the migration fails with 23505 and rolls back. Found on
   `20260829000007` and `20260908000001`; the census found the insert in every
   file from `20260829000007` to `20260903000002`. Either delete those
   `insert into supabase_migrations...` lines before a CLI rebuild, or apply
   by hand in the SQL Editor (where the insert is harmless).
4. **Trap 2: four migrations name specific auth user ids**, which will not
   exist in a new project: `20260812000003_record_contacts.sql`,
   `20260831000001_transition_requests.sql`,
   `20260831000006_regulatory_or_external_driver.sql` and
   `20261001000001_system_roles.sql` (it seeds the one `admin` and then
   asserts exactly one exists). Create the users first and re-point those
   ids, or edit the files.
5. **Trap 3: the migrations are written to be idempotent but were never
   replayed end to end on an empty project.** A rebuild is untested. Run
   `npm run test:db` and the gate afterwards; that is the only real check.
6. Run `npm run db:seed`, then `npm run state:dump` and compare
   `CURRENT_STATE.md` with the committed copy. The differences should be data
   counts only.

---

## 5. Test accounts and `session-ref.json`

By role only. Their identities live in Supabase Auth, not here.

| role | what it is for |
|---|---|
| John | the business owner and the one `admin` in `system_roles` (term pricing settings, ladders and bands are admin-only) |
| the probe account | the identity the gate and the probes act as. Its session is `session-ref.json`. All harness and `test:db` fixtures are owned by it, and the purge refuses any record it does not own |
| the approver account | a second identity, needed because a requester may not approve their own transition request. Its session is `session-ref-approver.json` |
| the walk identity | a Gmail account on the OAuth test-users list, for two-person browser walks. An open security step in `CURRENT_STATE.md` says to remove it from the test users list when the walk is finished |

**Session files**, all gitignored and never to be committed (each holds an
access token and a refresh token):

- `session-ref.json`, `session-ref-approver.json` at the repo root;
- `frontend/.dev-session.json` (a copy for browser harnesses, deleted after
  use).

**To get a session:** `node --env-file=.env scripts/sign-in.js <email>` asks
for the password at a masked prompt and writes `session-ref.json`.
`node --env-file=.env scripts/refresh-session.js` renews it from its own
refresh token without a password. `scripts/create-test-user.js <email>`
creates an account or resets its password (secret key; masked prompt). After a
year the refresh tokens will certainly have expired, so expect to sign in
again.

---

## 6. The round method, in brief

Work was done in **rounds**, each with a brief committed as the round
branch's first commit (`<NAME>_BRIEF.md` at the repo root, where some 450
markdown files hold the briefs, phase reports and close-outs). A round runs phases in order, stops
after each with real evidence, and waits for sign-off. Rulings given in
conversation are appended verbatim to the brief. A round closes with the
full gate, a `--no-ff` merge into `main`, the gate again on the merged tree,
and a stop for John to push.

**Where the rules live:**

| document | what it holds |
|---|---|
| `CLAUDE.md` | the standing rules, in three numbered sections (build discipline, architecture, verification) with an index by when each applies |
| `DESIGN_PRINCIPLES.md` | why each decision was taken and what it superseded |
| `PROTOTYPE_SPECIFICATION.md` | what the original prototype does, cited by line |
| `OPPORTUNITY_DESIGN.md` | what Opportunities were meant to become |
| `INTERACTION_STANDARDS.md` | what correct interaction behaviour means |
| `CURRENT_STATE.md` | generated by `scripts/state-dump.mjs`: what is configured right now |
| `docs/pricing-spec.md` | the term pricing specification (v1.2) |
| `docs/PROBES.md` | the probe register |
| `MERGE_GATE.md` | the history of the gate's design |
| `.claude/skills/tms-round-method/` | the session mechanics for running a round |

The method's core habits, in one line each: confirmed is not verified;
verify the claim, not a proxy for it; prove every detector can fail before
trusting it; capture output to a file before searching it; soft delete test
fixtures and never delete a `reference_number_counters` row; never push from
an agent session.

---

## 7. The parked queue

From `STEADY_2_DEC_BRIEF.md`, verbatim:

1. The 18 combined `error || !row` checks.
2. GET /leads's fixed read, unexercised live (0 leads).
3. The audit-row RPC: each audit write in the same transaction as its main write.
4. e2, re-queued (difference measured at 0.23 ms).
5. The cold GET /api/contacts second (the DB query itself is under 2 ms).
6. The HTTP gate stages do not self-purge (868 records since 2026-12-13).
7. Next Stage's two coordinated writers.
8. `records_variant_idx` and `records_industry_id_idx`, unused.
9. The prototype's term-quote-tab artboards 4 and 6 carry 3,978,240; the correct figure is 4,026,624.00.

Older open items and design questions are recorded in `DESIGN_PRINCIPLES.md`
and in the open steps at the top of `CURRENT_STATE.md`.

---

## 8. Resuming

The first five things to check before any new work:

1. **The Supabase project still exists.** Free projects are paused after
   inactivity and can be deleted after a long pause. Open the dashboard; if
   it is paused, restore it; if it is gone, rebuild from
   `supabase/migrations` (section 4) and restore data from the freeze backup
   in `~/terminus-tms-backups/FREEZE-2026-12-20/`.
2. **The tree matches the tag.** `git fetch --tags`, then
   `git rev-parse terminus-final-2026-12-20^{commit}` against `main` and
   `origin/main`. Anything on `main` after the tag was done after the freeze.
3. **The toolchain still installs.** Node within `^20.19.0 || >=22.12.0`,
   `npm ci` and `npm --prefix frontend-react ci` clean, then `npm test` (pure
   suite) green. A year of dependency drift is likely; fix that first, on its
   own branch.
4. **Credentials are live.** The keys in `.env` still work (keys can be
   rotated or revoked), the Google OAuth client still exists, and a fresh
   `scripts/sign-in.js` produces a `session-ref.json` for the probe account.
5. **The whole gate is green before changing anything.** Start the dev
   server, then run `npm run verify` with the Puppeteer recipe, and
   regenerate `CURRENT_STATE.md` (`npm run state:dump`) and diff it against
   the committed copy. A red gate or an unexplained diff is the first
   finding, not a nuisance to clear.

If TMS is being repurposed (for example for Texacal), read
`DESIGN_PRINCIPLES.md` and `CLAUDE.md` before the code: most of what the code
does is explained there, not in it. Also, Terminus-specific configuration
(stages, gate rules, approval tracks, the reference-code scheme, the price
catalogue) lives in migrations and seeds, not in code.

---

## 9. Portability notes

Every Supabase-specific dependency, so a move to another backend can be
scoped. Paths are as of the freeze.

### `@supabase/supabase-js` (the client library)

- **Server:** `src/supabase.js` builds both clients: a user-scoped client per
  request (the user's JWT, so RLS applies) and `supabaseAdmin` with the
  secret key. Every route in `src/routes/` and most of `src/lib/` query
  through these, using the PostgREST query builder
  (`.from().select().eq()...`).
- **Browser:** `frontend/index.html` loads supabase-js v2 from a CDN
  (jsdelivr) for sign-in; `frontend/app.js` reads the URL and publishable key
  from `GET /api/config`.
- **Scripts:** 18 files in `scripts/` import it directly, including
  `scripts/fixtures.mjs`, `scripts/verify-harness.mjs`,
  `scripts/sign-in.js`, `scripts/refresh-session.js`,
  `scripts/create-test-user.js`, the purge engine in `scripts/steady-1/` and
  `scripts/steady-2/`, and `scripts/term-pricing/`.

### PostgREST

All data access goes through PostgREST, never a direct Postgres connection.
That shapes the code in ways a move would have to replace:

- the query builder syntax everywhere above;
- **RPC calls to SQL functions**, the multi-step writes:
  `append_record_revision` (`src/lib/record-revision.js`),
  `issue_reference_number` (`src/lib/reference-number.js`),
  `insert_deal_sheet_version` (`src/routes/deal-sheet-versions.js`),
  `raise_transition_request` and `decide_transition_request`
  (`src/routes/transition-requests.js`), `convert_test_bed` and
  `create_test_bed_from_contact` (`src/routes/test-beds.js`),
  `create_opportunity_from_contact` and `qualify_contact`
  (`src/routes/contacts.js`);
- the 1,000-row page cap: every whole-table read must page (`pagedSelect`
  in `scripts/fixtures.mjs`; ranged reads in `src/`), guarded by
  `scripts/tests/no-unbounded-select.test.mjs`;
- PostgREST error codes (`PGRST...`) and the clock-skew retry in
  `scripts/api-client.mjs`.

### `auth.uid()` in RLS and in SQL functions

- 33 migration files use `auth.uid()`: every RLS policy (reads are
  team-wide, `auth.uid() is not null`; writes are owner-only) and every
  `security definer` function that derives identity for itself (20 files
  declare `security definer`).
- 34 files reference the `auth` or `supabase_migrations` schemas (for example
  `owner_id` foreign keys to `auth.users`).
- Any other backend needs an equivalent of "the current user's id inside
  SQL", or the authorisation moves into the application.

### Supabase Auth

- Google OAuth through Supabase Auth; the browser signs in with supabase-js.
- `src/middleware/auth.js` verifies the JWT with `jose` against
  `SUPABASE_JWKS_URL` and the issuer `<SUPABASE_URL>/auth/v1`, and checks
  nothing else (no allowlist yet).
- `scripts/sign-in.js`, `scripts/refresh-session.js` and
  `scripts/create-test-user.js` use the Auth API and the admin API.

### The service key

- `SUPABASE_SECRET_KEY` builds `supabaseAdmin` in `src/supabase.js`, which
  bypasses RLS. Its uses are logged at the top of that file. In application
  code it is used in `src/lib/system-defaults.js` and
  `src/routes/deal-sheet-versions.js`.
- The database suite, the harness and the purge scripts use it throughout
  `scripts/`.

### The SQL Editor workflow

- Migrations were applied by hand in the dashboard's SQL Editor, with the
  ledger row recorded separately (section 4). Diagnostic and verification
  SQL was also run there by John and pasted back.
- `npm run db:push` and `npm run db:seed` use the Supabase CLI and a linked
  project (`supabase/.temp/`, gitignored).

### `pg_trgm`

- `20261123000001_record_revisions_name_trigram_index.sql` creates
  `pg_trgm` in schema `extensions` and a trigram index on record names;
  `20261124000001` tunes it. Plain Postgres has `pg_trgm`; the `extensions`
  schema is a Supabase convention.

### Other Supabase conventions

- the `extensions` schema;
- `supabase_migrations.schema_migrations` as the ledger;
- `supabase/.temp/` (gitignored) and the CLI's link to the project;
- the publishable/secret key pair (older projects call them anon and
  service_role keys; the scripts accept `SUPABASE_ANON_KEY` as a fallback).
