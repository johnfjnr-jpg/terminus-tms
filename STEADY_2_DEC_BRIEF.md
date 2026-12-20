# STEADY_2 brief (drafted 2026-12-14)

The queue STEADY_1 left, in John's order (STEADY_1_DEC_BRIEF.md, "Pushed (John, 2026-12-14)"), plus one carried item that is now due. After this round, the next round returns to product features.

Base: origin/main at 2a9ef37. Branch: steady-2.

## The method, unchanged, with STEADY_1's standing rules

1. This brief is the round's first commit.
2. Phase 0 is read-only, then STOP with a report. Rulings come back and are appended verbatim through scripts/edit.mjs; the next report names that commit at the top. A rulings block that is referenced but not in the brief is the report's first line.
3. Spec first. Tests fail first, in their own commit. Every calibration injection must FIRE, restored byte-identical.
4. Probes start from the click. No layout change without an approved mockup in prototypes/.
5. Full gate (43 stages, PUPPETEER_PATH recipe). merge --no-ff, merged gate, git ls-remote origin, close-out ending "ready for John's push", STOP.
6. No git push, ever. No migration is applied by this session: John applies it in the SQL Editor after his advisor reviews it, with a begin...rollback rehearsal first. A backup before a migration is at John's discretion. No writes to live settings. Reports carry no record ids.
7. Scope: a new finding is fixed now only if this round caused it or it puts data at risk. Everything else goes to the queue with its evidence.
8. Long jobs run with NordVPN off. Probes self-purge (tearDown with { purge: true }).

## Item 1: unchecked reads (the only user-visible item)

What we know: GET /api/contacts (contacts.js:124), /api/accounts (accounts.js:117) and /api/opportunities (opportunities.js:43) read revisions with `const { data: revs } = await db...` and never check the error. A failed read lists records with empty details instead of failing (Verification 8).

Phase 0:
1. A census of EVERY read in src/ that destructures `data` from a supabase call without checking `error`, with file:line, route, and what a failure would show the user. Not just the three.
2. For each, the right behaviour on failure (fail the request with a 5xx and a plain message, or a stated alternative with its reason).
3. A guard that keeps it fixed: a source scan (pure suite) that fails on an unchecked destructure, calibrated.
STOP.

## Item 2: the 5,130 harness-minted record types

What we know: the STEADY_1 dry run found 42,046 records spread over 5,130 synthetic record types the verify harness minted. The records are purged; what defines the types may remain.

Phase 0:
1. Where a record type is defined (tables, rows, counts), and how many definitions have no live or soft-deleted records left.
2. Which code mints them, and whether it still does.
3. A proposed cleanup as a dry run (same pattern as the STEADY_1 purge: manifest, both filters, stops), and a fix so the harness stops minting or cleans up after itself.
STOP. Nothing deletes without John's approval.

## Item 3: migration C, the freshness trigger skips a record that no longer exists

What we know: the record_freshness trigger (20260902000002) fires AFTER DELETE on document_details and upserts record_freshness for old.record_id. Inside a records delete cascade, that record is gone and the foreign key refuses the row (STEADY_1 purge, exit 1). Fix A deletes document_details first in the purge and purgeRun; the schema fault remains for any other hard delete.

Phase 0:
1. The migration text, written for review, with the reasoning for why the parent row is or is not visible to the trigger inside the cascade, from the Postgres docs, not memory.
2. A rehearsal for John: begin; create a record with a document; delete the record; confirm no error and no orphan freshness row; rollback. And the same rehearsal on the current schema, showing the 409 first (red).
3. Whether Fix A's explicit deletes stay (recommended: yes, belt and braces).
STOP.

## Item 4: e2, check the signed-in user once per query (low priority, decide on numbers)

What we know: records_select and record_revisions_select are `auth.uid() is not null` inline, evaluated per row, on every signed-in list read. Cold GET /api/contacts is about 1.2s at 40,609 records (4.7s before the purge).

