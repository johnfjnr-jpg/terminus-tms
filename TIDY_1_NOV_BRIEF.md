# ROUND TIDY_1 (2026-11-26): build brief

## A note on the name

This brief is named `TIDY_1_NOV_BRIEF.md` and its branch is `tidy-1-term`. An earlier round of the same name left both of these:
- the branch `tidy-1`, last commit 4ecfe18 on 2026-09-21, already merged into main;
- the file `TIDY_1_CLOSE_OUT.md`.

Neither is moved or reused. The branch was cut from origin/main at f371a1f. ls-remote read f371a1f before the cut.

## The brief, as received (John, 2026-11-26), verbatim

ROUND TIDY_1. Branch off origin/main at f371a1f (if ls-remote does not read it, STOP). Brief first commit.

DECIDED (John, 2026-11-26):
CT  Contract term, one field.
    CT1 One stored Contract Duration per deal.
    CT2 On a term-priced deal, Reference shows a dropdown of the offered terms, driven by the TERMS setting (never hard-coded), labelled "<n> years (<m> months)".
    CT3 On a Commercials-priced deal, Reference keeps a custom months entry.
    CT4 The Reference dropdown and the Term quote ladder write the SAME field; choosing on either shows on the other.
    CT5 A deal whose duration is not in TERMS shows "custom: <m> months" on a term-priced deal until someone chooses; nothing changes it automatically.
CR  Reference tab: Country before Region; Region auto-filled from Country via a small admin-editable mapping table, and still editable. Layout change: mockup first.
HD  Header shows the pricing method (TERM_QUOTES departure 7). Layout change: same mockup.
F   Fix the hand-typed 3,978,240 / +564,240.00 literals in term-quote-tab.test.tsx (lines 234, 242, 270, 274) to the engine's figures (4,026,624.00; +612,624.00), from a fixture through the engine, not retyped.
R1  The live fixture-shaped record X2 found: propose its removal (data change) in Phase 0, STOP for John's approval.
AT  create-test-bed becomes atomic: one SECURITY INVOKER function (record, revision, details, link, audit row on the bed only), as create_opportunity_from_contact.
RC  A failed create burns no reference code: issue the code inside the creating function's transaction, for both create-from-contact paths.
GP  The gate refuses to start (non-zero, before any stage) when PUPPETEER_PATH is unset or unusable.
VA  scripts/verify-all.mjs is safe to import (no top-level execution unless run directly).
DF  Repoint probe-decision-feedback to the per-track rule (0-1 of TERM_QUOTES).
ST  Section timings in probe-term-quote-tab-click.mjs, so a slow run says where the time went.
Closed, no change: the reopened-draft banner's ending (correct for that case).

PHASE 0 (read-only, then STOP):
P1  CT: where Contract Duration is stored and read (Reference, Commercials OPEX read-only view, Term quote, est go live or end-date derivations, approval page). Census of live deals: duration vs termQuote term, and durations not in TERMS. What a method switch does to each.
P2  CR: the Country and Region fields today (storage, options, who reads them), and the shape of a mapping table. Count live deals whose Region would differ from the mapped one.
P3  AT and RC: the create-test-bed route's writes and the reference-number call order; draft both migrations (function plus rollback) in full, NOT applied.
P4  R1: the record, its children, and the exact soft-delete proposed.
P5  GP, VA, DF, ST: the change for each, one line.
P6  Conflicts with anything above, with a recommendation.
STOP with the report. Mockups for CT, CR and HD follow from me after Phase 0.

### Phase 0 done (2026-11-26)

Phase 0 is committed as f754703: `TIDY_1_PHASE_0_REPORT.md` and `TIDY_1_P0_DRAFTS.md`. It stopped for rulings.

## Rulings on Phase 0 (John, 2026-11-26), appended verbatim

TIDY_1: rulings on Phase 0 (John, 2026-11-26).

