#!/usr/bin/env node
// The whole merge gate, in one command, captured to one file.
//
// Round 38. CI runs the pure suite only, and the pure suite passed a route that
// answered 500 to every call. The database suite and the HTTP probe both sit
// outside CI, so the only thing gating a merge was the thing that could not see
// the defect. Until the database suite runs in CI, this is the gate, and it is
// a command rather than a recipe so that "I ran the checks" means one
// reproducible thing.
//
// EVERY RUN IS CAPTURED TO A FILE, WHOLE, BEFORE ANYTHING IS SEARCHED.
// Verification 16: a filtered run that shows nothing is indistinguishable from
// a run that found nothing, and the moment you most need the output is the
// moment you have already discarded it.

import { spawnSync } from 'node:child_process'
import { writeFileSync, mkdirSync, existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gateVerdict, skipsInside } from './lib/gate-verdict.mjs'
import { stageEcho } from './lib/stage-echo.mjs'
import { scratchRecipe } from './lib/puppeteer.mjs'
import { browserPreflight } from './lib/browser-preflight.mjs'

// ── THE GATE RUNS WHEN IT IS EXECUTED, NEVER WHEN IT IS IMPORTED. G4 ─────
//
// GATE HYGIENE, ruled by John 2026-11-15. A session read this file by
// importing it, and the import RAN THE GATE: every stage started in the
// background, the database suite created harness fixtures, and killing it
// mid-suite left five live harness records, four stage-gate rules, an
// approval and a contact link behind. Nothing about `import` says "run".
//
// So everything with an effect lives in `runGate()`, called only when this
// file is the process's entry point. The stage list and its helpers stay at
// module scope so a reader can import them and get data, not a run.
//
// realpath on both sides, because `node scripts/verify-all.mjs` from the repo
// root, an absolute path and a symlinked checkout must all count as direct.
const IS_MAIN = (() => {
  if (!process.argv[1]) return false
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) }
  catch { return false }
})()

// ── ROUND-CLOSE MODE, F6 ─────────────────────────────────────────────────
//
// Opt-in, because an ordinary run on a machine with no browser must keep
// behaving as it always has - that decision is recorded at the browser check
// below and it is still right. A close is the one moment a SKIP of a required
// stage is fatal.
//
// SUPERSEDED 2026-11-15, GATE HYGIENE G1, ruled by John, the reasoning above
// left standing: every run is now held to the round-close standard, so a
// skipped stage is red whether or not this flag is passed. The flag is still
// ACCEPTED, so a habit or a script that passes it does not break; it changes
// nothing. See scripts/lib/gate-verdict.mjs for the premise that failed.
const ROUND_CLOSE = process.argv.includes('--round-close')

const ROOT = new URL('../', import.meta.url).pathname
const OUT_DIR = join(ROOT, '.verify')

