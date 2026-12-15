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
