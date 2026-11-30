# TIDY_1 Phase 0: read-only, STOPPED for rulings and the mockups

## Not done, and why

- **Nothing is built.** Phase 0 is read-only. The only writes are the three Phase 0 scripts, a PROBES.md row for each, the drafts document and this report.
- **R1 is proposed, not applied.** It is a data change and waits for your approval (P4).
- **Neither migration is applied.** Both are drafted in full with their rollbacks in `TIDY_1_P0_DRAFTS.md`, outside `supabase/migrations` (P3).
- **CT, CR and HD wait for your mockups**, as the brief says.
- **VA needs no change.** It has been in force since 2026-11-15 and I confirmed it live (P5).

## The round

- **Branch:** `tidy-1-term`, cut from origin/main at f371a1f. ls-remote read f371a1f before the cut.
- **First commit:** the brief, 39995be, as `TIDY_1_NOV_BRIEF.md`.
- **The names differ from the brief's** because an earlier round of the same name left the branch `tidy-1` (2026-09-21, merged) and `TIDY_1_CLOSE_OUT.md`. Neither is moved.

## P1. CT: Contract Duration

### Where it is stored

There are two stored terms today, plus a third inside a term quote. Nothing keeps them in step.

| field | written by | read by |
|---|---|---|
| `payload.duration` (months) | Reference "Contract Duration (months)" (`reference/descriptors.ts:118`); Commercials "Duration and Margin" (`deal/payload.ts:368`, `deal-duration`); new deals' initial value, `system_defaults.duration` = 36 | Commercials calculator (`deal-inputs.js:74, 508, 711`); OPEX rows (`opex.js:147`); the Commercials OPEX read-only "Contract Duration" line (`section5.tsx:202-205`); cash flow (`section36.tsx`); approval page (`approval-page.js:87, 1200`); version diff label (`version-pricing.js:199`); latches (`latches.js:66`); the recovery and factoring-term rules (`system-defaults.js:317-325`; the route at `opportunities.js:1008`) |
| `payload.termQuote.termMonths` | the Term quote ladder (`form.ts:119`), saved by the tab's Save changes | the term engine (`term-quote.js`); the headline TCV (`opportunity-headline.js:74`); the won panel (`TermQuoteTab.tsx:297`); the what-changed rows (`term-quote.js:279`) |
| `termQuote.dealAdjustment.termMonths` | the fee mode's term (`form.ts:99`), defaulting to the quote's term (`form.ts:187`) | the fee sentence (`term-quote.js:248`) |

- **The term form's opening term is hard-coded at 36** (`DEFAULT_TERM_FORM.term`, `form.ts:59`). It is not driven by TERMS.
- **No Opportunity date derives from duration.** I grepped for `endDate`, `contractEnd`, `addMonths` and every `estGoLive` and `actualGoLive` site; the positive control was the same grep finding `opex.js:147`. The one derivation is Closed Won's go live, which is the close date plus one month (`opportunity-dates.js:137`). The Test Bed's "Contracted end" is its own `estGoLiveDate`.
- **TERMS** today is 12, 24, 36, 48, 60, 72, 84, 96, 108 and 120.

### The census

This is `scripts/tidy-1/p0-census.mjs`, run on 21 live opportunities, coverage asserted.

| pricing method | deals | duration in TERMS | not in TERMS | blank | with a termQuote | termQuote term equals duration | differs |
|---|---|---|---|---|---|---|---|
| Commercials | 19 (2 won) | 19 | 0 | 0 | 0 | 0 | 0 |
| Term quote | 2 | 2 | 0 | 0 | 1 | 0 | **1** |

- **The durations** are 36 on 11 deals, 48 on 1 and 60 on 9.
- **One term-priced deal disagrees with itself.** Its duration is 36, and its term quote is priced at 60. This is the one record CT1 makes you choose for (P6-CT2).
- **The zeroes are calibrated.** `CAL=1` moves one duration out of TERMS in memory, and "not in TERMS" read 1. The real run read 0. Nothing was written.