// Exported as DATA, which is safe since G4: importing this file runs nothing.
// `scripts/tests/stage-echo.test.mjs` reads it to prove the golden deals stage
// declares its echo.
export const STAGES = [
  // ── REACHABILITY, FIRST OF ALL. Round 2 Phase 0 item 4 ─────────────────
  //
  // On 2026-09-05 a gate reported the database suite failing 91 of 92 over 821
  // SECONDS, plus every HTTP stage. It read as findings. It was a stuck DNS
  // entry on a VPN resolver, and separating it from a real defect cost a full
  // diagnostic pass.
  //
  // This runs before the database suite and before the session, because a dead
  // network makes both of those report nonsense. On failure everything that
  // needs the network is SKIPPED, and the stage says "environment, not
  // findings" in those words.
  {
    name: 'reachability',
    cmd: ['node', ['--env-file=.env', 'scripts/check-reachable.mjs']],
    needs: '.env with SUPABASE_URL. Checks DNS and TCP as separate steps.',
    gate: true,
  },
  // ── THE PRE-STAGE. Migration Round 1, Phase 5 ──────────────────────────
  //
  // FIRST, and every HTTP stage below is marked `needsSession`. When this fails
  // those stages are not run at all and are reported as SKIPPED, because the
  // failure mode being removed is a run that reports fourteen findings when
  // nothing ran. See scripts/check-session.mjs for why it validates by use.
  {
    name: 'session precondition',
    cmd: ['node', ['scripts/check-session.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    gate: true,
  },
  {
    name: 'pure suite',
    cmd: ['npm', ['test']],
    needs: 'nothing. This is what CI runs.',
  },
  // ── THE SUB-KEY CENSUS. A2, ruled by John 2026-09-28 ───────────────────
  //
  // Does the pricing engine read any NESTED payload sub-key that no writer
  // supplies? It is a stage rather than a test because it drives the engine
  // through a proxy and reports a census, and because Verification 9's clause
  // is explicit that a probe nothing SCHEDULES rots while its silence reads
  // exactly like its success.
  //
  // It was born RED, on `contractorMilestones.usd`: a field the cash flow
  // filtered and summed, that nothing wrote and the route refused. It is wired
  // here now that the fix derives the figure and the census passes, so from
  // this commit onward its green is a measurement rather than a hope.
  {
    name: 'payload sub-key census',
    cmd: ['node', ['scripts/golden-deals/subkey-census.mjs']],
    needs: 'nothing. Pure, and it drives the engine rather than grepping it.',
  },
  // ── THE GOLDEN DEALS. Deliverable 3 of the golden deals round ──────────
  //
  // Re-prices every golden deal (five, 4,734 figures, since 2026-09-30) through
  // the live engine and compares EVERY figure against the committed
  // expectations, exact match. This is the permanent guard on pricing: any
  // change that moves a figure is red here and names the deal and the figure.
  //
  // STATUS IS PER DEAL (R-GS1, John 2026-11-15). The deals CONFIRMED by name,
  // date and figure hash are the pricing acceptance baseline of record; the
  // PROVISIONAL ones are what the engine does, not yet checked. Which is which
  // is NOT restated here, because a comment typing it is a literal with a shelf
  // life: this comment once said "CONFIRMED 2026-09-28 ... 3651 figures" for
  // six weeks while the stage reported PROVISIONAL on 4,734.
  //
  // THE ECHO (R-GS4): the stage's own GOLDEN STATUS block, the per-deal table
  // and the "pricing may not move" message, is copied onto the gate's console
  // after the summary on every run. A passing stage without the block FAILS.
  //
  // Calibrated by `scripts/golden-deals/calibrate.mjs`, which counts and
  // prints its own cases; this comment does not restate the number.
  {
    name: 'golden deals',
    cmd: ['node', ['scripts/golden-deals-check']],
    needs: 'nothing. Pure arithmetic against a fixture rate card.',
    echo: { begin: 'GOLDEN STATUS', end: 'END GOLDEN STATUS' },
  },
  {
    name: 'database suite',
    cmd: ['npm', ['run', 'test:db']],
    needs: '.env with SUPABASE_URL and SUPABASE_SECRET_KEY',
    // Round 2 Phase 0 item 4: this is the stage that reported 91 failures over
    // 821 seconds when the network was down. It never runs against a dead one
    // again.
    needsSession: true,
  },
  // ── THE REACT TREE. Migration Round 1, Phase 3 ─────────────────────────
  //
  // Two stages, and they are two because they fail for different reasons and a
  // reader needs to know which. The suite says the components render what the
  // brief's twelve points require; the freshness stage says the bundle the
  // server actually serves is the one this source builds.
  //
  // BOTH ARE HERE RATHER THAN ONLY IN CI, because a gate that skips them reads
  // as complete. The whole point of the merge gate is that it is the thing
  // quoted at people.
  // ── THE TYPECHECK, ADDED ROUND 3 SESSION B ─────────────────────────────
  //
  // A NAMED GAP CLOSED. Session A found four type errors in the React tree that
  // the gate could not see, and the reason is structural rather than an
  // oversight: `vitest` transpiles without typechecking, and `vite build` only
  // compiles what the ENTRY GRAPH reaches. A module nothing imports yet - which
  // is every module built behind the line, on purpose - is invisible to both.
  //
  // So the migration's own working method, building a surface before wiring it,
  // is exactly the condition under which the other two stages stop covering it.
  {
    name: 'react typecheck',
    cmd: ['npm', ['run', 'typecheck:react']],
    needs: 'frontend-react/node_modules. Run: npm --prefix frontend-react ci',
  },
  {
    name: 'react suite',
    cmd: ['npm', ['run', 'test:react']],
    needs: 'frontend-react/node_modules. Run: npm --prefix frontend-react ci',
  },
  {
    name: 'react bundle freshness',
    cmd: ['node', ['scripts/check-dist-fresh.mjs']],
    needs: 'frontend-react/node_modules, and it rebuilds then restores dist',
  },
  {
    name: 'HTTP precondition probe',
    cmd: ['node', ['scripts/probe-preconditions.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    name: 'HTTP version-approval probe',
    cmd: ['node', ['scripts/probe-version-approval.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // The manual pricing-approval request: raised against an ISSUED version,
    // non-freezing, refused before Proposal where nothing is version-gated.
    name: 'HTTP pricing-approval probe',
    cmd: ['node', ['scripts/probe-pricing-approval.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // W2. A pricing approval closes by BOTH routes it can close by: its last
    // required track approving, and a newer major superseding it. Either fault
    // alone reproduced the walk's stuck "V1 is waiting on approval" banner on a
    // record whose V1 was fully approved, so both are exercised separately.
    name: 'HTTP review-closes probe',
    cmd: ['node', ['scripts/probe-review-closes.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // W5. The factoring term is an INITIAL VALUE and structure-dependent:
    // two-phase follows the recovery period, hybrid takes the admin default,
    // an override is never overwritten, and a cleared term stays cleared.
    // Architecture 11 proven on the field that was thought to be breaking it.
    name: 'HTTP term initial-value probe',
    cmd: ['node', ['scripts/probe-term-initial-value.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // W1. Probability is re-derived on every stage change, by whichever mover
    // writes records.status. It used to live in the transition route, which the
    // workflow does not go through: seven live opportunities had drifted to the
    // Qualification default, five of them at Proposal.
    name: 'HTTP stage-probability probe',
    cmd: ['node', ['scripts/probe-stage-probability.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // Item 4. Both halves of the from-Proposal check-and-go on one record, with
    // the stage-gated half proven unchanged on the same walk.
    name: 'HTTP version-gate probe',
    cmd: ['node', ['scripts/probe-version-gate.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // Item 4. The no-freeze guarantee rests on one WHERE clause, so it is
    // exercised in both directions rather than read.
    name: 'HTTP no-freeze probe',
    cmd: ['node', ['scripts/probe-no-freeze.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // Round 41. Constructs the state where a version's own (major, minor)
    // sequence disagrees with the opportunity's revision sequence, which is the
    // only way to test that the later-draft check follows the right one.
    name: 'HTTP version-order probe',
    cmd: ['node', ['scripts/probe-version-order.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    name: 'HTTP commercial-gate probe',
    cmd: ['node', ['scripts/probe-commercial-gate.mjs', 'GATE']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // ── R9: THE DOOR PROBE IS A GATE STAGE ──────────────────────────────
    //
    // It has been reporting the door gap at both widths, naming the exact
    // control the census names first, TO NOBODY, because nothing ran it. That
    // silence is why the parked round's finding survived to become this one.
    //
    // Conditional on two things, both now met: the probe is STABLE (four runs
    // at 49, 50, 51 and 51 seconds with identical numbers), and its ALLOWLIST
    // ENUMERATION IS REPLACED by the shared census instrument - calibrated by
    // injecting a div[role=button] the allowlist could not see (296 -> 296)
    // and the replacement does (617 -> 618).
    // ── AND A SKIP IS NOT A PASS AT A ROUND CLOSE. Ruled 2026-09-09 ────
    //
    // A SKIP is valid for a working gate run on a machine with no browser. It
    // is UNANSWERED at a round close: the exit gate requires this stage GREEN
    // on the exact tree being pushed, with a browser present. A round that
    // closes on a SKIP here has measured nothing about the door.
    // REQUIRED, F6. A skip here is unanswered rather than passed, and at a
    // round close it is fatal. This is the stage the LEADS close caught being
    // summarised as a pass.
    required: true,
    name: 'HTTP readonly-view probe',
    cmd: ['node', ['scripts/probe-readonly-view.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // ── PROBE-GAPS JOINS THE GATE. GATE HYGIENE G2, ruled by John 2026-11-15 ─
    //
    // A1 adjacency, R-US4 containment, A5 placement, the ink guard and the
    // stage tabs, over the full matrix: 30 states, three widths. It was
    // UNWIRED, so nothing ran it unless a round did, and five failures sat on
    // main unseen - Verification 9's unscheduled detector, in the estate's
    // own layout guard.
    //
    // Measured before wiring: 174s, 177s and 190s for the full matrix, the
    // last under a bare `node` with no --env-file, exactly as spawned here,
    // 433 of 433. Under the 10-minute line the ruling set, so the gate runs
    // the WHOLE matrix rather than a reduced one: a reduced matrix in the gate
    // is a second detector to keep alive, and the cost of completeness is
    // three minutes.
    //
    // REQUIRED, and with G1 that now means the same as every other stage: if
    // it cannot run, the gate is red and says so.
    required: true,
    name: 'probe-gaps layout guard',
    cmd: ['node', ['scripts/adjacency/probe-gaps.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // ── CURRENT_STATE STALENESS, WIRED 2026-09-14 ───────────────────────
    //
    // It existed and was wired to NOTHING. The method requires it at every
    // close and nobody enforced it - instance 2 of the enforcement-gap
    // pattern: the control worked, using it was remembered, memory failed.
    //
    // Run before wiring, because an unrun check may have rotted and wiring a
    // rotted check reddens the gate for the wrong reason. It read
    // "current at 4a7f66a, 5 sources watched".
    //
    // NOT `required`: it reads local git state and a different checkout can
    // legitimately skip. The meta-check asserts it is WIRED; F6 asserts
    // required stages are not skipped at a close.
    name: 'CURRENT_STATE staleness',
    cmd: ['node', ['scripts/check-state-fresh.mjs']],
    needs: 'a git checkout',
  },
  {
    // ── THE SELF-DISABLE CHECK, 2026-09-14 ──────────────────────────────
    //
    // The fourth instance, and a different shape: not a control nothing
    // routes through, but one that RUNS, finds its dependency absent, and
    // quietly checks nothing.
    //
    // Measured: the puppeteer scratch install was a directory holding `lib`
    // and `src` after a tmp sweep. A presence check passes on that;
    // `loadPuppeteer` does not, and the browser stage would have SKIPPED and
    // fired F6 at the close.
    name: 'browser dependency is functional',
    cmd: ['node', ['scripts/check-browser-usable.mjs']],
    needs: 'a scratch browser',
    needsBrowser: true,
  },
  {
    // Round 41 W4. The three probes above all measure REFUSALS: a stale write
    // rejected, an approval refused, a gate held shut. Not one of them
    // exercises a write that is supposed to WORK, which is how a
    // ReferenceError on a 201 response line reached main and was found by a
    // walk rather than by the gate. CLAUDE.md Verification 40.
    name: 'HTTP write success probe',
    cmd: ['node', ['scripts/probe-write-success.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // Round 41, after the seventh walk. The whole ruled sequence: a save creates
    // no draft, a stranded draft is refused, an empty control is a real state,
    // and saving from current pricing creates the target.
    name: 'HTTP issue-target probe',
    cmd: ['node', ['scripts/probe-issue-target.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // Round 41 W-J. The criterion the migration added must be satisfiable by
    // issuing and by nothing else, or it is the "criterion nobody can tick" the
    // migration named as its own risk.
    name: 'HTTP proposal-issued probe',
    cmd: ['node', ['scripts/probe-proposal-issued.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // Round 41 W6. A transition needing no approval used to raise a request
    // nothing could close, and an open request freezes the record: a walk
    // record was unmovable and uneditable from the moment it was raised. The
    // fourth claim in this probe is the discriminating one - a build that had
    // simply stopped opening requests would satisfy the other three.
    name: 'HTTP zero-track transition probe',
    cmd: ['node', ['scripts/probe-zero-track-transition.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  // ── PROBE_TRIAGE R2 (John, 2026-11-18) ─────────────────────────────────
  //
  // `--env-file=.env` on the four whose code reads process.env through
  // src/supabase.js: the gate spawns a bare `node`, and the first close gate
  // ran all four into "supabaseUrl is required" in under 230ms. Every run
  // before it had added the flag by hand, so none had invoked them as the
  // gate does (Verification 47: build the harness the way the code is run).
  //
  // This week's behaviours were each guarded by a probe that ran once and was
  // wired into nothing (CLAUDE.md Verification 9). Each stage below was run,
  // measured and calibrated in that round, and its register row is in
  // docs/PROBES.md, which scripts/tests/probe-register.test.mjs holds to the
  // gate: a probe is WIRED here, or the register says why not.
  {
    // The three source-injecting calibrators, in OS temp copies of the tree,
    // never the served one: golden deals (17), the price ladder (26), and the
    // term pricing goldens and R-TP1 (100, in four shards). The stage hashes
    // the served tree before and after and fails if one byte moved.
    name: 'calibrations',
    cmd: ['node', ['scripts/run-calibrations.mjs']],
    needs: 'node_modules, and the OS temp dir',
  },
  {
    // Live RLS and route refusals on term pricing settings and system_roles.
    // No admin grant, and every attempted write carries the current value, so
    // a broken policy moves only updated_at/updated_by, which is what it
    // watches (R5).
    name: 'HTTP term pricing settings RLS probe',
    cmd: ['node', ['--env-file=.env', 'scripts/term-pricing/probe-live.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // R-FF1 a submission freezes the server's figures; R-FF5 they cannot be
    // changed by the owner or the service role; R-FF4 the won version derived.
    name: 'HTTP frozen figures probe',
    cmd: ['node', ['--env-file=.env', 'scripts/probe-frozen-figures-db.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // TERM_QUOTES (spec v2.1, section 14): creation stamps the method, the
    // headline prices the term quote on today's settings, a term version takes
    // the server's snapshot and freezes on submission, a Commercials version on
    // a term record is refused, and Closed Won is 409 in the ruled wording for
    // both kinds (the PT423 trigger through sendWriteError).
    name: 'HTTP term quote versions probe',
    cmd: ['node', ['--env-file=.env', 'scripts/probe-term-quote-versions.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // R-CF2: a factoring term past the contract is refused, in the term
    // screen's words, and a legacy over-limit record stays saveable.
    name: 'HTTP factoring term refusal probe',
    cmd: ['node', ['scripts/probe-factoring-term-refusal.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // CONTRACT_VALUE: an unpriced deal reads "--" in all three places, and an
    // unsaved edit that prices it shows the figure; nothing is written.
    required: true,
    name: 'browser unpriced contract value',
    cmd: ['node', ['scripts/probe-unpriced-contract-value-click.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // R-FF4: Closed Won pricing refused by the client and the server, and the
    // ruled sentence reaches the person.
    required: true,
    name: 'browser closed-won pricing',
    cmd: ['node', ['scripts/probe-closed-won-pricing-click.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // TERM_QUOTES (John's PROBES ruling): the Term quote tab from the click,
    // K1 to K12, the result read back from the database every time.
    required: true,
    name: 'browser term quote tab',
    cmd: ['node', ['--env-file=.env', 'scripts/probe-term-quote-tab-click.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // STEADY_1 (John 2026-12-10, the browser probe self-purge): purgeRun's stops
    // (a record from before the run, a row outside pointing in) refuse and
    // delete nothing, and tearDown({ purge: true }) leaves no row of the run.
    required: true,
    name: 'HTTP purge-run probe',
    cmd: ['node', ['--env-file=.env', 'scripts/probe-purge-run.mjs']],
    needs: 'the dev server on :3000 AND a live session-ref.json',
    needsSession: true,
  },
  {
    // STEADY_1 item 2 (John's rulings of 2026-11-30): one writer per control on
    // the Opportunity view. The census (no control written `disabled` by both
    // the door sweep and React), the forced reproduction sweep(true) then
    // sweep(false) on an owned record for both groups, and the door still
    // holding on a record the user does not own.
    required: true,
    name: 'browser door one writer',
    cmd: ['node', ['--env-file=.env', 'scripts/probe-door-one-writer.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // TQ_RESTORE (John's PROBE ruling, 2026-11-25): the two-record Commercials
    // save (X1), the Term quote tab's list, Restore, strip and banner B, the
    // leave guard on both tabs, and Closed Won, from the click, every verdict
    // read back from the database.
    required: true,
    name: 'browser term restore and leave guard',
    cmd: ['node', ['--env-file=.env', 'scripts/probe-tq-restore-click.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // TERM_QUOTES THEN: no overprint, nothing below its content and no
    // sideways scroll in any of the tab's six states, at 1240/1440/1920;
    // `--sweep` (40px, 1240 to 1920) stays manual, as the term pricing guard's.
    required: true,
    name: 'term quote tab layout guard',
    cmd: ['node', ['--env-file=.env', 'scripts/probe-term-quote-overlap.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // TIDY_1 view (John 2026-11-26): PM1 to PM3, CT, HD, CR1 and CR2 from the
    // click, every effect read back from the database; the method switch over
    // unsaved edits both ways; the type-ahead; the PATCH refusal of an
    // unlisted country; and the 1240..1920 sweep that MEASURES whether the
    // header's eight figures fit one row.
    required: true,
    name: 'browser reference view',
    cmd: ['node', ['--env-file=.env', 'scripts/tidy-1/probe-view.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // CREATE_FROM_ANY_CONTACT R9 (John 2026-11-22): a non-owner creates an
    // Opportunity and a Test Bed from somebody else's contact, from the list
    // and from the contact's own screen; nothing is written on the contact or
    // its Account; editing the contact and Test Bed convert stay owner-only.
    required: true,
    name: 'browser create from any contact',
    cmd: ['node', ['--env-file=.env', 'scripts/probe-create-from-any-contact.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // TP_LADDER: the Term Pricing screen to the approved mockup, from the click.
    required: true,
    name: 'browser term pricing ladder',
    cmd: ['node', ['--env-file=.env', 'scripts/term-pricing/probe-ladder.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
  {
    // The Term Pricing layout guard: no overprint, no item below its content,
    // every tab and state, factoring on, at 1240, 1440 and 1920 (R4). The 40px
    // sweep (--sweep) stays manual.
    required: true,
    name: 'term pricing layout guard',
    cmd: ['node', ['--env-file=.env', 'scripts/term-pricing/probe-overlap.mjs']],
    needs: 'the dev server on :3000, a live session-ref.json AND a scratch browser',
    needsSession: true,
    needsBrowser: true,
  },
]

// ── WHAT IS DELIBERATELY NOT A STAGE, AND WHY ─────────────────────────────
//
// ── PREMISE FAILED, 2026-11-18, PROBE_TRIAGE. The reasoning below rests on a
// browser being optional. GATE_HYGIENE G1 and G2 made it required, so the
// stated reason no longer holds and the status of every probe it names was
// RE-TAKEN on a measured run rather than inherited (Verification 29). The
// result is per file in docs/PROBES.md; this block is left as the record of
// why they were left out.
//
// The BROWSER probes - probe-readonly-view, probe-dead-selectors,
// probe-strip-layout, probe-install-prose, probe-cost-basis-line, probe-pulse,
// probe-revision-adoption, probe-panel-stability - are run by the round and
// reported, not run by the gate. puppeteer is deliberately not a
// dependency of this repository, so a stage needing it would be red on any
// machine that had not scratch-installed a browser, and a gate that is red for
// a missing optional tool is a gate people learn to ignore.
//
// ── SUPERSEDED for probe-readonly-view, 2026-09-09, R9. The reasoning below
// is left visible: it was right, and it is why the stage SKIPS rather than
// fails when no browser is present. The other browser probes are unchanged.
// Round 41 W1 wanted probe-readonly-view here and it is not, for that reason.
// Its claim - every control on another user's record non-interactive, every
// control on your own still typeable - is measured by that probe and reported at
// the boundary. The part of W1 that CAN run unattended is asserted in the pure
// suite instead: the class is set once, from the record owner and the session,
// and the stylesheet makes it non-interactive rather than merely dim.
//
// Round 41, 2026-09-03 adds probe-decision-feedback on the same terms. Its
// claim - the pending state, the double-click guard and a VISIBLE refusal on
// whichever banner the click came from - is a property of a browser and of a
// person reading a screen, and is reported at the boundary. What runs
// unattended is scripts/tests/decision-surface.test.mjs: the handler resolves
// its surface from the clicked control rather than naming one, both banners
// carry the markers that let it, and a refusal has a floor when the refusal
// dissolves its own banner. Calibrated four-of-five red against the pre-fix
// frontend.
//
// Round 41 W3, 2026-09-03 adds probe-stage-tab-identity on the same terms. Its
// three claims - the current-stage dot follows the record, a deliberate tab
// selection survives a re-render, and a transition lands on the new stage - are
// properties of a browser. Calibrated red on the dot against the pre-fix
// frontend, with the other seven holding, which is what shows X1 and the
// transition landing were not traded for it.
//
// Round 41 W4/W5, 2026-09-03 add probe-version-range and
// probe-term-from-recovery on the same terms. Their claims - a version history
// that stays readable as minor versions accumulate, and a factoring term that
// takes the recovery period as an INITIAL value without ever overwriting one a
// person set - are properties of a browser and of typing into a field.
//
// probe-term-from-recovery SKIPS one of its three clauses and says so: the
// server applies system_defaults.factoringTermMonths on every write, so a deal
// cannot ARRIVE with the term not recorded, and a check that cannot reach its
// state is not evidence either way.
//
// Walk 2026-09-03 adds probe-version-actions on the same terms: whether a
// control is on screen at a given stage, and whether four buttons and a
// sentence share one line at 1240, are properties of a browser.
//
// Walk 2026-09-04 adds probe-pulse-stall on the same terms. Whether a failing
// poll SAYS SO after two consecutive failures, stays quiet after one, and clears
// on the next success is a property of a browser and of injected responses.
// What runs unattended is in transition-requests.test.mjs.
//
// U9/U10, 2026-09-04 add probe-stale-recover on the same terms: two tabs racing
// on one record, and whether the second one's write recovers itself, is a
// property of a browser. Calibrated 1/4 against the pre-fix client.
//
// 2026-09-04 adds probe-version-join on the same terms: it reads the browser's
// banner and needs the real TT-SGP-SMARTC-118 history to assert the join
// against, so it is run by the round and reported. Calibrated 1/8 against the
// pre-fix code, reproducing the walk's own screen.
//
// L1-L7, 2026-09-04, adds probe-payment-layout on the same terms. Panel
// parentage, three widths, hover affordances and typed-not-assigned keystrokes
// are all properties of a browser. Its calc half is the exception in kind but
// not in venue: the milestone USD is read from the rendered field, because the
// claim is what the screen computes.
//
// Round 41 F4 adds probe-pulse on the same terms, and the split is the same.
// Its claim - a screen follows a record somebody else changed, within one poll
// interval and with no manual refresh - is a property of a BROWSER and cannot
// be asserted anywhere else. What can run unattended is asserted in the pure
// suite instead: the interval is one named constant, the tick uses the cheap
// endpoint, an unchanged record short-circuits before any re-read, the pulse is
// excluded from revision adoption, a hidden tab is guarded, and the manual
// control goes through the same re-read path as the poll.
//
// T4's probe-revision-adoption joins them on the same terms, and its unattended
// half is the AUDIT: a test asserts that every file appending a record revision
// reports one, in both directions, which is the part that would rot silently.
// What needs a browser is the hook's behaviour on a version-shaped response,
// and that is measured here and reported at the boundary.

function runGate() {
  // GP (TIDY_1, John 2026-11-26): no usable browser, no gate. Asked BEFORE any
  // stage, so a run that could never be green costs seconds, not minutes, and
  // creates no fixtures. See scripts/lib/browser-preflight.mjs.
  const browser = browserPreflight(process.env)
  if (!browser.ok) {
    console.error(`GATE NOT STARTED: ${browser.why}`)
    process.exit(2)
  }

  if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true })

  const transcript = []
  const summary = []
  let failed = 0

  // F6: the stages that did NOT run, recorded as objects when it happens.
  //
  // The first version of this recovered the names by parsing the SKIP lines back
  // out of the summary, splitting on the padding. It worked, and it worked BY
  // LUCK: `name.padEnd(26)` leaves two spaces after the door stage's 24-character
  // name and NOTHING after the seven stage names that are 26 or longer, so the
  // same parse returns the whole line for those. A count is not a structure, and
  // a formatted line is not a record.
  const skippedStages = []

  // G1, GATE HYGIENE 2026-11-15: the stages that RAN and exited 0 having
  // skipped part of themselves - a probe's SKIP line, a node `skipped`/`todo`
  // count, a vitest `skipped`/`todo` count. Read from each stage's own output
  // by `skipsInside`, so the rule lives in one testable function. A stage that
  // FAILED is not also listed here: its failure is already the red.
  const skippedInside = []

  // R-GS4: the blocks stages declared with `echo`, in stage order.
  const echoes = []

  // Set to the NAME of the first gate stage that failed. Everything downstream is
  // SKIPPED rather than run, so the summary cannot be read as a list of findings.
  //
  // It holds the name rather than a boolean because there are now two gate
  // stages, reachability and the session, and a skip line that names the wrong
  // one is a label asserting something nobody checked. Round 2 Phase 0 caught
  // exactly that: every skip read "the session precondition failed" on a run
  // where reachability was what failed.
  let blockedBy = null

  // ── IS A BROWSER AVAILABLE? R9, and it reconciles two rulings ────────────
  //
  // R9 rules probe-readonly-view into the gate: a probe that fails correctly to
  // NOBODY is a false-completion signal, and this round exists because of that
  // silence. The standing exclusion below has its own reason and it is also
  // right: puppeteer is deliberately not a dependency, and a gate that goes red
  // for a missing optional tool is a gate people learn to ignore.
  //
  // Both hold, and SKIP is the existing outcome that satisfies both - the gate
  // already distinguishes it from PASS for a session-blocked stage. With a
  // browser present the probe runs and can fail; without one it reports SKIPPED,
  // which is not a pass and says so.
//
// SUPERSEDED 2026-11-15, GATE HYGIENE G1: SKIP no longer satisfies both. It
// is still REPORTED as not run, by name, and it now makes the gate RED. The
// "people learn to ignore it" reasoning above is answered by the gate naming
// exactly what to install, rather than by a green that measured less.
  const browserAvailable = (() => {
    const dir = process.env.PUPPETEER_PATH
    if (!dir) return false
    try { return existsSync(`${dir}/package.json`) } catch { return false }
  })()

  for (const stage of STAGES) {
    if (stage.needsBrowser && !browserAvailable) {
      skippedStages.push({ name: stage.name, why: 'no browser (set PUPPETEER_PATH)' })
      summary.push(`SKIP  ${stage.name.padEnd(26)} not run: no browser (set PUPPETEER_PATH)`)
      transcript.push(
        `${'='.repeat(72)}\n${stage.name}\nSKIPPED. puppeteer is not available, so this stage did not run.\n` +
        `THIS IS NOT A PASS. Nothing was measured. Install a scratch browser and set\n` +
        `PUPPETEER_PATH to run it:\n` +
        scratchRecipe('npm run verify').map((l) => `  ${l}\n`).join('') + `${'='.repeat(72)}\n`)
      continue
    }
    if (stage.needsSession && blockedBy) {
      skippedStages.push({ name: stage.name, why: `the ${blockedBy} stage failed` })
      summary.push(`SKIP  ${stage.name.padEnd(26)} not run: ${blockedBy} failed`)
      transcript.push(
        `${'='.repeat(72)}\n${stage.name}\nSKIPPED. The ${blockedBy} stage failed, so this stage was not run.\n` +
        `This is not a finding about ${stage.name}. Nothing was measured.\n${'='.repeat(72)}\n`)
      continue
    }
    const [bin, args] = stage.cmd
    // ── WALL-CLOCK, SO A FAILURE IS PLACEABLE IN TIME ────────────────────────
    //
    // Added 2026-09-14 after a failure that could not be diagnosed AT ALL.
    //
    // The version-gate probe died on a 404 reading its own fixture. That record
    // turned out to be soft-deleted at 07:32:09 UTC - but the transcript
    // carried only DURATIONS, so there was no way to tell whether the 404
    // happened BEFORE that delete (something swept a live fixture: a real gate
    // defect) or AFTER it (routine housekeeping by the next stage, and the 404
    // was a transient read).
    //
    // Two mechanisms were proposed and both collapsed on arithmetic, because
    // the one number that would have settled it did not exist. A 24-stage gate
    // in which no failure can be located in time cannot diagnose its own
    // intermittents - the same blind-instrument class as the rest of this
    // sequence, arriving in the instrument the whole estate reports from.
    //
    // ISO with milliseconds, because the events being compared are database
    // timestamps and whole seconds are not enough to order them.
    const startedAt = new Date().toISOString()
    const started = process.hrtime.bigint()
    const run = spawnSync(bin, args, { cwd: ROOT, encoding: 'utf8', shell: false })
    const ms = Number((process.hrtime.bigint() - started) / 1000000n)
    const endedAt = new Date().toISOString()
    const output = `${run.stdout ?? ''}${run.stderr ?? ''}`
    // status is null when the process could not be spawned at all, which is a
    // different failure from a failing suite and must not read as one.
    let ok = run.status === 0
    // R-GS4: a stage that declares an echo has its block copied after the
    // summary, and a PASSING stage whose block is missing is failed here.
    if (stage.echo) {
      const echo = stageEcho(stage.echo, output, ok)
      if (ok && !echo.ok) ok = false
      echoes.push({ name: stage.name, ...echo })
    }
    if (!ok) failed++
    if (!ok && stage.gate && !blockedBy) blockedBy = stage.name

    transcript.push(
      `${'='.repeat(72)}\n${stage.name}  (${bin} ${args.join(' ')})\nneeds: ${stage.needs}\n` +
      `started: ${startedAt}\nended:   ${endedAt}\n` +
      `exit: ${run.status === null ? `could not run (${run.error?.message ?? 'unknown'})` : run.status}  in ${ms}ms\n` +
      `${'='.repeat(72)}\n${output}`)
    // ── THE COUNT COMES FROM THE RUN ────────────────────────────────────────
    //
    // Round 39 close, set by the business, and it is Verification 20 rather than
    // a new idea: a hand-typed test count is a SECOND READER of a computed value,
    // and second readers drift. A commit message said "217 pass" while the suite
    // said 216, and the gap was not a typo: six new tests were not in the suite
    // at all, because the line adding them had never landed.
    //
    // The mismatch is what surfaced it. That is the argument for emitting the
    // number here rather than tidiness: a message that quotes this line cannot
    // claim a green suite that did not include the tests it was adding.
    const counts = output.match(/^. (tests|pass|fail) (\d+)$/gm) ?? []
    const n = (k) => counts.find((l) => l.includes(` ${k} `))?.match(/(\d+)$/)?.[1]
    let tally = n('tests') ? `  ${n('pass')}/${n('tests')} pass, ${n('fail')} fail` : ''

    // ── AND THE SAME FOR VITEST, WHICH COUNTS IN ITS OWN WORDS ─────────────
    //
    // Migration Round 1 Phase 3. node:test prints `# pass 440`; vitest prints
    // `Tests  37 passed (37)`, or `Tests  2 failed | 35 passed (37)`. The parser
    // above matched neither, so the React stage reported PASS with NO NUMBER -
    // and a report quoting "37/37" would then have been a hand-typed second
    // reader, which is the exact fault the paragraph above exists to prevent.
    //
    // Read from the run rather than added to it, both halves, so a stage that
    // ran zero tests cannot read as a stage that passed.
    if (!tally) {
      const v = output.match(/^\s*Tests\s+(?:(\d+) failed \| )?(\d+) passed(?: \| \d+ skipped)? \((\d+)\)/m)
      if (v) tally = `  ${v[2]}/${v[3]} pass, ${v[1] ?? 0} fail`
      else if (/^\s*Tests\s+no tests/m.test(output)) tally = '  0/0 pass, 0 fail'
    }
    const holes = ok ? skipsInside(output) : []
    if (holes.length) {
      skippedInside.push({ name: stage.name, holes })
      summary.push(`INCOMPLETE  ${stage.name.padEnd(26)} exit 0  ${ms}ms${tally}  skipped inside: ${holes.join('; ')}`)
    } else {
      summary.push(`${ok ? 'PASS' : 'FAIL'}  ${stage.name.padEnd(26)} exit ${run.status ?? 'n/a'}  ${ms}ms${tally}`)
    }
  }

  const stamp = process.env.VERIFY_STAMP ?? String(process.hrtime.bigint())
  const file = join(OUT_DIR, `verify-${stamp}.txt`)
  writeFileSync(file, transcript.join('\n'))

  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim()
  const branch = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim()
  const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim()

  console.log(`\nMERGE GATE  ${branch}  ${head}${dirty ? '  (WORKING TREE DIRTY)' : ''}`)
  console.log(summary.map((l) => `  ${l}`).join('\n'))
  console.log(`\nfull output: ${file}`)
  for (const e of echoes) {
    console.log(`\n── ${e.name}, echoed from the stage's own output ${'─'.repeat(Math.max(0, 40 - e.name.length))}`)
    if (e.lines) console.log(e.lines.map((l) => `  ${l}`).join('\n'))
    if (e.problem) console.log(`  ECHO MISSING: ${e.problem}`)
  }
  // A SKIPPED stage is not a passed one and not a failed one, and saying so is
  // the whole point of the pre-stage: "1 of 19 stages FAILED" beside fourteen
  // skips reads correctly, where fourteen failures did not.
  // F6: the verdict is computed by a function that can be exercised without a
  // seventeen-minute run, rather than assembled inline where it went wrong.
  //
  // G1, GATE HYGIENE 2026-11-15: every stage that did not run, and every stage
  // that skipped part of itself, is passed BY NAME and makes the gate red.
  // `required` no longer decides the verdict; it is kept on the stage as a
  // record of which stages a round close was once allowed to rest on.

  // The structural records and the printed summary must agree, for both kinds
  // of hole. If they ever disagree, one of them is lying and the gate says so
  // rather than picking a side.
  const printedSkips = summary.filter((l) => l.startsWith('SKIP ')).length
  const printedIncomplete = summary.filter((l) => l.startsWith('INCOMPLETE ')).length
  if (printedSkips !== skippedStages.length || printedIncomplete !== skippedInside.length) {
    console.error(`\nGATE BOOKKEEPING BROKEN: ${printedSkips} SKIP and ${printedIncomplete} INCOMPLETE lines printed but ` +
      `${skippedStages.length} and ${skippedInside.length} stages recorded. Refusing to report a verdict.`)
    process.exit(2)
  }

  const verdict = gateVerdict({
    stageCount: STAGES.length,
    failed,
    notRun: skippedStages,
    skippedInside,
    roundClose: ROUND_CLOSE,
  })
  console.log('\n' + verdict.lines.join('\n'))
  process.exit(verdict.exitCode)
}

if (IS_MAIN) runGate()