Phase 0:
1. SQL for John: EXPLAIN (ANALYZE, BUFFERS) of the contacts route's main read as authenticated with a realistic JWT claim set, against the same read with the policy wrapped as (select auth.uid()) on a temp copy of the table (dropped at the end of the block).
2. The draft migration for all inline auth.uid() policies on records and record_revisions, and a check that visibility is unchanged (the same rows visible to the same user before and after).
3. A recommendation on the measured difference. If it is small, queue it again.
STOP.

## Item 5: a test that builds its own supra-cap population

What we know: "the paging helper returns a whole supra-cap table" leaned on leftover rows; STEADY_1 re-pointed it to audit_log (15,521 rows), which is still leftover data.

Phase 0: how the test can build its own population over 1,000 rows, tagged and self-purged, and what that costs in time on Nano. STOP.

## Item 6: retire the B detector (carried, now due)

main has carried B since TIDY_1's push (2026-11-30). scripts/tidy-1/b-detector.mjs and the two-path probe logic can go. Phase 0: list what depends on it. STOP.

## Stays queued, not this round

Next Stage's two coordinated writers; records_variant_idx and records_industry_id_idx unused; prototype term-quote-tab artboards 4 and 6 carry 3,978,240 (correct 4,026,624.00).

## Phase 0 report shape

"Not done, first", then items 1 to 6, then any SQL for John in its own block (read only, each block run on its own), then options per item with a recommendation. No fixes in Phase 0.

### Rulings on Phase 0, 2026-12-15, appended verbatim (John)

STEADY_2: rulings on Phase 0 (2026-12-15). Append verbatim and report the commit at the top of the next report.

1. ITEM 1: option (a). Build the scope-aware guard first, red first, calibrated both ways as designed (fires on an injected unchecked read, on the records.js:147 other-route shape, on a check past any fixed window; silent on the checked forms; raises on an unparseable chain). Then fix all 64: classes A and B first (data risk), then C and D. Every failed read answers 500 with a plain message in the existing shape. The five 404-on-error sites split: error -> 500, no row -> 404. opportunities.js:377's swallowed currentRates() fails too, unless you write a reason at the site and report it. For transition-requests.js:147, report whether raise_transition_request refuses a second open request on its own. For PATCH /opportunities/:id (opportunities.js:1097), add a probe that a failed before-read returns 500 and writes no revision.