### What a method switch does

Switching method PATCHes `{ pricingMethod }` and nothing else (`TermQuoteTab.tsx:91`). The route only validates it (`opportunities.js:690`). Duration and termQuote are untouched in both directions.

On a term-priced deal the Commercials panel, with its duration input, is hidden by `data-pricing-inactive` (`style.css:9894`) but stays mounted.

## P2. CR: Country and Region

### Today

The Opportunity Reference tab carries **two** pairs.

| pair | where | order today | storage | options | readers |
|---|---|---|---|---|---|
| `region`, `country` | Terminus Details | **Region, then Country** (`ReferencePanel.tsx:179`) | payload | Region: the five `REGION_OPTIONS`; Country: free text | **the Reference tab only.** The PATCH allowlist writes them (`opportunities.js:564`); nothing else reads them. Reference codes use the CONTACT's country, never these |
| `commCountry`, `commRegion` | Customer Details address | Country, then Region already | payload, or the account's shipping address live when "same as account" is on | Region: the same five | the Reference tab only |

`REGION_OPTIONS` has a source in `src/lib/regions.js` and at least six recorded copies, one of them in `reference/descriptors.ts:15`.

### The census

| field | values on 21 live deals |
|---|---|
| Country | blank 10, Singapore 7, SINGAPORE 1, Singaore 1, Iceland 1, Malaysia 1 |
| Region | blank 10, APAC 10, Europe & UK 1 |
| commCountry, commRegion | blank on all 21 |

### Against a draft mapping

The mapping is a proposal of mine, not data: plain geography, case-insensitive, trimmed.
- **0 deals** have a Region that differs from the mapped one.
- **10** agree.
- **1** is unmapped: the misspelling "Singaore".
- **10** have no country.

The 0 is calibrated: `CAL=1` sets one Singapore deal to Africa in memory, and the count read 1.

### The mapping table's shape

Proposed shape, `country_regions`:
- `country` text, the primary key, stored as the name a person types and matched case-insensitively and trimmed;
- `region` text, not null, one of the five;
- `updated_at`;
- `updated_by`.

Access: select for authenticated users. Insert, update and delete for admins only, through the caller's own `system_roles` admin row, as `term_pricing_settings` does (`20261117000001`). It is seeded idempotently from the countries in use.

## P3. AT and RC: the create paths

### create-test-bed today

`contacts.js:1240`. Five separate requests, each its own transaction:

1. `issue_reference_number`, which commits the counter. The `industries` read before it is unchecked.
2. `records` insert.
3. `record_revisions` insert.
4. `record_contacts` insert.
5. `audit_log` insert, on the bed. **Its error is not checked.**

What a failure leaves behind:
- after 1, a burned code;
- after 2, a bed with no revision;
- after 3, a bed with no link;
- at 5, a create that reports success with no audit row.

### create-opportunity today

`contacts.js:1023`. `issue_reference_number` commits first, then one `create_opportunity_from_contact` call does the rest. A refusal inside the function burns the code. The `industries` and probability-default reads are unchecked.

### The drafts

In `TIDY_1_P0_DRAFTS.md`, in full:
- **A,** `create_test_bed_from_contact(p_contact_id, p_payload, p_country_code)`: SECURITY INVOKER, no exception block, and the code issued inside it. Its rollback drops the function.
- **B,** `create_opportunity_from_contact` with `p_country_code` in place of `p_reference_code`, issuing the code inside. Its rollback restores 20261122000001's function. I diffed the lifted text against that file and it is **identical**.

In both functions:
- the industry segment is derived from the contact's own `industry_id`;
- the country code is passed, because the one mapping is `src/lib/country-code.js`, and a SQL copy would be a second reader.

## P4. R1: the record and the proposed removal

### The record

The inventory is `scripts/tidy-1/p4-r1-inventory.mjs`. R1 is derived from the X2 census data, never typed.

