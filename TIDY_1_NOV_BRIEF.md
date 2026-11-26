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
