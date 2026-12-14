# STEADY_1 brief (drafted 2026-11-30)

Two items, carried first and second from the TIDY_1 queue (TIDY_1_NOV_BRIEF.md, "Pushed (John, 2026-11-30)"). Nothing else enters this round. A new finding is fixed now only if this round caused it or it puts data at risk; everything else goes to the queue with its evidence.

Base: origin/main at 443c3d6. Branch: steady-1.

## The method, unchanged

1. This brief is the round's first commit.
2. Phase 0 is read-only, then STOP with a report. Rulings come back and are appended verbatim through scripts/edit.mjs.
3. Spec first. Tests fail first, in their own commit. Every calibration injection must FIRE, on a temp or source copy, restored byte-identical.
4. Probes start from the click. Overlap sweep 1240..1920 step 40 where layout is touched (none is expected).
5. Full gate (41 stages, PUPPETEER_PATH recipe). merge --no-ff, merged gate, git ls-remote origin, close-out ending "ready for John's push", STOP.
6. No git push, ever. No layout change without an approved mockup in prototypes/. No migration is applied by this session: John applies them in the SQL Editor after his advisor reviews them. No writes to live settings. Reports carry no record ids.

## Item 1: the teardown-scoping statement timeout

### What we know

- `scripts/tests/teardown-scoping.test.mjs`, the test "tearDown reaches a record beyond row 1,000 of its own tag population".
- It fails in its headroom probe (`minOf`, line 383) with "canceling statement due to statement timeout". The ceiling is the 8s statement timeout on authenticator and authenticated.
- Readings of the whole test: passed 17,927ms and 19,894ms; failed 22,983ms and, earlier, 24,835ms (that one in a commit hook).
- The test and scripts/fixtures.mjs did not change in TIDY_1. The F5 work (trigram index on record_revisions (payload->>'name') with fastupdate off; tag filters through like via tagOr) is already in place.
- Probe residue grows fast: 1,288 records were created on one day of TIDY_1, all soft deleted. The residue script's own count is capped at 1,000 rows, so the long-run total is not known.

### The leading hypothesis, to test, not assume

The statement slows as soft-deleted probe residue accumulates, because it scans rows that no live query needs. If true, the test gets slower every round until it fails on every run.

### Phase 0 for item 1 (read-only)

1. Name the exact statement(s) the headroom probe sends, as SQL, with the values it binds (tags redacted to their shape).
2. Write, for John to run in the SQL Editor, one read-only script that returns:
   - EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) of that statement, run as the authenticated role the test uses (set local role inside begin...rollback);
   - row counts of records and record_revisions: total, live, soft deleted, and soft deleted carrying a probe tag;
   - the table and index sizes involved (pg_relation_size / pg_indexes_size);
   - n_live_tup, n_dead_tup, last_autovacuum, last_autoanalyze from pg_stat_user_tables for those tables.