2. ITEM 2: option (a).
   a. resolveOwnerId pins the probe account from session-ref.json; never "the first listed user".
   b. Verification 11 is relaxed for the verify harness and the test:db fixtures, as it was for browser probes (John's ruling): their teardown purges the run's own records through purgeRun (mode: 'tags') after the soft delete is verified. Update CLAUDE.md / DESIGN_PRINCIPLES with the struck reasoning left visible.
   c. A db-suite assertion after the suite: no harness_ record of this run's tags remains.
   d. Write purge-harness-residue.mjs as a DRY RUN only, reusing purge-lib: scope record_type LIKE 'harness_%' AND deleted_at before a fixed cutoff, applied on every delete; never filtered by owner; a keep set for anything outside pointing in; the 23 live stage_gate_rules of the 2026-09-13 harness type listed as their own line. Report counts. Nothing deletes; John runs any real run.

3. ITEM 3: write 20261215000001_freshness_skips_a_deleted_record.sql. Show a line-by-line diff of the new function against touch_record_freshness as defined in 20260902000002 (and any later migration that redefined it), proving only the exists guard and the explicit `volatile` differ: same SECURITY setting, same search_path, same owner and grants (restate any grants the original had). John has run C-1 (result to follow). C-2 waits for John's advisor to review the diff. Fix A's explicit deletes STAY.

4. ITEM 4: John runs E-1 and E-2 only. E-3 is NOT run. Decide on E-2's second readings; if the difference is under ~50 ms, queue e2 again.

5. ITEM 5: approved as designed. Report the measured time.

6. ITEM 6: approved. Delete b-detector.mjs, calibrate-b-detector.mjs, gen-b-rehearsal.mjs and b-rehearsal.sql (git keeps history); remove HAS_B and viaMain from probe-view; update PROBES.md in the same commit. Migration D was applied 2026-11-27: confirm against the database that D's rows are present, then remove probe-view's "waits for migration D" branch too.

Note: the brief's cited heading "Pushed (John, 2026-12-14)" is the block "The push, and the next round's queue, 2026-12-14" in 2a9ef37, as you found.

Build in this order: 6, 5, 1 (guard then fixes), 2a-c, 2d dry run, 3 (file and diff). STOP after each of: the item 1 guard red, and the item 2d dry run and item 3 diff, reporting both together at the end. Nothing deletes.

Do not run git push. Pushes are John's alone.

### Results from John's SQL, 2026-12-15, appended verbatim (John)

STEADY_2 results from John's SQL (2026-12-15). Append verbatim.

C-1: RED as expected. ERROR 23503 on record_freshness_record_id_fkey, from touch_record_freshness() line 19, fired by "delete from public.records". Rolled back.

E-1: the five live policies match the migration files exactly (records_select and record_revisions_select `auth.uid() IS NOT NULL`; records_insert `auth.uid() = owner_id`; records_update qual `auth.uid() = owner_id`; record_revisions_insert with_check as in the file).

E-2 (second, warm readings): inline 1.659 ms, wrapped 1.426 ms, difference 0.23 ms. The wrapped plan shows InitPlan 1 as designed. Under the 50 ms bar: e2 is QUEUED again, no migration this round.

New queue item: the cold GET /api/contacts takes ~1.2 s while its database query takes under 2 ms. Profile where the time goes (process start, the route's other reads, round trips to Supabase) in a later round.

Continue the build as ruled.

Do not run git push. Pushes are John's alone.

### Rulings on stop 1, 2026-12-15, appended verbatim (John)

STEADY_2: rulings on stop 1 (2026-12-15). Append verbatim and report the commit at the top of the next report.

1. The 26 discarded audit_log inserts: option (a). Each becomes `const { error } = await ...; if (error) request.log.error(...)` and the route still answers success, because the main write has landed. QUEUE for a later round: write each audit row in the same transaction as its main write (an RPC), so neither can exist without the other.
2. transitions.js:307: APPROVED, move the approvalErr check above the first use of candidates.
3. ACCEPTED: the scope-aware scanner without a real parser; the transitional per-file count of 95, which must fall with each fix and is deleted when the strict zero test turns on; item 5's measured 8.5 to 9.7 s; item 6 and the D check.

Continue as ruled: the fixes (classes A and B first, then C and D, then the 26 and 307), with the PATCH /opportunities/:id probe; turn the strict guard on at zero. Then items 2a to 2c, then the 2d dry run and the item 3 diff, and the second stop. Nothing deletes.

Do not run git push. Pushes are John's alone.

### Migration C applied, 2026-12-18, appended verbatim (John)

Migration C (20261215000001) APPLIED by John 2026-12-18: C-2 rehearsal green; applied in begin/commit; ledger row confirmed present; live check (the C-1 block, rerun after the apply) green. Live function now carries the exists guard.

### Rulings on stop 2, 2026-12-17, appended verbatim (John)

STEADY_2: rulings on stop 2 (2026-12-17). Append verbatim and report the commit at the top of the next report.

1. ITEM 2b: option (a), purgeRun mode 'floor' for the harness and test:db teardowns (the ids each teardown soft-deleted; a pre-run created_at stops it; probe owner as pinned by 2a). Update CLAUDE.md / DESIGN_PRINCIPLES: Verification 11 relaxed for the harness and test:db fixtures, with the struck reasoning visible. Red first: a harness run leaves records today; with the change it leaves none.
2. ITEM 2c: build as ruled (after the suite, no harness_ record of this run remains; calibrated).
3. ITEM 2d, WIDENED: the scope also takes soft-deleted records whose parent_record_id chain leads to an in-scope harness record (the 10,042 unit and document children), deleted before the same fixed cutoff; live records are never touched, and a live child keeps its parents. The 23 stage_gate_rules of the 2026-09-13 harness type are deleted as their own explicit step, after the records, with their count checked. Re-run the DRY RUN with this scope and report counts and the keep set. Then write the real-run script for John to run (same safeguards as STEADY_1: manifest, both filters per chunk, export before delete, sign-off marker, retry on status 0, timestamps). STOP. Nothing deletes.
4. ITEM 3: migration C REVIEWED AND APPROVED by John's advisor, including the guard on all ops (harmless on insert/update). John is running C-2, the C-1 recheck, the apply, the ledger row and a live check; results to follow. Fix A's explicit deletes STAY.
5. ACCEPTED: the two logged-not-failed reads with their written reasons; the extra 404 splits; the dbFor option for the in-process probe.
6. QUEUE: the 18 combined `error || !row` checks; GET /leads's fixed read is unexercised live (0 leads).

Then STOP with the widened dry run and the real-run script. After John's purge run: full gate, merge --no-ff, merged gate, git ls-remote, close-out ending "ready for John's push".

Do not run git push. Pushes are John's alone.

### Rulings on the 2b/2c/2d stop, 2026-12-18, appended verbatim (John)

STEADY_2: rulings on the 2b/2c/2d stop (2026-12-18). Append verbatim and report the commit at the top.

ACCEPTED: 2b (floor purge in Fixtures.teardown and contact-links, with its writes now checked); 2c (zz- ordering and its sort assertion, calibrated); the conservative "chain leads to" reading; the 23 rules' guard stopping only on a live record of their type; the separate PURGE_HARNESS_SIGNED_OFF marker.

BEFORE John's run: re-run STEADY_1's engine probe (scripts/steady-1/probe-purge-engine.mjs) against the changed purge-lib.mjs and report its result. No new harness-scope engine probe is needed (test data; foreign keys enforce order; the manifest re-enumeration stops on any difference).

Then STOP and tell John the probe result. John runs the harness purge himself. After his run: verify independently (a dry run at the same cutoff finds 0 to delete and the same 6 kept; census line; the 23 rules gone), then the full gate, merge --no-ff, merged gate, git ls-remote, close-out ending "ready for John's push".

Do not run git push. Pushes are John's alone.

### STEADY_2 pushed, 2026-12-20, appended verbatim (John)

STEADY_2: PUSHED by John, 2026-12-20. origin/main = 5da07f24245c8cbeeb2ad497e14ad9196ced9c77 (2a9ef37..5da07f2, fast-forward).

1. git fetch origin; confirm local main and origin/main both read 5da07f2, only the two untracked export files in git status. Stay on main.
2. Record the push in STEADY_2_DEC_BRIEF.md through scripts/edit.mjs, with the parked reliability queue: the 18 combined `error || !row` checks; GET /leads's read unexercised live; the audit-row RPC (audit write in the same transaction); e2 (0.23 ms, re-queued); the cold GET /api/contacts second (DB query under 2 ms); HTTP gate stages do not self-purge (868 records since 2026-12-13); Next Stage's two coordinated writers; records_variant_idx and records_industry_id_idx unused; prototype term-quote-tab artboards 4 and 6 carry 3,978,240 (correct 4,026,624.00).
3. Commit that docs change only. Report the hash and STOP. Do not push.

Do not run git push. Pushes are John's alone.

**Checked 2026-12-20 after `git fetch origin`:** local `main` and `origin/main` both read `5da07f24245c8cbeeb2ad497e14ad9196ced9c77`; `git status` shows only the two untracked exports. STEADY_2 is closed and published.

**The parked reliability queue, carried out of STEADY_2:**

1. The 18 combined `error || !row` checks.
2. GET /leads's fixed read, unexercised live (0 leads).
3. The audit-row RPC: each audit write in the same transaction as its main write.
4. e2, re-queued (difference measured at 0.23 ms).
5. The cold GET /api/contacts second (the DB query itself is under 2 ms).
6. The HTTP gate stages do not self-purge (868 records since 2026-12-13).
7. Next Stage's two coordinated writers.
8. `records_variant_idx` and `records_industry_id_idx`, unused.
9. The prototype's term-quote-tab artboards 4 and 6 carry 3,978,240; the correct figure is 4,026,624.00.
