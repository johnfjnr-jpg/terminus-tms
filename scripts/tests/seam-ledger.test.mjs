// ── THE SHELL SEAM'S LEDGER ─────────────────────────────────────────────
//
// Round 8 Phase 2. This was `testbed-coupling.test.mjs`, and its Direction A -
// every file that reads frontend/test-bed-detail.js - RETIRED WITH THAT FILE:
// with the vanilla deleted the claim is vacuous, and a ledger that can only
// pass is not a ledger.
//
// DIRECTION B SURVIVES because it is not about that file. Verification 50: a
// seam census runs in both directions, and the direction nobody looks at is
// what the NEW code reaches back for. Every member of the seam is disposed of
// here, and a member added without a reason fails.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// Comments stripped before matching, so prose describing the old unscoped
// query cannot satisfy or trip this check (Verification 39).
import { readCode } from '../lib/strip-comments.mjs'

const ROOT = new URL('../../', import.meta.url)

// ── DIRECTION B: WHAT THE REACT SURFACE REACHES BACK FOR ────────────────
//
// The direction Verification 50 says nobody looks at. Each of these is a
// C1-pattern seam: the shell owns the answer and a bundle cannot reach it.
const REACHES_BACK = {
  canEditFields: 'the ownership door, read at every edit attempt',
  showAnchor: 'R2 option B, ruled 2026-09-19: a score anchor is shown at the '
    + 'point of use through the estate\'s FLOATING popup, and the Test Bed '
    + 'scoring card is a CALLER of the mechanism the Opportunity already had. '
    + 'Verification 23\'s remedy for two rulings on one question is that one '
    + 'becomes a caller of the other, so the alternative was a second reserved '
    + 'region - measured at Phase 0 as 120px per row at 1240 against a 77px row '
    + 'head. The mechanism is frontend/anchor-popup.js, a classic script, and it '
    + 'crosses here rather than through `window` so the coupling is declared in '
    + 'one place and a later modularisation has one call site to change',
  hideAnchor: 'the same mechanism\'s hide, which carries the focus fallback: a '
    + 'FOCUSED anchor outlives a HOVERED one, so a pointer crossing a group '
    + 'while somebody is arrow-keying through it does not take their wording '
    + 'away and fail to give it back. The caller answers the only question the '
    + 'module cannot - which of MY controls counts as focused',
  dismissAnchor: 'R6, John\'s finding on the live Opportunity screen: selecting '
    + 'commits and CLEARS the popup, and at most one renders at a time. Fixed '
    + 'in the shared mechanism so both surfaces inherit it rather than each '
    + 'growing its own dismissal',
  createFromContact: 'the create-from-contact flow, which the shell has owned since '
    + 'Round 10: the duplicate-record check, the warning with a proceed, then the '
    + 'name dialogue with a server-suggested name behind a focus trap. The React '
    + 'contact view had two buttons that NAVIGATED TO A LIST and created nothing, '
    + 'so this is the shell\'s mechanism reused rather than a second one built '
    + 'beside it. Its own state (ntbContactId, ntbType, contactsCache) is module '
    + 'scope `let` in app.js and unreachable from a bundle, so the whole flow '
    + 'stays the shell\'s and only the entry point crosses',
  usesWorkflow: 'whether the pre-workflow approve control may be clicked',
  attemptTransition: 'the stage transition, which stays the shell\'s',
  openInlineBuyerContact: 'the shared inline contact creation behind a buyer role\'s '
    + '"+ New" (Round A Phase 3.2): create, link to the Account, qualify through the '
    + 'real transition, link in the role, reload. One modal for Test Bed and '
    + 'Opportunity, reused rather than rebuilt',
  takeTestBedLanding: 'the stage a transition asks the next load to land on',
  currentUserId: 'the viewer, for the door\'s own comparison',
  setViewOwner: 'the record owner this view loaded, which the door reads. Round 8 '
    + 'Phase 1: whoever loads a record says who owns it, so no swap can retire '
    + 'the writer out from under the door',
  currentUserEmail: 'the note author',
  detailLoaded: 'the view has painted and is not pending',
  navigate: 'opening the Opportunity a conversion created',
  staleWriteHtml: 'the shell\'s one renderer for the 409 sentence',
  confirmDiscard: 'the shared unsaved-changes dialogue',
  registerDirtySource: 'TQ_RESTORE G1: the shell\'s ONE leave guard, which navigate() and '
    + 'beforeunload ask. The registry lives in app.js beside the dialogue it opens, so '
    + 'the Commercials form, the Term quote tab and the assessment drafts are asked by '
    + 'one predicate rather than three',
  // TIDY_1 PM3 (John 2026-11-26): the Reference tab's method switch asks the
  // leave guard whether the pricing tab it is about to hide holds unsaved
  // edits, and, once the person accepts the dialogue, discards them through
  // that tab's own registered discard. The registry is the guard's; a second
  // dirty record kept by the switch would be a second reader of one fact.
  isSourceDirty: 'TIDY_1 PM3: one leave-guard source, asked before a method switch hides its tab',
  discardSource: 'TIDY_1 PM3: that source\'s own discard, once the person accepts the dialogue',
  requestChangeReason: 'the shared change-reason dialogue',
  getOppLoadedRevision: 'unused by this surface, declared by the seam',
  setContactReturnView: 'unused by this surface, declared by the seam',
  api: 'the shell\'s fetch wrapper, which owns the clock-skew retry',
}