3. Measure the test's duration 5 times on main as it stands, with the statement's own time from the probe where the client can see it.
4. From what the plan shows, set out the options with their trade-offs. At least these:
   - a. rewrite the probe's statement (if the plan shows the query, not the data, is the problem);
   - b. an index, possibly partial on live or on tagged rows (a migration);
   - c. a purge of probe residue: hard delete of soft-deleted records that carry a probe tag, older than an age to be ruled (a migration or a script; data deletion needs John's ruling);
   - d. anything the plan shows that these miss.
   Raising the statement timeout is NOT an option for this round. That setting stays.
5. STOP and report. No fix starts before rulings.

## Item 2: the pricing switch disabled outside React

### What we know

- At K10's start, in about 1 to 2 of 20 runs, the Custom pricing button stays disabled for about 10s with nothing in flight, on a record that is not won.
- The corrected read (`.verify/tidy-1/close3/k10-cause-read.diff`, not committed) showed, in the one occurrence: DOM disabled true, React's disabled prop false, and pricing.disabled, busy and !canEdit all false. React rendered it enabled; something outside React wrote `disabled`.
- Likely writer, inferred and not measured: the Opportunity view's door sweep in frontend/app.js (about line 2303). It sets `disabled = true` over every button in the view only when canEditFields() answers false, and toggles `is-inert-action` both ways. A pass with a transient "not mine" during a load, then a pass with "mine", would leave exactly this.
- The sweep predates TIDY_1; the switch is TIDY_1's. Two writers of one control (Verification 20).

### Phase 0 for item 2 (read-only)

1. Commit the corrected read from k10-cause-read.diff as its own commit, red-first rules not applying (it is instrumentation, not a fix). Say so in the report.
2. Prove the writer: a MutationObserver on the switch buttons' `disabled` attribute that records, for every change, the new value, the time from navigation, and a stack (new Error().stack taken inside a wrapped setter or the sweep's own call site). Run K10's start until 3 occurrences are caught or 60 runs pass; report both counts.
3. List every control in the Opportunity view that React renders AND the sweep touches. That is the full size of the two-writers problem, not just this button.
4. Set out the options with trade-offs. At least these:
   - a. the sweep skips React-owned controls (one writer each), with React reading canEditFields() itself;
   - b. the sweep writes `disabled` both ways, as it already does the class;
   - c. the sweep runs only once the load settles.
   State which one leaves exactly one writer per control.
5. STOP and report.

## Phase 0 report shape

"Not done, first", then item 1, then item 2, then the exact SQL for John in its own block, then the options for each item with a recommendation. No fixes in Phase 0.

## Rulings

### Item 2 rulings of 2026-11-30, appended verbatim 2026-12-10 (John)

They were missing from this brief when the 2026-12-10 rulings cited them: written 2026-11-30 and never delivered. Asked for and supplied 2026-12-10.

STEADY_1 item 2 rulings (written 2026-11-30, pasted 2026-12-10; they were never delivered at the time). Append verbatim to the brief through scripts/edit.mjs.

ITEM 2: a scoped option (a). The rule: one writer per control, the one that already owns it.
1. The 10 controls where React and the sweep both write disabled (incl. pm-term_quote, pm-commercials, kc-add-contact): React owns the door. Mark each React-owned control with a data attribute (one name, e.g. data-react-door) and make the sweep skip anything carrying it. React applies window.canEditFields() itself, the same function the sweep calls (Verification 43), combined with its existing disabled terms.
2. The 11 action buttons only the sweep writes, one way (reference 2, commercial 9): the sweep writes disabled both ways, as it does the class.
3. The 122 fields the sweep writes both ways: unchanged.

Tests, failing first in their own commit:
- Forced reproduction per control in groups 1 and 2: drive applyReadOnlyControls(view, true) then (view, false) on an owned record and assert every control ends in the state its single writer renders. Today it must FAIL on pm-commercials (by the calibration that fired 60 of 60) and on at least one group 2 action.
- A census test: on the Opportunity view, no control is written by both React and the sweep. Calibrate it: remove the marker from one React-owned control and show it FIRES.
- K10 as it stands stays green.

Keep the capture copy in the scratchpad, uncommitted.

Stop after item 2's tests and fix are in and green on the branch, and report together with item 3 and the purge design, as the 2026-12-10 block says.

Do not run git push. Pushes are John's alone.

### Rulings of 2026-12-10, appended verbatim (John)

STEADY_1: item 1 results from John's SQL, and rulings (2026-12-10). Item 2 rulings of 2026-11-30 stand.

RESULTS (John ran blocks 0, 2, 3, 4, 4b, 5, 6, 7; block 1 dropped):
- Compute: Supabase NANO (up to 0.5 GB, shared compute). Block 0: authenticator statement_timeout 8s, lock_timeout 8s; service_role has none of its own.
- Block 3 vs 4: identical trigram plan, identical 1,170 buffers all shared hit, 1,125ms vs 180ms minutes apart.
- Block 6 (forced generic plan): still the trigram bitmap plan, 742ms. The plan-flip hypothesis is REFUTED. Options (a) and (d1) are withdrawn.
- Block 4b (as authenticated): Seq Scan of all 181,598 rows, 7,032ms, the RLS sub check in the per-row filter, trigram index not used.
- Block 5 (pg_stat_statements): every shape on record_revisions payload->>name has mean 100-540ms and max 7.4-8.0s. ilike shapes dominate (34,541 / 23,500 / 10,759 calls). The 3-ilike shape averages ~57,800 shared blocks per call against a ~9,800-page heap.
- Correction to Phase 0: package.json's test:db runs with --test-concurrency=1. Establish what actually runs alongside the database stage during the gate, from verify-all.mjs, not from memory.

