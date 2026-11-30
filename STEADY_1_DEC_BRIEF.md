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