JOHN'S DECISIONS
D1  R1 APPROVED: run scripts/tidy-1/r1-soft-delete.mjs with R1_APPROVED=1, its re-derivation checks as written. Report the before/after deleted_at.
D2  The term-priced deal with duration 36 and termQuote 60 keeps 60: set duration to 60 as one explicit, recorded revision (the only data change CT1 needs). Name it in the close-out.
D3  The recovery rule and R-CF2's factoring-term rule apply to Commercials-priced deals only. Term-priced deals use the term screen's own factoring rules. Record as a rule change in DESIGN_PRINCIPLES.
D4  Country becomes a picklist driven by country_regions (CR2). A stored free-text value not in the table shows as "custom: <text>" until someone chooses; nothing rewrites it automatically (as CT5).

RULINGS ON P6
CT1 payload.duration is the one field. termQuote stops storing termMonths; the tab builds the engine input from duration. Versions keep termMonths in their frozen inputs. The fee mode's term (dealAdjustment.termMonths) follows duration too.
CT4 Accepted: no new mechanism. The clean tab re-seeds after the other saves; a dirty tab keeps the strip and the leave guard. Measure "shows on the other" from the click.
CT5 Accepted: the hard-coded 36 in the term form goes.
CR1 Applies to the Terminus Details pair; the mapping also fills commRegion from commCountry. Both Country fields use the picklist (D4).
CR3 Accepted: a check constraint on region plus a test asserting it equals REGION_OPTIONS.
AT1, AT2 Accepted as recommended.
RC1 Accepted: apply migration B immediately before the merge, the route in the same merge, the rollback rehearsed first (begin ... rollback in the SQL Editor), and only in a window when nobody uses the app.
F1  Accepted: F covers the 45.3 margin literal too, from the engine.
VA  Closed: already done 2026-11-15 (my queue was stale).
GP, DF, ST  Accepted as P5 describes.
Queued: the approval-page duration fallback (approval-page.js:1200); unchecked reads not removed by AT/RC.
NEW, read-only: the residue census of records handed over before 2026-09-09 (R1's owner: 4 accounts, 8 contacts, 5 test beds).

### What these rulings launch now, and what waits

They launch now: D1, D2, D3's record in `DESIGN_PRINCIPLES.md`, and the new read-only residue census.

The build waits for John's word on the phase order:
- CT, CR and HD wait for their mockups as well.
- F, GP, DF, ST, AT and RC need no mockup.

### Done on the rulings (2026-11-26)

- **D1 is done.** R1's `deleted_at` went from null to 2026-11-26T03:45:19.191Z, confirmed on re-query. Live opportunities went from 21 to 20, and R1's 5 revisions are kept.
- **D2 is NOT done.** The deal is live and owned by the business's own account, not the probe session's. It was created today, and its latest revision (16) landed at 03:37 UTC, eight minutes before D1. The PATCH route refuses a non-owner, so the only path open is an admin write authored by an account that is not the owner's, into a record that may be open. Held for John: see the report.
- **D3 is recorded** in `DESIGN_PRINCIPLES.md`. The rule's new section is at the end of the file, and both old sites are annotated with their reasoning left standing. The code change is part of the build.
- **The residue census** is `scripts/tidy-1/handover-census.mjs`. It found 4 live handover fixtures from before the ledger: tagged opportunities written by the probe session. They are NOT deleted.

### A correction to the Phase 0 report

Phase 0 said R1's owner is "a second staff-domain account" and read R1 as Round 5's ownership-fixture shape. **The owner is the business's own account:** it is the owner of the D2 deal, which a person created and edited today.

So the "4 accounts, 8 contacts, 5 test beds" are that person's own records, not residue. The census reads them as created by the owner themself. Today the counts are 5 accounts, 10 contacts and 9 test beds.

The fixture shape was a fixture handed TO the business's account, which is why teardown, scoped to the probe account's records, could not reach it.

## John's answers (2026-11-26), appended verbatim

TIDY_1: John's answers (2026-11-26).

D2  Option 1: John set Contract Duration to 60 on that deal's Reference tab himself. Confirm from the database (revision, author, duration 60, termQuote term 60) and name it in the close-out.
L   The four pre-ledger handovers (R5DBG6, R41SWB, R41SWEEPB, R41CLICK Opportunity): APPROVED for soft delete, each the way R1 was (re-derived, state-checked, re-queried). Report before and after.
Correction accepted: the account in question is the business's own; its records are not residue.

BUILD ORDER (resent; the earlier SEQUENCE may not have arrived):
1. Now, no layout: GP, DF, ST, F (with F1), D3's code change, CT's engine and data side (CT1, CT5), AT and RC, and the country_regions migration (table, region check, RLS as term_pricing_settings, idempotent seed from the countries in use, with unambiguous corrected spellings only). Tests fail first in their own commit.
2. Captures for the mockup: the Opportunity Reference tab (Terminus Details and Customer Details, including Contract Duration) and the #opp-headline strip, at 1240 and 1920, on one term-priced and one Commercials-priced live deal. Save them as PNGs under .verify/tidy-1/mockup-inputs/ and list the paths.
3. STOP with: migrations A, B and country_regions and their rollbacks pasted in full for my review; D2's confirmation; L's result; the capture paths. Nothing applied.
View work (CT dropdown and custom entry, CR order, the picklist and auto-fill, HD) waits for the mockup. Do not say "ready for John's push" until I have read the final report.

## The mockup approval and the view rulings (John, 2026-11-26), appended verbatim

TIDY_1: mockup APPROVED (John, 2026-11-26): prototypes/tidy-1-reference.html (three artboards; written into the working tree, untracked). Check out tidy-1-term and commit it there first, alone.

APPLY RECORD (for the close-out, exactly): migration A (20261126000001) applied by John without its ledger row; C's ledger row (20261126000003) recorded before C ran; John then added A's row, removed C's row, applied C, and recorded C's row. Verified: function A present, table C present, both ledger rows. B NOT applied.

D2 FIRST: John reports he set "looney tunes 5 opportunity" to 60 months on its Reference tab and saved. Re-check the database. If duration is still 36, STOP: the Reference duration save does not persist, a product defect; reproduce from the click as the owner shape allows, and report before any other work.

RULINGS FOR THE VIEW (build to the mockup; departures reported with a reason):
PM1 One Pricing method switch, on the Reference tab, in Key Dates directly above Contract Duration: "Term pricing | Custom". It writes pricingMethod. Supersedes TERM_QUOTES V2 (the switch on both pricing tabs) and artboard 3 (the "Not in use" line).
PM2 Only the active pricing tab is shown: Term pricing shows Term quote; Custom shows the Commercials tab, RENAMED "Custom pricing" everywhere it is labelled (tab, header, switch). Internal names (kind, pricingMethod values) are unchanged.
PM3 Switching method with unsaved edits on the tab being hidden opens the existing "Discard unsaved changes?" dialogue first. Nothing is deleted on a switch: the hidden tab's saved quote and versions stay and return when switched back. The approval page's method-changed block is unchanged.
CT  Contract Duration: on Term pricing, a dropdown of the TERMS setting, "<n> years (<m> months)", hint "Same term as the Term quote tab"; on Custom, a free months box. A term-priced duration not in TERMS shows "custom: <m> months" until chosen (artboard 3 D).
HD  The header strip: eight figures in a 4 by 2 grid at 1240 (no orphan row), Pricing as the eighth ("Term pricing" or "Custom"). At 1920, one row if all eight fit, else 4 by 2; measured, not counted.
CR1 Both Country fields: a type-to-filter combobox over country_regions. Names starting with the typed letters first, then names containing them. Arrow keys move, Enter picks, Escape restores (R-K). Only a listed country can be saved. A stored value not in the table shows "custom: <text>" until chosen; nothing rewrites it automatically.
CR2 Choosing or changing a Country always sets Region to that country's region. Region stays editable afterwards and keeps its value until the Country changes again. Same for commCountry and commRegion.

MIGRATION D (draft, NOT applied): seed country_regions with the full ISO 3166-1 country list, each mapped to one of the five regions, idempotent (on conflict do nothing, never overwriting an admin's change). List every borderline mapping for John's ruling, at least Egypt, Turkey, Russia, the Central Asian states and the Caucasus, with your proposed region for each. Paste it in full with its rollback.

K10: the Pricing method buttons read disabled for over 10s on one run. The switch moves to Reference under PM1, so re-measure the new control from the click; if any pricing control can sit disabled while the user can click it, report it as a product finding.

SEQUENCE: commit the mockup; D2 check; tests fail first; build PM, CT, HD, CR; calibration (each FIRES); probes from the click (including the method switch with unsaved edits, and the type-ahead); sweep 1240..1920 step 40; then STOP with: migration D for review, and the rollback of B rehearsed in your report as the exact begin ... rollback script for John. John applies D and B together, immediately before the gates, in a window when nobody uses the app. Then branch gate, merge --no-ff, merged gate, ls-remote, STOP with the report. Do not say "ready for John's push" until I have read it.

### D2, checked from the database (2026-11-26)

- **D2 is done.** "looney tunes 5 opportunity" is at revision 20 (06:48:18 UTC) with duration 60. Revision 19 (06:48:16) still read 36. The record lives in `.verify/tidy-1/d2-recheck.txt`.

## Review of the view-build stop (John, 2026-11-26), appended verbatim

> NOW: check out main and confirm the served app is main again (create-from-contact works), until John applies B. Switch back to tidy-1-term only after John says B is applied.
>
> D RULINGS: North Africa to Middle East: Algeria, Libya, Morocco, Tunisia (with Egypt, already Middle East). Western Sahara, Sudan and Djibouti stay Africa. Every other borderline proposal accepted as drafted. Regenerate D and its rollback from the list; report the diff against the reviewed draft (expect exactly those four region values, in both files); paste nothing else.
>
> CR1a The type-ahead matches ignoring accents and case ("cote" finds Côte d'Ivoire, "curacao" finds Curaçao, "reunion" finds Réunion), on the screen and in the server's listed-country check. Tests fail first; calibrate.
>
> B rehearsal reviewed: correct. John runs it; the SQL Editor does not show NOTICE output, so "Success" with no error is the pass.
>
> Then STOP with the D diff. Do not run the gates until John reports D and B applied.

### John's answers to two questions this review raised (2026-11-26)

- **The branch window.** CR1a and the D commit need tidy-1-term checked out, which breaks create-from-contact on the served app. John chose a short window now: switch, commit D, build and calibrate CR1a, then return to main and re-confirm create-from-contact.
- **CR1a spelling.** A server request naming a listed country without its accents (for example "Cote d'Ivoire") is accepted and stored as the LISTED spelling from country_regions ("Côte d'Ivoire"), so every stored value is an exact listed name.

### Done before the window (2026-11-26)

- main checked out at f371a1f; the watched server's child restarted at 20:20:03, after the checkout. A fixture opportunity created through POST /contacts/:id/create-opportunity as the signed-in user (revision 1, reference code present), then torn down: 2 records soft deleted, 0 live, re-queried by tag.

## D and B applied (John, 2026-11-27), appended verbatim

> TIDY_1: D (as reviewed, with the four North Africa changes) and B APPLIED by John, 2026-11-27, each in begin/commit, copied from the committed files on tidy-1-term via git show. Ledger rows 20261126000002 and 20261126000004 recorded. The B rehearsal passed first. The check showed: create_opportunity_from_contact has args p_contact_id, p_payload, p_country_code, p_probability_pct (one function); authenticated can execute; country_regions = 249; ledger holds 20261126000001..000004; Algeria, Libya, Morocco, Tunisia and Egypt are Middle East.
>
> Next, in order:
> 1. Switch to tidy-1-term. Confirm the live function matches the committed B (md5 of prosrc against the file's body) and the live country_regions matches D. Report any difference and STOP if one exists.
> 2. Run the full branch gate (all 40 stages, PUPPETEER_PATH recipe). Fix nothing silently; any failure is reported with its cause.
> 3. If green: merge --no-ff into main, run the merged gate, then git ls-remote origin to show origin/main is still f371a1f.
> 4. Update CURRENT_STATE.
> 5. Write the close-out report ending "ready for John's push", and STOP.
>
> Do not run git push. Pushes are John's alone.

## Rulings on the red branch gate (John, 2026-11-27), appended verbatim

> TIDY_1: rulings on the RED branch gate (2026-11-27). John ran the md5 check: b_body_matches = true. Stay on tidy-1-term.
>
> 1. Bundle: APPROVED. npm run build:react, commit dist. Then a probe from the click on the served screen showing accent folding works (typing "Sao" offers "São Tomé and Príncipe").
> 2. Layout guard: APPROVED, select the tab by data-opp-tab="commercial". Also grep every probe and test for label-based selectors on renamed tabs ("Commercials", "Commercial", any other label this round changed). List every hit with file:line in the report and re-point each to a data attribute.
> 3. CURRENT_STATE: APPROVED. Regenerate as the LAST commit before the gate, after all other fixes.
> 4. Closed-won headline: MEASURE FIRST. Report the strip's rows and cells per row at 1240, 1440 and 1920. If the shape is 4 by 2 at every width, or one row at 1920 only where all eight fit, rewrite the assertion to that ruled shape and show it firing on an injected 7+1 layout. Any orphan row at any width is a product defect: report it and STOP.
> 5. K10: MEASURE FIRST that the "Discard unsaved changes?" dialogue opened from K10's click on Custom. Then K10 starts clean by discarding K9's edits through the dialogue's Discard button (not a reload), and re-measures the switch timing from the click.
> 6. B detector: APPROVED. Call with all four arguments; show it reading applied and not applied. Add to the queue: retire the detector once main carries B.
>
> Each probe change: shown failing, then passing, in its own commit. Also report what the 41st gate stage is (the gate was 40 stages last round).
>
> Then a fresh full branch gate. If green: merge --no-ff into main, merged gate, git ls-remote origin, close-out ending "ready for John's push", STOP. If red: STOP and report, fixing nothing.
>
> Do not run git push. Pushes are John's alone.

## Ruling on the switch finding (John, 2026-11-27), appended verbatim

> TIDY_1: ruling on the switch finding (2026-11-27). Option A, as a PM1 fix inside this round.
>
> The rule: the pricing method shown is the value the record's own ACCEPTED write returned (Architecture 13), not the stale loaded value.
> 1. On click: the switch disables at once. On the accepted write: the switch, the pricing tab (Term quote | Custom pricing) and the header's Pricing cell all show the returned pricingMethod from ONE shared source, and the switch enables. The handler compares against that value.
> 2. On a rejected write: the display stays on the old method, the switch enables, the error shows. Nothing else changes.
> 3. The later reload must not flip the display back. If the reload disagrees with the accepted value, report it; do not hide it.
> 4. The leave guard on a method switch with unsaved edits is unchanged (K10's dialogue step stays).
>
> Tests, failing first in their own commit:
> - K10 as it stands (the timed click is honoured: one PATCH, stored and shown agree).
> - A quick round trip: Custom then straight back to Term inside the old 2.5s window. Two PATCHes, stored ends term_quote, and from each acceptance on, the switch, tab and header all agree with the database at every 100ms sample.
> - Rejection: inject a refused write on a temp copy; the display stays on the old method, enabled, with the error. The injection must FIRE.
> - Re-run measure-switch.txt and report the new table in both directions.
>
> Queue (do not fix this round): the 2.5s reload after a method switch, cause unknown; scripts/opex-layout/probe-live.mjs still shows 2 failures and a page-load timeout at 1240 (hand-run only, not the tab).
>
> Then, as already set: K10 green, CURRENT_STATE as the last commit, a fresh full branch gate. If green: merge --no-ff, merged gate, git ls-remote origin, close-out ending "ready for John's push", STOP. If red: STOP and report, fixing nothing.
>
> Do not run git push. Pushes are John's alone.

## Rulings on the merged-gate red (John, 2026-11-29), appended verbatim

> TIDY_1: rulings on the merged-gate red (2026-11-29).
>
> 1. Local main: verify 4b8365f is reachable only from main and that tidy-1-term contains everything else. Then reset local main to f371a1f (git branch -f main f371a1f while tidy-1-term is checked out). Keep tidy-1-term checked out; the served app must stay on a tree that matches B. Report both checks and the ls-remote.
>
> 2. K10b: rewrite as a deterministic test. The claim is about ORDER, not milliseconds: the second click is accepted AFTER acceptance 1 and BEFORE reload 1 lands. Make that order certain by holding reload 1 back with request interception until the second PATCH is accepted, then releasing it. The precondition asserts that order of events from the page's own requests; no fixed ms threshold anywhere. Keep the existing product checks (two PATCHes, stored ends term_quote, every sample agrees from each acceptance). Red first: show the new precondition FIRES when the hold is skipped and reload 1 lands before click 2.
>
> 3. Cross-record check (new, K10d): open a Custom-priced record, then navigate to a Term-priced one. From the second record's first paint, switch, tab and header all show Term pricing; then the reverse. Red first: inject a shared source not keyed by record (on a source copy) and show K10d FIRES; restore byte-identical.
>
> 4. Agreed as you set them: stale loads at an earlier revision logged not shown; same-revision disagreement reported; the source is never retired; K10c's refusal by request interception.
>
> 5. Queue (not this round): the residue script reads at most 1000 rows (silent page cap); count exactly, or fail loudly at the cap.
>
> Then: CURRENT_STATE as the last commit, a fresh full branch gate. If green: merge --no-ff into main, merged gate, git ls-remote origin, close-out ending "ready for John's push", STOP. If red: STOP and report, fixing nothing.
>
> Do not run git push. Pushes are John's alone.

## Rulings on the K12 merged-gate red (John, 2026-11-30), appended verbatim

> TIDY_1: rulings on the K12 merged-gate red (2026-11-30).
>
> 1. Local main: verify e824880 is reachable only from main and tidy-1-term holds everything else, then git branch -f main f371a1f with tidy-1-term checked out. Report the checks and ls-remote.
>
> 2. Diagnose K12 before any fix, answering three questions:
>    a. Server: on a Closed Won fixture, send a pricingMethod PATCH through scripts/api-client.mjs. Report the exact response (status, code, message). Is it refused?
>    b. Screen as a user meets it: at Closed Won, from the won banner appearing, CLICK the Reference tab at once and sample the switch every frame from that click. Is it ever enabled? Repeat 20 times; report how many runs showed it enabled and for how long.
>    c. Rate: run K12 unchanged 20 times; report how many fail.
>
> 3. Act on the answers:
>    - (a) accepted: STOP and report. The fix needs a migration John's advisor reviews first.
>    - (a) refused, (b) ever enabled: product fix. The Closed Won lock reads the same status source as the won banner (one reader, held by revision, as shownMethod does). Red first: K12 and the 20-run sampler fail on the current product.
>    - (a) refused, (b) never enabled: probe fix. K12 clicks the Reference tab first, then asserts the lock, and asserts the server refusal from (a). Red first: show it FIRES on an injected unlocked switch. Queue "two readers of record status (Reference panel vs Term tab)" for a later round.
>
> 4. Agreed: K10b waits for reload 1's server answer; K10b starts with no load in flight; windows open on the page's acceptance; the proxy through api-client.mjs; "source copy" read as snapshot, inject, build, restore. Queued: a stale load moves the revision holder backwards (409 then retry).
>
> 5. Scope for the rest of TIDY_1: a new finding is fixed now only if this round caused it or it puts data at risk. Everything else goes to the queue with its evidence.
>
> Then: CURRENT_STATE as the last commit, a fresh full branch gate. If green: merge --no-ff into main, merged gate, git ls-remote origin, close-out ending "ready for John's push", STOP. If red: STOP and report, fixing nothing.
>
> Do not run git push. Pushes are John's alone.

## Rulings on the close-3 merged-gate red (John, 2026-11-30), appended verbatim

> TIDY_1: rulings on the close-3 merged-gate red (2026-11-30).
>
> 1. Local main: KEEP the merge 9ac1f52 this time. Do not reset.
>
> 2. K10 start finding (Custom pricing disabled ~10s, 2 of 20): answer "caused by this round?" before the close. Run K10's start 20 times with the canEdit read in place. Report each occurrence with which term held it disabled (pricing.disabled, busy, or !canEdit).
>    - If pricing.disabled or busy (this round's switch code): fix it now under rule 5, red first, then re-run the full branch gate on the new tip, merge again, and continue from step 3.
>    - If !canEdit, or 0 of 20: queue it with the evidence and continue.
>
> 3. Re-run the full merged gate ONCE on the merged tree. Report BOTH merged runs in the close-out: the red with its evidence, and this one.
>    - If green: git ls-remote origin, close-out ending "ready for John's push", STOP.
>    - If red again on teardown-scoping: STOP and report, fixing nothing.
>    - If red on anything else: STOP and report, fixing nothing.
>
> 4. Agreed: hold by freshness then revision; same-stamp disagreement shows the later load with a console warning.
>
> 5. Queue, with evidence:
>    - teardown-scoping headroom probe statement timeout, now TWO occurrences (24,835ms earlier, 22,983ms on 9ac1f52). Mark it FIRST for the next round.
>    - other readers of opp.status still read their own copy (Commercials version panel's won, main.tsx's Closed Won refusal); the server refuses with 409, so no data risk.
>    - a same-value pricingMethod PATCH on a won record appends an identical revision.
>    - deal-panel-per-record.test.tsx timed out once in a full React run (5,421ms against 5,000ms).
>
> Do not run git push. Pushes are John's alone.

## Pushed (John, 2026-11-30)

John pushed `main`: origin/main is `82ba48a25d82ef583f551fc1b3ae686747a4fea6` (`f371a1f..82ba48a`, fast-forward). Confirmed after `git fetch origin`: local `main` and `origin/main` both read `82ba48a`, working tree clean.

The instruction, appended verbatim:

> TIDY_1: PUSHED by John, 2026-11-30. origin/main = 82ba48a25d82ef583f551fc1b3ae686747a4fea6 (f371a1f..82ba48a, fast-forward).
>
> 1. git fetch origin; confirm local main and origin/main both read 82ba48a, working tree clean. Stay on main.
> 2. Record the push in the brief through scripts/edit.mjs, with the queue for the next round in this order:
>    1. teardown-scoping headroom statement timeout (17.9s, 19.9s, 23.0s readings)
>    2. K10 start: the door sweep disables the pricing switch in the DOM while React renders it enabled (k10-cause-read.diff)
>    3. other readers of opp.status still use their own copy
>    4. multiple record GETs per switch, the 2.5s reload, the revision holder moving backwards on a stale load
>    5. residue script 1000-row cap, retire the B detector, same-value revision on a won record, opex-layout probe-live, deal-panel-per-record test timeout, prototype term-quote-tab artboards 4 and 6 carry 3,978,240 (correct: 4,026,624.00)
> 3. Commit that docs change only. Report the commit hash and STOP. Do not push; I'll give John the command after I read it.

### The queue for the next round, in John's order

1. **The `teardown-scoping` headroom probe statement timeout.** Readings: passed at 17,927ms (`35e5a29`) and 19,894ms (`82ba48a`), failed at 22,983ms (`9ac1f52`), and an earlier failure at 24,835ms. Evidence: `.verify/tidy-1/close3/gate-branch.txt`, `gate-merged.txt`, `gate-merged-database.txt`, `gate-merged-2.txt`.
2. **K10 start: the door sweep disables the pricing switch in the DOM while React renders it enabled.** 1 of 20 by the corrected current-fiber read: DOM disabled, React's prop false, all three terms false, no classes. The writer is inferred (the one-way `disabled` in `frontend/app.js` about line 2303), not measured. Evidence: `.verify/tidy-1/close3/k10-start-20-second.txt`, `k10-start-2/`; the read itself is `.verify/tidy-1/close3/k10-cause-read.diff`, uncommitted.
3. **Other readers of `opp.status` still use their own copy:** the Commercials version panel's `won`, and `main.tsx`'s Closed Won refusal. The server refuses with 409, so no data risk.
4. **Multiple record GETs per switch, the 2.5s reload, and the revision holder moving backwards on a stale load** (409 then retry).
5. **The residue script's 1000-row cap; retire the B detector; a same-value pricingMethod PATCH on a won record appends an identical revision** (`.verify/tidy-1/close3/k12-a-server.txt`, revision 1 to 2, payload unchanged); **opex-layout probe-live; the `deal-panel-per-record.test.tsx` timeout** (5,421ms against 5,000ms, `react-suite-run1-timeout.txt`); **the prototype term-quote-tab artboards 4 and 6 carry 3,978,240** (correct: 4,026,624.00).