1. ITEM 1 diagnosis is closed as: a tail from shared Nano compute, made worse by work volume. No fix to the probe's statement. The headroom guard stays as it is (no discarding of timed-out samples, no timeout change).

2. ITEM 3 (NEW, John approved): signed-in reads of record_revisions do a full scan under RLS. Phase 0, read-only, then STOP:
   a. Every RLS policy on records and record_revisions (and any table queried by payload->>name): its exact text, and whether auth.uid() / current_setting appears inline (evaluated per row) or wrapped as (select auth.uid()) (evaluated once).
   b. Every caller in src/, frontend/ and frontend-react/ that filters record_revisions or records by payload->>name, with file:line, operator (like or ilike), pattern shape (prefix or contains), and the role it runs as.
   c. Map block 5's shapes to their callers: which code sends the 3-ilike, 2-ilike, 1-ilike, 8+-term and payload-returning shapes, and as which role. Explain the ~57,800 blocks per call.
   d. Confirm or correct the reason the trigram index is not used under RLS (leakproof operators, or something else), with a citation to the Postgres docs, not memory.
   e. Options with trade-offs, including wrapping the uid check as (select auth.uid()), and a recommendation. Any policy change is a migration John's advisor reviews before John applies it.

3. PURGE DESIGN (John approved design only; NO deletion): a read-only enumeration of soft-deleted records owned by the probe account(s): counts by record_type and by age, their revisions, and every row that references them with ON DELETE RESTRICT (approvals, audit_log, transition_requests, counters). State what must be kept (Verification 11: counters are never deleted) and propose the purge as a reviewed script or migration, with its own dry run. Also propose how browser probes hard-purge their own rows at the end, as the test:db suites already do (D1), so residue stops growing. STOP before anything deletes.

4. Queue: records_variant_idx (0 scans) and records_industry_id_idx (5 scans) look unused; review later.

Item 2 continues as ruled. Report items 2 and 3 and the purge design together, then STOP.

Do not run git push. Pushes are John's alone.

## Queue (carried out of STEADY_1, with the ruling that put each here)