- **What it is:**
  - an opportunity at Qualification;
  - named **"R5WALK Opportunity"**;
  - created 2026-09-06 13:59 UTC, with revisions 1 to 5 within 24 seconds.
- **Its account** is a live shared fixture account. 486 deleted opportunities hang under it.
- **Who wrote it:**
  - the revisions were written by the probe session's account;
  - the owner is a **second** staff-domain account, which also owns harness and document records.

  That is Round 5's ownership fixture shape: `owner_id` handed over by an admin write.
- **The same run named 24 records:**
  - 12 contacts and 11 opportunities, all soft-deleted;
  - **this one**, the only one still live and the only one whose owner was changed.
- **Why it survived teardown:** teardown's candidates are `owner_id = TEST_USER_ID`. A handed-over record left that set, and the handover ledger arrived on 2026-09-09 (b5268aa), three days after this record was made.

### Its children

From every foreign key onto `records` in the migrations:

| table | rows |
|---|---|
| record_revisions | 5 |
| opportunity_details | 1 |
| record_contacts (as record) | 1, to a deleted contact |
| record_contact_stances on that link | 0 |
| record_freshness | 1 |
| audit_log | 1, `created_from_contact` |
| deal_sheet_versions | 0 |
| approvals | 0 |
| transition_requests | 0 |
| document_details | 0 |
| records pointing at it (parent, account, parent account, installer) | 0 |

### The exact soft delete proposed

`scripts/tidy-1/r1-soft-delete.mjs`, run only with `R1_APPROVED=1`. Without it, it refused (exit 2).

The write is `records.deleted_at = now()` on that one row, through the admin client, with `deleted_at is null` in the update. It is the same write teardown makes (`fixtures.mjs:774`).

Before writing, it re-derives R1 and stops unless the record is still:
- an opportunity;
- live;
- named "R5WALK Opportunity";
- at revision 5;
- without versions, approvals or transition requests.

Afterwards it re-queries `deleted_at`.

Every child stays, because a soft delete keeps history and the keys are RESTRICT. The reference code stays on the row, and no counter is touched.

## P5. GP, VA, DF and ST

- **GP:** move the browser check to the start of `runGate()`. When `PUPPETEER_PATH` is unset, or puppeteer does not resolve from it with an existing browser executable, print the scratch recipe and exit non-zero before any stage. Today only `package.json` is checked (`verify-all.mjs:689-692`), and a missing browser SKIPs seven stages red at the end, after every other stage has run.
- **VA:** no change. GATE_HYGIENE G4 did it on 2026-11-15 (7f0ffd1), and `gate-verdict.test.mjs` holds the shape. Measured live today: importing the file exported 40 stages, started no child process and exited 0.
- **DF:** replace `probe-decision-feedback`'s banner-wide disable assertion (lines 101-111) with the per-track rule TERM_QUOTES 0-1 measured:
  - the second click on the same control is told and makes no second POST;
  - the opposite decision on that track is disabled;
  - other tracks stay live;
  - exactly one approvals row results.
- **ST:** a `section(name)` mark at each K1 to K12 in `probe-term-quote-tab-click.mjs`, with a timing table printed at the end and on any failure.

## P6. Conflicts, each with a recommendation

### CT

- **CT1. Two stored terms become one.**
  - **Recommend:** `payload.duration` is the one field. The term quote stops storing `termMonths`. The tab builds the engine input from `duration`. A version's frozen `inputs` keep `termMonths`, because a version is a snapshot of what was priced.
  - **The fee mode's own term** (`dealAdjustment.termMonths`): I recommend it follows duration too, as its default already does. Yours to rule.