test('every shell service the React tree consumes is in the ledger', () => {
  const svc = readFileSync(new URL('frontend-react/src/shell-services.ts', ROOT), 'utf8')
  const iface = svc.slice(svc.indexOf('export interface ShellServices {'),
    svc.indexOf('\n}\n', svc.indexOf('export interface ShellServices {')))
  const members = [...iface.matchAll(/^\s{2}([a-zA-Z][A-Za-z0-9_]*)\s*[(<:]/gm)].map((m) => m[1])

  assert.ok(members.length > 5, `only ${members.length} members parsed, so this is vacuous`)
  const undisposed = members.filter((m) => !(m in REACHES_BACK))
  assert.deepEqual(undisposed, [],
    'the React tree reaches back for these and the ledger does not say why: '
    + undisposed.join(', '))
})

test('and the shell really provides each one', () => {
  const app = readFileSync(new URL('frontend/app.js', ROOT), 'utf8')
  const html = readFileSync(new URL('frontend/index.html', ROOT), 'utf8')
  // Not every member is answered by app.js - some fall through to a default -
  // so this asserts the ones the Test Bed surface would BREAK without.
  const REQUIRED = ['canEditFields', 'detailLoaded', 'navigate', 'takeTestBedLanding']
  const missing = REQUIRED.filter((m) => !app.includes(m) && !html.includes(m))
  assert.deepEqual(missing, [],
    'the shell does not publish these: ' + missing.join(', '))
})

test('NO app.js top-level name collides with a bundle global', () => {
  // Round 7's defect: `async function loadTestBedDetail` in app.js is a
  // property of `window`, and app.js loads AFTER the bundle - so it silently
  // overwrote the React registration and every navigation reached its refusal.
  // Phase 0 measured the rename list as EMPTY; this asserts it stays that way
  // once the dead code is deleted, because a deletion can expose a name too.
  const main = readFileSync(new URL('frontend-react/src/main.tsx', ROOT), 'utf8')
  const published = new Set([...main.matchAll(/window\.([A-Za-z0-9_$]+)\s*=/g)].map((m) => m[1]))
  assert.ok(published.size >= 5, `only ${published.size} globals parsed from the bundle`)

  const app = readFileSync(new URL('frontend/app.js', ROOT), 'utf8')
  const clash = [...published].filter((n) =>
    new RegExp(`^(async )?function ${n}\\(|^(var|let|const) ${n}\\b`, 'm').test(app))
  assert.deepEqual(clash, [],
    'app.js declares these at top level and the bundle publishes them, so '
    + 'app.js - which loads second - overwrites the registration: ' + clash.join(', '))
})

test('app.js does not sweep a SHARED class document-wide, into React-owned DOM', () => {
  // THE DEFECT THIS EXISTS FOR, and it shipped.
  //
  // `closeContactCreateMenus` queried `.contact-create-dropdown` across the
  // WHOLE DOCUMENT. The contact detail screen's Create menu is React's and
  // wears that class because it wears the estate's declared treatment for the
  // control - which is correct, and is what Verification 7 asks for.
  //
  // So vanilla reached into a React subtree, added `hidden` to a menu React
  // had just opened and forced its trigger's aria-expanded back to false. The
  // detail screen's Create then did NOTHING on click while the list's kept
  // working. React does not re-render, because its own state still says open.
  //
  // A MECHANISM TEST CANNOT SEE THIS. The dialogue works, the route works, the
  // create works - from the list. Only a CLICK on the dead control shows it,
  // and only if the assertion is VISIBILITY rather than presence: the menu was
  // in the DOM throughout.
  const app = readCode(new URL('frontend/app.js', ROOT))

  // Every class the React tree styles its own menu with, derived from the
  // component rather than retyped, so this cannot rot when the class changes.
  const stage = readCode(new URL('frontend-react/src/contact/StageActions.tsx', ROOT))
  const reactOwned = [...stage.matchAll(/className="([^"]*contact-create[^"]*)"/g)]
    .flatMap((m) => m[1].split(/\s+/))
    .filter((c) => c.startsWith('contact-create'))
  assert.ok(reactOwned.length > 0,
    'no shared contact-create class found in StageActions, so this check is vacuous')

  const unscoped = []
  for (const cls of new Set(reactOwned)) {
    for (const m of app.matchAll(/querySelectorAll\(\s*'([^']+)'\s*\)/g)) {
      const sel = m[1]
      if (!sel.includes(cls)) continue
      // Scoped to the vanilla's OWN anchor is fine - that is its own markup.
      if (sel.includes('.contact-create-hover')) continue
      unscoped.push(`querySelectorAll('${sel}')`)
    }
  }
  assert.deepEqual(unscoped, [],
    'app.js sweeps a class React also renders, document-wide, so it reaches into '
    + 'React-owned DOM and silently undoes what React just did: ' + unscoped.join(', '))
})