- records_variant_idx (0 scans) and records_industry_id_idx (5 scans) look unused; review later. (2026-12-10 block, 4.)
- Next Stage keeps two coordinated writers (refreshOppNextStageButton and the sweep via data-door-disabled); fold the door into the refresh in a later round. (2026-12-10 report rulings, item 2.)
- Any signed-in name search on records/record_revisions meets a full scan under RLS (non-leakproof LIKE, docs 39.5). (2026-12-10 report rulings, item 3.)
- GET /api/contacts, /api/accounts and /api/opportunities read the revisions with `const { data: revs } = await db...` and never check the error (Verification 8): a failed read lists records with empty payloads instead of failing. Found reading the routes for item 3, 2026-12-10; not fixed (rule 10). **FIRST for the next round** (contacts.js:124, accounts.js:117, opportunities.js:43). (2026-12-11 rulings, 2.)
- e2 (wrapping the policies' uid check as `(select auth.uid())`) is decided next round on a cold GET /api/contacts measured after the purge (5 runs, server-side timing). (2026-12-11 rulings, 2.)
- 5,130 harness-minted record types: identify what defines them (stage definitions or other tables) and whether they outlive the purge. (2026-12-11 rulings, 3.)
- Migration C: `touch_record_freshness` skips a record that no longer exists (for example `insert ... select v_record_id, now() where exists (select 1 from records where id = v_record_id)`), so a hard delete of a record with a `document_details` row cannot fail on `record_freshness_record_id_fkey`. **Its behaviour inside a cascade (that the parent row is invisible to the child's AFTER DELETE trigger) is a reading of Postgres, not measured.** Found by the real purge's exit 1, 2026-12-11; the purge and purgeRun delete `document_details` explicitly instead. (2026-12-11 exit 1 rulings, 3.)
- teardown-scoping's "paging helper returns a whole supra-cap table" test rested on litter: the purge's phase 1 left `transition_requests` at 286 rows and the test went red. Re-pointed to `audit_log` (15,521 rows) on 2026-12-11 as a documented position, so the fix A commit could pass its hook. `audit_log` can also be purged down, so queue: the test builds its own supra-cap population (Verification 9, the litter clause). (Found committing fix A, 2026-12-11.)

### Rulings of 2026-12-10 on the item 2 / item 3 / purge report, appended verbatim (John)

STEADY_1: rulings on the item 2 / item 3 / purge report (2026-12-10). Append verbatim through scripts/edit.mjs and report the commit hash at the top of your next report.

ITEM 2: departures 1 to 4 ACCEPTED. Departure 5 (marked controls lose is-inert-action on an unowned record) is a visual change: the screen must look exactly as before. React applies is-inert-action to each data-react-door control whenever its door is closed. Prove it with before-and-after screenshots of an unowned Opportunity at 1240 (Reference and Commercials tabs), compared visually, plus a D-check that the class is present when the door is closed. Queue: Next Stage keeps two coordinated writers (refreshOppNextStageButton and the sweep via data-door-disabled); fold the door into the refresh in a later round.

ITEM 3: option e1. Record that no signed-in caller filters by payload->>name, and queue: "any signed-in name search on records/record_revisions meets a full scan under RLS (non-leakproof LIKE, docs 39.5)". Then answer from the code, read only: which role do GET /api/contacts, /api/accounts and the Opportunity list read as (service key or the user's JWT)? If any reads as the user, report it. That decides whether e2 (select auth.uid() wrapping) comes next.

SQL: John's advisor reviews i3-for-john.sql before John runs anything. John will run B, C, E and G only. A waits for e2; D and F are dropped.

PURGE (John's rulings):
- Probe accounts: +test and +test2. The six other-domain accounts and the staff account with no +tag are out of scope.
- Age: soft deleted more than 7 days ago (deleted_at < now() - interval '7 days').
- audit_log rows of in-scope records are purged with them.
- Live records are never touched. reference_number_counters is never touched. The keep set (records that live or other-owner records point at, everything under them, and the 2,467 contact links) is excluded.
Write the DRY RUN only: the chunked script as designed, with no PURGE_APPROVED path wired to delete yet. Its output is per-table would-delete counts, the keep-set counts, and a STOP on any row outside the enumerated set. Run it and report. Nothing deletes until John approves the real run separately, after his advisor reviews the dry run.

BROWSER PROBE SELF-PURGE: APPROVED as designed (purgeRun moves to scripts/fixtures.mjs, children in the purge order, scoped to the run's own tags AND the probe owner, STOP on a stranger). Red first: a browser probe that leaves residue today, shown leaving none after.

PROCESS (new standing rule): every rulings paste is appended verbatim, and the next report names that commit at the top. A rulings block that is referenced but not in the brief is reported as the first line of the report.

Then the round close as the brief sets it, once the purge dry run is reported and John has ruled on it.

Do not run git push. Pushes are John's alone.

### Rulings of 2026-12-11 on the departure 5 / dry run / self-purge report, appended verbatim (John)

STEADY_1: rulings on the departure 5 / dry run / self-purge report (2026-12-11). Append verbatim and report the commit at the top of the next report. If the 2026-12-10 "FREE plan, NO backups" addition is not yet in the brief, append it now too (text below).

JOHN'S SQL RESULTS (2026-12-10), for the record:
- B: pg_stat_statements reset 2026-08-01, dealloc 0.
- C2: service_role 101,399 calls / 109 shapes; postgres 20 / 14; authenticated 1 call = John's own block 4b EXPLAIN. No signed-in app caller. Item 3 e1 stands. (Block C's filter missed the $1-keyed shapes; fix it in the file for the record.)
- E: the live foreign keys MATCH the dry run's child list and order, including converted_from_test_bed_id ON DELETE SET NULL (seeded in the keep set, accepted) and the NOT VALID audit_log and revision_exists keys.
- G0 = 2; G (both accounts, any age): account_id 2,375/90 keep, installer 8/4, parent_account 13/0, parent_record 24,888/14.

RULINGS:
1. Departure 5: ACCEPTED, including no class on the contact picker.
2. Item 3: purge first, then measure a cold GET /api/contacts (5 runs, server-side timing) after the purge. e2 is decided next round on that number. Queue, FIRST for the next round: the unchecked revisions reads in contacts.js:124, accounts.js:117, opportunities.js:43 (Verification 8).
3. Queue: 5,130 harness-minted record types; identify what defines them (stage definitions or other tables) and whether they outlive the purge.
4. The other 9 browser probes: switch to { purge: true } NOW, one run each, reported per probe. A probe whose purge STOPs by design keeps its old teardown and is queued with the stop's reason; do not weaken the stops.
5. The real purge: WRITE the real-run script now as a separate commit. Requirements:
   - every row is written to a local export (JSON lines, per table, per chunk) under ~/terminus-tms-backups/<date>/purge/ BEFORE its chunk deletes; the export path is outside the repo;
   - every chunk re-derives its set with both filters and STOPS on any difference from the dry run's enumeration;
   - it runs only with PURGE_APPROVED=1 and refuses to start unless a backup marker file John creates exists in ~/terminus-tms-backups/<date>/ (name it in the report);
   - the census re-run afterwards must show zero in-scope rows remaining and the keep set unchanged.
   Then re-run the dry run, and report: the real script's diff, the fresh dry-run counts, and the exact backup commands for John (checked against `npx supabase db dump --help`; schema and data to separate files; connection string never written anywhere in the repo or a report; a check that the files are non-empty and contain records and record_revisions). STOP there. Do not run the real purge.
6. After the real purge (later, on John's approval): John runs `analyze public.records, public.record_revisions, public.audit_log;` in the SQL Editor. Then the full gate, merge --no-ff, merged gate, ls-remote, close-out ending "ready for John's push", STOP.

BACKUP ADDITION (append if not already present): John's Supabase project is on the FREE plan with NO backups. Standing rule: before the real purge and before every migration John applies, John takes a full logical backup to his Mac mini, outside the repo, using commands Claude Code prepares and does not run.

Do not run git push. Pushes are John's alone.

### Ruling of 2026-12-11 superseding the backup parts above, appended verbatim (John)

STEADY_1: John's ruling (2026-12-11), SUPERSEDES ruling 3 of the earlier paste and the backup parts of both. Append verbatim and report the commit.

1. NO BACKUP. John's data is test data or quick to re-enter. The standing "backup before every migration" rule in CLAUDE.md becomes: a backup is at John's discretion. Update rule 14 to say so. Do not prepare backup commands.
2. DROPPED: the resume mode, the extra approval/request/version fixture, the timing measurement and the account_id index. The database's foreign keys enforce the order; a stop leaves test data part-cleaned, which is harmless.
3. AFTER A STOP: John deletes PURGE_IN_FLIGHT by hand, re-runs the dry run (fresh manifest), and runs the real purge again. Make sure a fresh dry run supersedes a stopped run's manifest, and document this in three lines in docs/PROBES.md.
4. The marker BACKUP_TAKEN_AND_CHECKED stays as John's deliberate sign-off that he means to purge; he creates it by hand. Rename it in the report if a clearer name fits (e.g. PURGE_SIGNED_OFF), with the script and test updated to match.
5. JOHN RUNS THE REAL PURGE himself. You verify afterwards (census, keep set unchanged) and report.

Now: run a fresh dry run, then report its counts and the exact commands John runs, in order (create the sign-off marker, run the purge, and the analyze line for the SQL Editor). STOP. Nothing deletes.

Do not run git push. Pushes are John's alone.

### Rulings of 2026-12-11 on the purge exit 1 report, appended verbatim (John)

STEADY_1: rulings on the purge exit 1 report (2026-12-11). Append verbatim and report the commit at the top of the next report.

1. FIX A APPROVED: in phase 2, delete document_details explicitly, after the export and the both-filters check, before the records delete, with its count checked against the manifest. Red first: add a document (with document_details) to the engine probe's fixture; with the explicit delete removed under calibration the probe must fail with the 409 on record_freshness_record_id_fkey; restored, it passes. Restore byte-identical.
2. SAME FIX IN purgeRun (scripts/fixtures.mjs): it is this round's code and relies on the same cascade. Delete document_details explicitly before records there too. Red first: a purgeRun fixture with a document fails with the 409 without the fix, passes with it.
3. QUEUE migration C (the freshness trigger skips a record that no longer exists), for a later round, with your note that its behaviour inside a cascade is a reading of Postgres, not measured.
4. THE RESTART: once 1 and 2 are committed and green, run a fresh dry run PINNED to PURGE_CUTOFF=2026-12-04T08:51:21.876Z. It must match the census exactly: records 100,085; every phase-1 child table 0; record_freshness 100,085, opportunity_details 12,991, document_details 10; keep 2,714. STOP on any difference.
5. Report: the fix commits, the red/green evidence, the pinned dry-run counts, and the exact commands John runs next, in order (delete PURGE_IN_FLIGHT, make sure PURGE_SIGNED_OFF is in the folder for the date he runs, the purge command, the analyze line). STOP. Nothing deletes from this session.

Do not run git push. Pushes are John's alone.

### Rulings of 2026-12-12 on the second real run's exit 1 (fetch failed), appended verbatim (John)

STEADY_1: the second real purge ended exit 1 overnight (2026-12-11/12). Error: "track_approvers after: status 0 TypeError: fetch failed" at count() purge-lib.mjs:53 via purgeFromManifest purge-lib.mjs:342. A network failure on a read, not a database refusal. Log: ~/terminus-tms-backups/2026-12-11/purge/real-run-2.log. PURGE_IN_FLIGHT is in place. Nothing deletes from this session.

1. PROGRESS (read only): from the log and a census against the manifest, how many record chunks completed, which chunk it failed on, whether that chunk's delete went through before the failed count, and whether any chunk is partly deleted. Did fix A hold past record chunk 26 (documents deleted cleanly)? Report the elapsed time and the rate in records per minute, and estimate the time for what is left.
2. FIX (this round's code, so fix now): bounded retry with backoff on transport failures (status 0, fetch failed, ECONNRESET, timeouts at the network layer) for every READ the engine makes, e.g. 5 attempts over about 2 minutes, logging each retry. For DELETES by id: retry only if a re-read proves the chunk's rows are still present; if they are already gone, treat it as done and verify the cascades. Never retry on a database refusal (4xx with a Postgres error). Red first: an injected fetch failure on a count stops the run today; with the fix it retries and completes. Calibrate that a 409 is still NOT retried. Also add a timestamp to every progress line.
3. RESTART: once the fix is green, run a fresh dry run pinned to PURGE_CUTOFF=2026-12-04T08:51:21.876Z with PURGE_DATE=2026-12-11, so it lands in the same folder. Its counts must equal the census of what is left, with keep 2,714. STOP on any difference.
4. Report the progress, the fix evidence, the new dry-run counts, and the exact commands John runs next (remove PURGE_IN_FLIGHT, check PURGE_SIGNED_OFF in the 2026-12-11 folder, the purge command with PURGE_DATE=2026-12-11 and caffeinate -i, the analyze line). STOP.

Do not run git push. Pushes are John's alone.

### Rulings of 2026-12-13 on the third real run and the round close, appended verbatim (John)

STEADY_1: John ran the third real purge (real-run-3.log, PURGE_DATE=2026-12-11, NordVPN off). Exit code: <fill in>. He ran analyze on records, record_revisions and audit_log.

Rulings on the 2026-12-12 report: the fetch-scan exemption for probe-purge-engine.mjs is ACCEPTED; retrying status 0 only (not gateway 5xx) is ACCEPTED.

For the record, if not already appended: CONFIRMED cause of run 2's failure. macOS log at 00:29:23 shows com.nordvpn.NordVPN.Tunnel exited and restarted, the same minute real-run-2.log stopped. John runs long jobs with NordVPN off. The retry fix stays.

Now:
1. Verify independently: a dry run pinned to PURGE_CUTOFF=2026-12-04T08:51:21.876Z with DRY_MANIFEST=0 must find 0 to delete and the same 2,714 kept, id for id. Read the census line in real-run-3.log. Report row counts of records, record_revisions and audit_log after the purge, the run's time, and any RETRY lines.
2. Measure cold GET /api/contacts, 5 runs, server-side timing; compare with 4.7s on 2026-12-10.
3. Then the round close as the brief sets it: full gate, merge --no-ff, merged gate, git ls-remote origin, close-out ending "ready for John's push", STOP.

Do not run git push. Pushes are John's alone.

### The push, and the next round's queue, 2026-12-14, appended verbatim (John)

STEADY_1: PUSHED by John, 2026-12-14. origin/main = 142da463539a64fbb68d399dc39d2e446fd3ef22 (443c3d6..142da46, fast-forward).

1. git fetch origin; confirm local main and origin/main both read 142da46 and that only the two untracked export files show in git status. Stay on main.
2. Record the push in STEADY_1_DEC_BRIEF.md through scripts/edit.mjs, with the next round's queue in this order:
   1. unchecked revisions reads in contacts.js:124, accounts.js:117, opportunities.js:43 (Verification 8)
   2. the 5,130 harness-minted record types
   3. migration C (freshness trigger skips a deleted record)
   4. e2 (select auth.uid() wrap), low priority: cold contacts is ~1.2s at 40,609 records (the 4.7s baseline was John's dev-server log on 2026-12-10, first GET /api/contacts after a restart, 4,722ms)
   5. a test that builds its own supra-cap population
   Carried: Next Stage's two coordinated writers, records_variant_idx and records_industry_id_idx unused, retire the B detector, prototype term-quote-tab artboards 4 and 6 carry 3,978,240 (correct 4,026,624.00).
3. Commit that docs change only. Report the hash and STOP. Do not push.

Do not run git push. Pushes are John's alone.

### STEADY_1 closed: pushed 2026-12-14

- origin/main is 142da463539a64fbb68d399dc39d2e446fd3ef22, pushed by John (443c3d6..142da46, fast-forward). Confirmed after git fetch origin on 2026-12-14: local main and origin/main both read 142da46, and git status shows only the two untracked export files.
- The 4.7s contacts baseline is now sourced: John's dev-server log on 2026-12-10, the first GET /api/contacts after a restart, 4,722ms. That is the same shape as this round's measurement (the first request a fresh server handles), so the comparison with the 1.22s median is like for like on the process. Whether the database cache was cold on 2026-12-10 is not recorded.

**The next round's queue, in John's order:**

1. The unchecked revisions reads in contacts.js:124, accounts.js:117 and opportunities.js:43 (Verification 8).
2. The 5,130 harness-minted record types.
3. Migration C: the freshness trigger skips a record that no longer exists.
4. e2, the `(select auth.uid())` policy wrap. Low priority: cold contacts is about 1.2s at 40,609 records.
5. A test that builds its own supra-cap population.

**Carried:**

- Next Stage's two coordinated writers.
- records_variant_idx and records_industry_id_idx are unused.
- Retire the B detector.
- Prototype term-quote-tab artboards 4 and 6 carry 3,978,240; the correct figure is 4,026,624.00.