- **CT2. The one term-priced deal with 36 against 60.** Making the field one is a data change for that record, and CT5 says nothing changes a duration automatically. **Recommend:** you choose. My lean is 60, because it is what that deal is priced at, and it is in TERMS.
- **CT3. Commercials rules reach a term-priced deal's ladder.** Once the ladder writes `duration`, the recovery rule and R-CF2's factoring-term rule run on it, so a ladder choice could be refused by a hidden Commercials factoring term. **Recommend:** apply both rules only to Commercials-priced deals. That is a rule change, so yours.
- **CT4. Two editors on two tabs.** The Reference tab and the Term quote tab can both hold unsaved drafts of the same field. Every PATCH goes through `oppPatch`, which sends `expected_revision` but re-reads and retries the same body once on a 409, so the last writer wins. **Recommend:** no new mechanism. After either tab saves, the other re-seeds when it is clean, as the Term quote tab already does; when it is dirty, the strip and the leave guard stand. CT4's "shows on the other" is then a re-seed, measured.
- **CT5. The hard-coded 36** in the term form goes, because the form will read `duration`. New deals still take `system_defaults.duration` (36), which is in TERMS today. A default outside TERMS would show CT5's "custom" line on every new term-priced deal.

### CR

- **CR1. Which pair?** Only Terminus Details has Region before Country. **Recommend:** CR applies to that pair, and the mapping also fills `commRegion` from `commCountry`, because it is the same fact. Yours.
- **CR2. Country is free text.** "SINGAPORE" and "Singaore" are both live. Case-insensitive matching catches the first; nothing catches a misspelling, which simply does not fill.
  - **Recommend:** match trimmed and case-insensitive now.
  - Making Country a picklist driven by the table is beyond the brief, so yours.
- **CR3. The table's region column would be a seventh copy of the five regions.** **Recommend:** a check constraint plus a test asserting it equals `REGION_OPTIONS`, so the copies cannot drift unseen.

### HD

- **HD1. The header is the vanilla `#opp-headline` strip in `app.js`** (`renderOppHeadline`, seven figures), not the Commercials stats grid. Its columns are `repeat(auto-fit, minmax(140px, 1fr))`, so an eighth "Pricing" figure may wrap at 1240. That is for the mockup to settle, and it will be measured as one row, not by count.

### AT and RC

- **AT1. "Details" has no table for a Test Bed.** Every table in `supabase/migrations` was listed: there is no `test_bed_details`, and the route writes none. **Recommend:** read AT as the four writes that exist: record, revision, link and audit row.
- **AT2. A behaviour change.** Today a failed issue is logged and the bed is created with no code. Inside a function with no exception block, which `convert-atomicity.test.mjs` pins, a failed issue fails the create. It is reachable only on a database error. **Recommend:** accept.
- **RC1. Draft B changes the function's signature**, so it drops and recreates. From the apply until the route ships, create-opportunity has no function to call. **Recommend:** apply B immediately before the merge, with the route in the same merge, and rehearse the rollback first.

### F

- **F1. Line 234's won fixture also carries margin '45.3'.** That is the same band error; the engine gives 46.0%. **Recommend:** F covers it too, from the engine.

### Walked past, queued

- **The approval page falls back to a default duration.** `approval-page.js:1200` reads `?? NUMERIC_DEFAULTS.duration`, a fallback in a reader (Architecture 11).
- **Unchecked reads.** The create routes' `industries` and probability reads (Verification 8). AT and RC remove three of them.
- **More residue may be live.** R1's mechanism predates the handover ledger, so other records handed over before 2026-09-09 may still be live. R1's owner holds 4 live accounts, 8 live contacts and 5 live test beds. **Recommend:** a census of those, measured, not deleted.

## Evidence files

- `.verify/tidy-1-p0-census-run.txt` and `.verify/tidy-1-p0-census-cal.txt`;
- `.verify/tidy-1/p0-census.json`, with record ids;
- `.verify/tidy-1-p4-run.txt` and `.verify/tidy-1/p4-r1.json`, with ids.

The report carries counts and shapes only.

STOPPED. Waiting for your rulings on P6, your approval or not of R1, and the CT, CR and HD mockups.
