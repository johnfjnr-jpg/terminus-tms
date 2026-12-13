// ── Bootstrap ─────────────────────────────────────────────────────────────────
let supabaseClient = null
let currentSession = null

async function init() {
  const { supabaseUrl, supabaseAnonKey } = await fetch('/api/config').then(r => r.json())
  supabaseClient = supabase.createClient(supabaseUrl, supabaseAnonKey)

  // Round 10 Phase 4 item 3 (2026-08-19). This handler used to call
  // showApp(session) for EVERY session-bearing auth event, and showApp()
  // ends with navigate('leads'). Supabase refreshes the access token in
  // the background, so roughly once an hour a TOKEN_REFRESHED event threw
  // the user back to Leads from wherever they were, with no action of
  // their own. Reproduced directly in Phase 0: visibilitychange and window
  // focus produce no auth event and no navigation; a real refreshSession()
  // produces TOKEN_REFRESHED and moved the app to view-leads.
  //
  // It was REPORTED as "the New Contact dialogue's Save returns me to the
  // Leads page". Neither contact-creation dialogue navigates anywhere -
  // saveContact ends in closeNewLeadModal() + loadContactsData(), and
  // saveInlineBuyerContact reloads the originating record. A periodic
  // background event that steals the user's place is always attributed to
  // whatever they last did deliberately, because that is the only thing
  // they can see. Both save paths are deliberately untouched.
  //
  // Guarded on APP STATE, not on an event-name allowlist. Which events
  // supabase-js emits, and when, varies by version; "am I already inside
  // the app" is the question actually being asked and it cannot drift.
  // Entering the app still lands on Leads exactly as before.
  supabaseClient.auth.onAuthStateChange((_event, session) => {
    currentSession = session
    window.currentSession = session
    if (!session) { showAuth(); return }
    const alreadyInApp = !document.getElementById('app-shell').classList.contains('hidden')
    if (alreadyInApp) {
      // Refreshed credentials, same session, same place. Keep the header
      // truthful and change nothing else.
      document.getElementById('nav-email').textContent = session.user.email
      return
    }
    showApp(session)
  })

  const { data: { session: existing } } = await supabaseClient.auth.getSession()
  if (existing) {
    currentSession = existing
    window.currentSession = existing
    showApp(existing)
  } else {
    showAuth()
  }
}

init()

// ── Auth ──────────────────────────────────────────────────────────────────────
document.getElementById('btn-google-login').addEventListener('click', async () => {
  document.getElementById('auth-error').textContent = ''
  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin }
  })
  if (error) document.getElementById('auth-error').textContent = error.message
})

document.getElementById('btn-signout').addEventListener('click', async () => {
  await supabaseClient.auth.signOut()
})

// ── Navigation ────────────────────────────────────────────────────────────────
const ALL_VIEWS = ['leads', 'leads-legacy', 'contacts', 'contact-detail', 'accounts', 'account-detail', 'test-beds', 'test-bed-detail', 'opportunities', 'opportunity-detail', 'term-pricing', 'opportunity-approval', 'approvals']

function showAuth() {
  document.getElementById('view-auth').classList.remove('hidden')
  document.getElementById('app-shell').classList.add('hidden')
}

function showApp(session) {
  document.getElementById('view-auth').classList.add('hidden')
  document.getElementById('app-shell').classList.remove('hidden')
  document.getElementById('nav-email').textContent = session.user.email
  navigate('leads')
}

// ── Round 28 Phase 7: the unsaved-assessment guard ──────────────────────
//
// INTERACTION_STANDARDS.md Section 5, which is marked specification only and
// not yet implemented. This is NOT the system-wide dirty-state registry it
// specifies. It is that document's rule applied to the one place this round
// built a registry, using the shared #discard-confirm-modal that already
// exists and is already used by New Lead and Park.
//
// IT READS THE SAME SOURCE PHASE 5 DERIVES, oppAssessDirtyKeys(), and declares
// no flag of its own. A dirty flag beside a dirty set is a second source of
// truth that agrees today, which is the whole reason Phase 5 has no oppEdits.
//
// WARNS ONLY WHERE SOMETHING IS ACTUALLY LOST, which is a departure from
// Section 5's letter and is stated as one. Section 5 lists a nav-bar click as
// real navigation, because it was written for a page-wide registry where
// leaving the page discards. Here it does not: Phase 1 clears the draft maps
// on a RECORD CHANGE, so going to the Opportunities list and back to the same
// record still has the drafts. The two events that genuinely lose work are
// arriving at a DIFFERENT record, and unloading the tab. Warning about a
// discard that will not happen would make the dialog's own words false, and
// teaches people to dismiss it.
//
// ── ONE LEAVE GUARD, EVERY DIRTY SOURCE. TQ_RESTORE G1 to G3 (2026-11-25) ─
//
// The guard above was the assessment drafts' alone. It is now ONE REGISTRY
// that navigate() and beforeunload both ask: the assessment drafts (registered
// here, behaviour unchanged), the Commercials form and the Term quote tab
// (registered by the bundle, through shell-services' registerDirtySource). The
// same reasoning holds for all three, measured for the two pricing tabs in
// TQ_RESTORE Phase 0 P4: each keeps its edits across a tab switch, a method
// switch and a list view, and loses them on arriving at a DIFFERENT record
// (each is keyed by record) and on unloading. So those two, and only those,
// ask. The dialogue is the one that exists (G3).
//
// A source reports through its OWN function, asked at the moment of leaving,
// so nothing caches a dirty flag that a save or a remount could leave stale.
// Re-registering a name replaces it, and only the registration that is still
// current can remove itself: a remount registers the new form before React
// runs the old one's cleanup.
const dirtySources = new Map(), dirtyDiscards = new Map()
// TIDY_1 PM3 (John 2026-11-26): a source may also register how it DISCARDS
// its edits, so the method switch on the Reference tab can ask whether the
// pricing tab it is about to hide holds unsaved edits and, once the person
// accepts the one dialogue, really throw them away. Without the discard the
// dialogue's "Discard" would be false: the edits would come back with the tab.
window.tmsRegisterDirtySource = function (name, isDirty, discard) {
  dirtySources.set(name, isDirty)
  if (typeof discard === 'function') dirtyDiscards.set(name, discard)
  else dirtyDiscards.delete(name)
  return () => {
    if (dirtySources.get(name) === isDirty) { dirtySources.delete(name); dirtyDiscards.delete(name) }
  }
}
// One source, asked at the moment of asking. A throwing source reads clean,
// as in dirtySourceNames below.
window.tmsSourceDirty = function (name) {
  const isDirty = dirtySources.get(name)
  try { return !!isDirty?.() } catch { return false }
}
window.tmsDiscardSource = function (name) {
  const discard = dirtyDiscards.get(name)
  if (typeof discard === 'function') discard()
}
window.tmsRegisterDirtySource('assessment', () => oppAssessDirtyKeys().length > 0)

// The names of the sources holding unsaved edits now. A source whose function
// throws (an unmounted form) reads as CLEAN: a page that can never be left is
// worse than one that does not ask.
function dirtySourceNames() {
  const out = []
  for (const [name, isDirty] of dirtySources) {
    let dirty = false
    try { dirty = !!isDirty() } catch { dirty = false }
    if (dirty) out.push(name)
  }
  return out
}

function leaveDiscards(view, id) {
  if (!dirtySourceNames().length) return false
  // Same record is not a loss: nothing is cleared while the id is unchanged.
  if (view === 'opportunity-detail' && id === currentOppDetailId) return false
  // Any other view leaves the edits in place, invisible but intact.
  return view === 'opportunity-detail'
}
// Set only for the one navigation a person has just confirmed, so it does not
// ask twice: the pricing tabs discard by remounting for the new record, which
// happens AFTER this call, so their sources still read dirty at this moment.
let navigateConfirmed = false

// The views that render ONE record and therefore carry its identity in their
// markup. A list view holds no record state, so revealing it early shows an old
// list rather than a wrong record, and re-rendering it is the load.
const DETAIL_VIEWS = new Set([
  'opportunity-detail', 'test-bed-detail', 'contact-detail', 'account-detail', 'opportunity-approval',
])

// Cleared by whichever loader finishes, and by a single helper so a view that
// gains a loader later cannot be left permanently hidden by a flag nobody
// removes. Called unconditionally at the end of every detail load, including
// the failure paths: a record that could not be fetched must still show its
// error rather than the loading line for ever.
window.detailLoaded = function (view) {
  document.getElementById(`view-${view}`)?.classList.remove('is-loading')
}

// ── THE MISSING REGISTRATION IS VISIBLE, NOT A SILENT NO-OP ──────────────
//
// Migration Round 1, Phase 2. The approval navigation used to call
// `window.loadApprovalPage?.(id)`. The optional call is correct JavaScript and
// it was correct while the vanilla file defined that function unconditionally:
// the file either loaded or the page was broken in ways nobody could miss.
//
// THE MIGRATION CHANGED WHAT ABSENCE MEANS. The function is now registered by a
// BUILT BUNDLE, and a bundle can be absent for ordinary reasons: a clean
// checkout with no build, a failed build, a wrong path, a `git clean`. Measured
// in Phase 1: the server starts, serves / at 200, answers 404 for the bundle,
// and `?.()` then does NOTHING AT ALL. The nav highlights the view, the
// previous screen stays on display, and no error appears anywhere.
//
// `?.` is the operator that turns a missing dependency into silence, and this
// is the one call site where the dependency is a separate build artefact.
//
// The server logs the same condition at startup. That covers the operator; this
// covers the PERSON, who is not reading the server log.
// ── canEditFields: THE OWNERSHIP DOOR THE REACT TREE ASKS ────────────────
//
// Migration Round 2, ruled at the Phase 0 close. MEASURED first, both halves:
// openAcctField carries no ownership check beyond a reentrancy guard, and
// `is-not-mine` is set on view-test-bed-detail and view-opportunity-detail and
// NEVER on view-account-detail. So Accounts are editable by any user who can
// see them, and that is now a deliberate ruling rather than an unexamined
// default, revisitable if account content becomes commercially sensitive.
//
// TRUE FOR account-detail, FALSE FOR ANYTHING NOT YET RULED, and the asymmetry
// is the point. A global `() => true` would be a claim about EVERY surface,
// including the two that do have doors and which Round 3 migrates. An unwired
// guard fails closed by the seam's own default; a wrongly-wired one fails OPEN,
// which is worse. One line per surface as each is ruled.
// ── THE VIEW OWNER REGISTER, Round 8 Phase 1 ────────────────────────────
//
// WHOEVER LOADS A RECORD SAYS WHO OWNS IT. One writer per view, and the door
// compares against the session through the shared derivation.
//
// This replaces reading `is-not-mine`. Round 7's swap retired the load path
// that WROTE that class while CAN_EDIT_BY_VIEW still read it, so the door
// stayed open on somebody else's record with the banner correctly shown - a
// silent, security-shaped failure. A register cannot fail that way: a view
// that never reports an owner reads as unowned, which fails OPEN at the door
// and CLOSED at the database, exactly as an unowned record should.
//
// Cleared on navigation, so a view can never answer with the previous
// record's owner.
// The register itself lives in src/lib/ownership.js so it can be tested
// outside a browser - an injection that stopped it overwriting came back
// silent because nothing here could reach it. index.html publishes the factory.
let VIEW_OWNERS = null
const viewOwners = () => {
  if (!VIEW_OWNERS && typeof window.createViewOwners === 'function') {
    VIEW_OWNERS = window.createViewOwners()
  }
  return VIEW_OWNERS
}
window.setViewOwner = function (view, ownerId) { viewOwners()?.set(view, ownerId) }
window.clearViewOwner = function (view) { viewOwners()?.clear(view) }

// ── THE DOOR, ONE DERIVATION FOR EVERY VIEW ─────────────────────────────
//
// `canEditRecord` is published by index.html's module block from
// src/lib/ownership.js, which the React tree imports directly - ONE definition
// of who may edit a record. The fallback is `() => true` for the window before
// that module lands, which is the same failing-open the absent-id cases take.
function ownedByMe(view) {
  const reg = viewOwners()
  const me = currentSession?.user?.id ?? null
  return reg ? reg.canEdit(view, me) : true
}

// ── WHICH VIEWS HAVE A DOOR ─────────────────────────────────────────────
//
// ~~TRUE FOR account-detail and contact-detail~~, and the asymmetry is still
// the point: Phase 0 of Rounds 2 and 6 measured NO ownership read on either
// surface, so inventing one would be the migration adding behaviour. They are
// open by ruling, not by omission.
//
// ── SUPERSEDED FOR contact-detail, 2026-09-11, Leads round A5 ───────────
//
// John ruled that the door must reach EVERY write on the Lead view - fields,
// Qualify, Nurture, Add Note, the follow-up task - on an unowned lead. The
// reasoning above was correct when written and rests on a premise A5 replaces:
// the migration was not to ADD behaviour the vanilla lacked, and A5 is a
// deliberate decision to add it.
//
// The superseded wording is struck rather than deleted, per Verification 23: a
// later reader must be able to see that a premise was replaced rather than
// find two rules disagreeing.
//
// ACCOUNT-DETAIL IS UNCHANGED and stays open by that same ruling. A5 named the
// Lead view, and widening it to Account on the strength of a shared sentence
// would be exactly the inference this estate keeps being caught by.
//
// The Test Bed and the Opportunity are doored, and both now answer from the
// record. Neither reads a class, so no swap can reopen either by retiring a
// writer - the property this whole change exists for.
const CAN_EDIT_BY_VIEW = {
  'account-detail': () => true,
  'contact-detail': () => ownedByMe('contact-detail'),   // A5, was `true`
  'test-bed-detail': () => ownedByMe('test-bed-detail'),
  'opportunity-detail': () => ownedByMe('opportunity-detail'),
}
window.canEditFields = function () {
  const view = [...document.querySelectorAll('.wrap:not(.hidden)')]
    .map((el) => el.id?.replace(/^view-/, ''))
    .find((v) => v && v in CAN_EDIT_BY_VIEW)
  return view ? CAN_EDIT_BY_VIEW[view]() : false
}

// ── THE MISSING REGISTRATION IS VISIBLE, NOT A ReferenceError ────────────
//
// This called `loadAccountDetail(id)` BARE - not even an optional call - so
// with the vanilla file unloaded and the bundle absent it would throw a
// ReferenceError out of navigate() and take the whole navigation with it.
// Same reasoning as the approval view's guard: the dependency is now a built
// artefact, and a build artefact can be absent for ordinary reasons.
// ── THE CONTACT VIEW'S GUARDED ENTRY. Round 6 Phase 2 ────────────────────
//
// Same shape and same reason as loadAccountDetailOrSayWhyNot below: a missing
// registration is VISIBLE and specific, not a ReferenceError in the console
// and a blank panel. It says the fault is a build or deployment one, because
// that is the only way this branch is reached.
// ── THE TEST BED VIEW'S GUARDED ENTRY. Round 7 Phase 2e ──────────────────
//
// Same shape and same reason as the Contact and Account entries: a missing
// registration is VISIBLE and specific, not a ReferenceError in the console and
// a blank panel. It says the fault is a build or deployment one, because that
// is the only way this branch is reached.
function loadTestBedDetailOrSayWhyNot(id) {
  if (typeof window.loadTestBedDetail === 'function') { window.loadTestBedDetail(id); return }

  const container = document.getElementById('view-test-bed-detail')
  if (container) {
    container.innerHTML = ''
    const p = document.createElement('p')
    p.className = 'msg-error'
    p.id = 'tb-missing-bundle'
    p.textContent = 'The Test Bed view did not load. Its script is not on the page, '
      + 'so this is a build or deployment fault rather than anything wrong with the record.'
    container.appendChild(p)
  }
  window.detailLoaded('test-bed-detail')
}

// ── C1: THE LANDING STAGE IS READ THROUGH A GUARDED ACCESSOR ─────────────
//
// `tbLandOnStageAfterLoad` is a `let` at the top level of this classic script,
// so a bundle cannot read the name at all - the same shape as `cdReturnView`
// before the Contact swap. TRANSITION_LANDING remains its ONE writer; this is
// the one reader, and it CLEARS on read so a later unrelated load cannot
// inherit it. That clearing is the vanilla's own R5 behaviour, moved rather
// than reimplemented.
// ── RESTORED, Round 8 Phase 3. FOUND BY THE LIVE WALK ───────────────────
//
// Phase 2 deleted this `let` with the dead Test Bed view code, and Phase 0's
// per-name deletion had reported it dead - correctly, as far as the suite could
// see. TWO LIVE CALLERS SURVIVED IT: `TRANSITION_LANDING.test_bed.land` writes
// it, and `takeTestBedLanding` below - the C1 seam the React view reads - takes
// it. Neither is exercised by any test, so every stage was green and the browser
// threw `tbLandOnStageAfterLoad is not defined` on the first Test Bed open.
//
// Exactly the risk Phase 2's report named and could not close: 953 lines were
// dead TO THE SUITE, and the suite does not open the app.
let tbLandOnStageAfterLoad = null

window.takeTestBedLanding = function () {
  const stage = tbLandOnStageAfterLoad
  tbLandOnStageAfterLoad = null
  return stage
}

function loadContactDetailOrSayWhyNot(id) {
  if (typeof window.loadContactDetail === 'function') { window.loadContactDetail(id); return }

  const container = document.getElementById('view-contact-detail')
  if (container) {
    container.innerHTML = ''
    const p = document.createElement('p')
    p.className = 'msg-error'
    p.id = 'cd-missing-bundle'
    p.textContent = 'The Contact view did not load. Its script is not on the page, '
      + 'so this is a build or deployment fault rather than anything wrong with the record. '
      + 'Reload; if it persists the frontend bundle is missing and needs rebuilding.'
    container.appendChild(p)
  }
  window.detailLoaded('contact-detail')
}

function loadAccountDetailOrSayWhyNot(id) {
  if (typeof window.loadAccountDetail === 'function') { window.loadAccountDetail(id); return }

  const container = document.getElementById('view-account-detail')
  if (container) {
    container.innerHTML = ''
    const p = document.createElement('p')
    p.className = 'msg-error'
    p.id = 'acct-missing-bundle'
    p.textContent = 'The Account view did not load. Its script is not on the page, '
      + 'so this is a build or deployment fault rather than anything wrong with the record. '
      + 'Reload; if it persists the frontend bundle is missing and needs rebuilding.'
    container.appendChild(p)
  }
  window.detailLoaded?.('account-detail')
}

function loadApprovalPageOrSayWhyNot(id) {
  if (typeof window.loadApprovalPage === 'function') { window.loadApprovalPage(id); return }

  const container = document.getElementById('view-opportunity-approval')
  if (container) {
    container.innerHTML = ''
    const p = document.createElement('p')
    p.className = 'msg-error'
    p.id = 'appr-missing-bundle'
    p.textContent = 'The approval view did not load. Its script is not on the page, '
      + 'so this is a build or deployment fault rather than anything wrong with the deal. '
      + 'Reload; if it persists the frontend bundle is missing and needs rebuilding.'
    container.appendChild(p)
  }
  // The view still stops hiding its body. Round 41 item K applies to this path
  // exactly as it applies to the ones inside the view.
  window.detailLoaded?.('opportunity-approval')
}

function navigate(view, id) {
  // The guard runs BEFORE anything is hidden or loaded, so Keep editing
  // returns to a screen that never moved.
  if (!navigateConfirmed && leaveDiscards(view, id)) {
    openDiscardConfirm(() => {
      for (const k of oppAssessDirtyKeys()) {
        delete oppAssessDraft[k]; delete oppAssessReason[k]; delete oppAssessAnswer[k]
      }
      navigateConfirmed = true
      try { navigate(view, id) } finally { navigateConfirmed = false }
    })
    return
  }
  ALL_VIEWS.forEach(v => document.getElementById(`view-${v}`)?.classList.add('hidden'))
  document.querySelectorAll('.nav-link').forEach(el => el.classList.remove('active'))

  // ── NO STALE RECORD ON SCREEN WHILE THE NEXT ONE LOADS. Round 41 item K ─
  //
  // Selecting a record from the list revealed the detail view immediately, still
  // holding the PREVIOUS record's rendered content, and the loader then
  // overwrote it a fetch later. What a person saw was the last record's stage,
  // name and figures under the new record's heading, for as long as the request
  // took.
  //
  // It is not a race the loader can win. The reveal is synchronous and the data
  // is not, so the only correct state between them is "nothing yet".
  //
  // MARKED, NOT WIPED. Emptying the containers would destroy the elements every
  // renderer holds ids to, and rebuilding them is the load itself. `is-loading`
  // hides the stale body in CSS and shows one line saying so; the loaders clear
  // it when the record they fetched is the record on screen.
  //
  // ONE PLACE, in navigate, because arriving is the only moment stale content
  // can be revealed. A save refreshing the record you are already looking at
  // does not come through here, and must not flash.
  const target = document.getElementById(`view-${view}`)
  if (target && DETAIL_VIEWS.has(view)) target.classList.add('is-loading')

  target?.classList.remove('hidden')
  document.querySelector(`.nav-link[data-view="${view}"]`)?.classList.add('active')

  if (view === 'approvals') loadApprovalsQueue()
  // TERM_PRICING Phase 3: registered by the React bundle (main.tsx).
  else if (view === 'term-pricing') window.loadTermPricing?.()
  else if (view === 'leads') loadContactsData()
  else if (view === 'leads-legacy') loadLegacyLeads()
  else if (view === 'contacts') loadContactsData()
  else if (view === 'contact-detail' && id) loadContactDetailOrSayWhyNot(id)
  else if (view === 'accounts') loadAccountsList()
  else if (view === 'account-detail' && id) loadAccountDetailOrSayWhyNot(id)
  else if (view === 'test-beds') loadTestBeds()
  else if (view === 'opportunities') loadOpportunities()
  else if (view === 'test-bed-detail' && id) {
    // The ONE genuine arrival. Everything else that calls loadTestBedDetail
    // is a save refreshing the record the user is already looking at.
    tbFreshNavigation = true
    tbUserPickedTab = false
    loadTestBedDetailOrSayWhyNot(id)
  }
  else if (view === 'opportunity-approval' && id) loadApprovalPageOrSayWhyNot(id)
  else if (view === 'opportunity-detail' && id) {
    // Arriving at a record: the default-to-Reference is wanted.
    oppUserPickedTab = false
    oppArrivalPending = true
    loadOpportunityDetail(id)
  }
}

document.querySelectorAll('.nav-link').forEach(el => {
  el.addEventListener('click', () => navigate(el.dataset.view))
})
document.getElementById('btn-back-opps').addEventListener('click', () => navigate('opportunities'))
document.getElementById('btn-back-testbeds').addEventListener('click', () => navigate('test-beds'))
// ── C1: THE BACK BUTTON ASKS, RATHER THAN READING A LEXICAL NAME ─────────
//
// This read `cdReturnView`, a `let` at the top level of contact-detail.js.
// Classic scripts share one global lexical scope, so the read worked - and it
// could never have worked from a bundle, because `let` never reaches `window`.
// Migration Round 2's rule: not a coupling to carry over, a coupling that was
// never possible.
//
// The React view owns the answer now and pushes it through the seam. This asks
// through a guarded accessor, defaulting to 'leads' - the value the vanilla
// initialised to, and the safe one, because leads is where an unqualified
// contact came from and an unqualified contact is what a record with no status
// is. A bundle that has never mounted a Contact leaves this working.
document.getElementById('btn-back-contact-detail').addEventListener('click', () => {
  // ── THE VANILLA FALLBACK RETIRED, Round 8 Phase 2 ────────────────────
  //
  // This read `cdReturnView` too - the vanilla's own lexical, which app.js
  // could reach because classic scripts share one scope. `contact-detail.js`
  // is DELETED, so that binding can never exist and the branch was permanently
  // dead. It retires with its file.
  //
  // THE SEAM MEMBER ITSELF STAYS, and the brief's expectation that it would
  // retire is the one place Phase 2 departs from instruction. Measured by
  // deletion: removing `setContactReturnView` fails two ContactView tests. It
  // REPLACED the lexical read rather than depending on it - the React view
  // owns the answer and pushes it here - so it outlives the file it was built
  // to work around.
  //
  // `'leads'` is still the default, and it is the safe one: leads is where an
  // unqualified contact came from, and a contact with no status is unqualified.
  const fromSeam = typeof window.contactReturnView === 'function' ? window.contactReturnView() : null
  const view = fromSeam ?? 'leads'
  navigate(view === 'contacts' ? 'contacts' : 'leads')
})

// ── Tab strips ────────────────────────────────────────────────────────────────
//
// ONE component, three consumers: Opportunity's detail strip, Test Bed's
// detail strip, and the sub-tab strip Phase 2 puts inside a panel.
//
// Round 16 Phase 1, and the reason it generalises rather than adding a third
// implementation: there were already TWO. switchOppTab and switchTbTab were
// near-identical functions, each wired to a hardcoded container id, each
// reading buttons from static HTML, neither taking a list of panes. A
// standalone sub-tab strip would have made three and Round 17's per-unit
// strip four. That is the shape Round 10 Phase 0A had to collapse after the
// click-to-edit reveal had drifted four ways, and collapsing costs more each
// round it is deferred.
//
// ARIA lives here so all three strips get it at once. Before this there was
// no role="tablist", no role="tab", no aria-selected and no arrow-key
// handling anywhere in the application. Building it into the sub-strip alone
// would have left the one conformant strip nested inside two non-conformant
// parents.
//
// Keyboard follows the APG Tabs pattern: Left/Right move between tabs,
// Home/End jump to the ends, and a roving tabindex keeps exactly one tab in
// the page's tab sequence. LEFT AND RIGHT DELIBERATELY, not up and down:
// Phase 4 gives up and down to field navigation, so the two never contend for
// the same key. The handler is bound to the tab buttons, never to a pane, so
// a field inside a pane cannot have its keys intercepted by the strip.
//
// `activate` is a hook, not a fixed behaviour: Test Bed's stage tabs all share
// one physical panel and need a load call, Opportunity's map one-to-one.
window.createTabStrip = function ({ strip, keyAttr, dataAttr, tabs, tabClass, panes, panelFor, activate, label }) {
  const stripEl = typeof strip === 'string' ? document.getElementById(strip) : strip
  if (!stripEl) return null
  // Two ways in, one code path after this. The two detail strips ADOPT
  // buttons that already exist as static HTML; a sub-tab strip has no static
  // markup and passes `tabs` to have them generated. Everything below -
  // selection, ARIA, keyboard, the roving tabindex - is identical either way,
  // which is the whole point of generalising rather than writing a third one.
  if (tabs) {
    stripEl.innerHTML = tabs.map((t, i) =>
      `<button type="button" class="detail-tab${tabClass ? ' ' + tabClass : ''}${i === 0 ? ' active' : ''}" data-${dataAttr}="${escHtml(t.key)}">${escHtml(t.label)}</button>`
    ).join('')
  }
  const buttons = () => [...stripEl.querySelectorAll('.detail-tab')]
  const keyOf = btn => btn.dataset[keyAttr]

  stripEl.setAttribute('role', 'tablist')
  if (label) stripEl.setAttribute('aria-label', label)

  // Named and exposed as adopt() below, because a strip can gain buttons
  // AFTER construction. Opportunity's stage tabs are generated per record
  // from stage_definitions, long after this factory ran, and without this
  // they would carry the class and the click handling (both live queries)
  // but none of the ARIA a screen reader needs.
  const wireButtons = () => buttons().forEach(btn => {
    const key = keyOf(btn)
    btn.setAttribute('role', 'tab')
    if (!btn.id) btn.id = `${stripEl.id}-tab-${key.replace(/[^a-zA-Z0-9_-]/g, '-')}`
    const pane = panelFor(key)
    // aria-controls only when the pane really exists and carries an id.
    // Pointing it at nothing is worse than omitting it: a screen reader
    // announces a relationship that does not resolve.
    if (pane && pane.id) {
      btn.setAttribute('aria-controls', pane.id)
      pane.setAttribute('role', 'tabpanel')
      if (!pane.hasAttribute('tabindex')) pane.setAttribute('tabindex', '0')
      // aria-labelledby is NOT set here. Test Bed's eight stage tabs all
      // control the one shared #tb-tab-stage-detail panel, so setting it per
      // button in this loop leaves the panel labelled by whichever stage tab
      // happened to be last. It is set in select(), to the tab actually open.
    }
  })
  wireButtons()

  function select(key, { focusTab = false } = {}) {
    const btns = buttons()
    btns.forEach(b => {
      const on = keyOf(b) === key
      b.classList.toggle('active', on)
      b.setAttribute('aria-selected', on ? 'true' : 'false')
      // Roving tabindex: exactly one tab is in the page's tab sequence, so
      // Tab moves THROUGH the strip rather than into every tab in turn.
      // These are <button> elements and stay Enter/Space-activatable.
      b.tabIndex = on ? 0 : -1
    })
    panes().forEach(p => p.classList.add('hidden'))
    if (activate) activate(key)
    else { const pane = panelFor(key); if (pane) pane.classList.remove('hidden') }
    // Labelled by the tab that is actually open, for the shared-panel case
    // above. Set after activate(), which is what reveals the pane.
    const openPane = panelFor(key)
    const openBtn = btns.find(b => keyOf(b) === key)
    if (openPane && openBtn?.id) openPane.setAttribute('aria-labelledby', openBtn.id)
    if (focusTab) openBtn?.focus()
  }

  stripEl.addEventListener('click', e => {
    const btn = e.target.closest('.detail-tab')
    if (btn && stripEl.contains(btn)) select(keyOf(btn))
  })

  stripEl.addEventListener('keydown', e => {
    const btn = e.target.closest('.detail-tab')
    if (!btn || !stripEl.contains(btn)) return
    // TIDY_1 PM2: a hidden tab is not a stop. The Opportunity shows only its
    // active pricing tab, so the arrows walk the SHOWN tabs; a strip that
    // hides nothing walks every tab exactly as before.
    const btns = buttons().filter((b) => !b.hidden)
    const i = btns.indexOf(btn)
    let next = null
    if (e.key === 'ArrowRight') next = btns[(i + 1) % btns.length]
    else if (e.key === 'ArrowLeft') next = btns[(i - 1 + btns.length) % btns.length]
    else if (e.key === 'Home') next = btns[0]
    else if (e.key === 'End') next = btns[btns.length - 1]
    else return
    e.preventDefault()
    select(keyOf(next), { focusTab: true })
  })

  // Initial ARIA state, applied at construction rather than waiting for the
  // first switch. Without this a strip nobody has clicked yet carries
  // role="tab" and aria-controls but no aria-selected at all, which was the
  // live state of the Opportunity strip on a freshly opened record: the
  // .active class said one thing and assistive technology was told nothing.
  // The initial key comes from whichever button already carries .active in
  // the static markup, so this reads the existing state rather than imposing
  // a default on it.
  const initial = buttons().find(b => b.classList.contains('active')) ?? buttons()[0]
  if (initial) {
    buttons().forEach(b => {
      const on = b === initial
      b.setAttribute('aria-selected', on ? 'true' : 'false')
      b.tabIndex = on ? 0 : -1
    })
    const pane = panelFor(keyOf(initial))
    if (pane && initial.id) pane.setAttribute('aria-labelledby', initial.id)
  }

  // ── current() SURVIVES HAVING NO SELECTION. Round 41 walk item D ────────
  //
  // It read `keyOf(buttons().find(...))`, and keyOf is `btn => btn.dataset[k]`,
  // so with no active button it threw a TypeError on `undefined.dataset`.
  //
  // Architecture 8, and an unusually clean instance: correct for every caller
  // that existed, because all of them asked while a tab was selected. Item D's
  // fix is the first caller to ask "is anything selected" - the one question the
  // function could not answer, because the state it reports is the state it
  // crashed in.
  //
  // Fixed here rather than in keyOf: keyOf's other callers pass a real button
  // and making it tolerant would hide a genuinely missing one.
  return {
    select,
    adopt: wireButtons,
    current: () => { const b = buttons().find(x => x.classList.contains('active')); return b ? keyOf(b) : undefined },
  }
}

// The sub-tab consumer. Builds the strip and its panes into a mount point and
// returns the pane elements for the caller to fill, so a consumer never has
// to know how selection, ARIA or the keyboard work.
//
// SUBORDINATION, chosen rather than defaulted (Round 16 Phase 1). Two rows of
// tabs with no hierarchy between them is a real usability problem, and the
// parent strip is already sticky as of Round 13 Phase 5. The sub-strip is
// made visibly lesser on three axes at once rather than one, because a single
// difference reads as a variant and three read as a level:
//
//   1. smaller, 10px against the parent's 11px
//   2. sentence case, where the parent is uppercase - uppercase mono reads as
//      page chrome, sentence case reads as content, which is the hierarchy
//   3. no rule across the container, where .detail-tabs draws a full-width
//      1px hairline, and a 1px active underline against the parent's 2px
//
// Reported and looked at rather than asserted, per Verification 4: whether
// one strip reads as subordinate to another is exactly the kind of claim no
// assertion can make.
//
// PANE CLASS. Deliberately .sub-tab-panel, NOT .detail-tab-panel. The parent
// strips sweep .detail-tab-panel to hide panes, and Opportunity's sweep was
// document-wide until this phase scoped it, so a sub-pane reusing that class
// would have been hidden by its own parent. Architecture rule 8.
//
// SELECTION IS NOT RECORD STATE, and does not persist across records. It is
// reset on every mount, which happens per record render. Round 12 Phase 8
// kept the Sensors toggle across records on the reasoning that it is a
// display preference about how much detail the user wants; this is a
// different thing, a position within one record's content, and carrying pane
// 3 over to a record whose pane 3 is empty would be surprising. Stated as a
// decision rather than inherited from the toggle's.
// Round 18 Phase 2: `onSelect` forwards the strip's own selection outward.
//
// createTabStrip has always exposed `current()`, and this function has always
// returned the strip, so a consumer could ASK which tab is open. What no
// consumer could do is find out that it had CHANGED, because nothing here
// passed createTabStrip an `activate` callback and so nothing re-ran on a
// switch. That is the whole gap behind the unit correction control reading a
// different type from the table beside it.
//
// The default pane reveal is reproduced inside `activate` rather than dropped:
// createTabStrip runs `activate(key)` INSTEAD of its own reveal, not before
// it, so a consumer that forgets this would hide every pane and show none.
// With no `onSelect` passed the behaviour is byte-identical to before.
window.createSubTabs = function ({ mount, tabs, label, adopt, onSelect }) {
  const mountEl = typeof mount === 'string' ? document.getElementById(mount) : mount
  if (!mountEl) return null
  // ADOPTED, not rebuilt. Each block is an existing DOM node that gets MOVED
  // into its pane by appendChild, which detaches it from wherever it was.
  // That is the relocation guarantee: a move cannot leave a copy behind, so
  // "exactly one instance, and zero in the old position" is structural rather
  // than something the render has to remember to do. It also keeps every id,
  // every attached listener and every inline handler on those blocks intact,
  // so nothing that reads or writes them needs to know this happened.
  //
  // Captured BEFORE the innerHTML below, because the blocks start life inside
  // this mount: setting innerHTML detaches them, and a reference taken first
  // still points at a live node with its subtree and listeners.
  const adopted = {}
  if (adopt) for (const [key, ref] of Object.entries(adopt)) {
    const el = typeof ref === 'string' ? document.getElementById(ref) : ref
    if (el) { el.remove(); adopted[key] = el }
  }
  mountEl.innerHTML =
    `<div class="sub-tabs" id="${mountEl.id}-strip"></div>` +
    `<div class="sub-tab-panes">` +
    tabs.map((t, i) => `<div class="sub-tab-panel${i === 0 ? '' : ' hidden'}" id="${mountEl.id}-pane-${t.key}"></div>`).join('') +
    `</div>`
  const strip = window.createTabStrip({
    strip: `${mountEl.id}-strip`,
    keyAttr: 'subTab',
    dataAttr: 'sub-tab',
    tabClass: 'sub-tab',
    tabs,
    label,
    panes: () => [...mountEl.querySelectorAll('.sub-tab-panel')],
    panelFor: key => document.getElementById(`${mountEl.id}-pane-${key}`),
    activate: key => {
      const pane = document.getElementById(`${mountEl.id}-pane-${key}`)
      if (pane) pane.classList.remove('hidden')
      if (onSelect) onSelect(key)
    },
  })
  const panes = {}
  for (const t of tabs) {
    panes[t.key] = document.getElementById(`${mountEl.id}-pane-${t.key}`)
    if (adopted[t.key]) panes[t.key].appendChild(adopted[t.key])
  }
  strip.select(tabs[0].key)
  return { strip, panes }
}

// Opportunity detail tabs (Commercials / Documents / Stage & Approvals) -
// wired once, the tab bar is static HTML present for the life of the page,
// not regenerated per opportunity, so this must not run again per-opportunity
// or listeners would stack.
//
// The pane sweep is scoped to #view-opportunity-detail. It used to be a bare
// document.querySelectorAll('.detail-tab-panel'), which also hid Test Bed's
// four panels. Harmless while one detail view is on screen at a time, and
// wrong the moment anything else uses that class - which a sub-tab pane
// would have. Architecture rule 8.
const oppTabStrip = window.createTabStrip({
  strip: 'opp-detail-tabs',
  keyAttr: 'oppTab',
  label: 'Opportunity sections',
  panes: () => [...document.querySelectorAll('#view-opportunity-detail .detail-tab-panel')],
  panelFor: key => document.getElementById(`opp-tab-${key}`),
  // Round 29 Phase 3. The advance control is gated on the OPEN TAB now, and
  // the tab changes with no re-render, so it is refreshed here. Test Bed does
  // the same from its own activate (app.js:969).
  //
  // THE DEFAULT REVEAL IS REPRODUCED, NOT DROPPED. createTabStrip runs
  // activate(key) INSTEAD of its own reveal, not before it, so a consumer that
  // forgets this hides every pane and shows none. That warning is written at
  // app.js:339 and this is the second consumer to meet it.
  activate: key => {
    const pane = document.getElementById(`opp-tab-${key}`)
    if (pane) pane.classList.remove('hidden')
    refreshOppNextStageButton()
  },
})
// opts is forwarded rather than dropped. select() accepts { focusTab }, and a
// wrapper that takes one argument silently discards a second: the call site
// reads as though it passed something and the definition never named it. That
// is Architecture rule 9 in miniature, one line wide.
function switchOppTab(tab, opts) { oppTabStrip.select(tab, opts) }

// ── Opportunity stage tabs, Round 21 Phase 2 ────────────────────────────
//
// One tab per working stage, generated from stage_definitions rather than
// written into index.html. Test Bed's eight are static markup that happens
// to match the database, kept in step by hand: Round 20 renamed every
// Opportunity stage, and a hardcoded strip would have gone silently wrong.
//
// WHICH STAGES GET A TAB, expressed as a property rather than a name list:
// every stage EXCEPT those marked reachable_from_any_stage. Closed Lost
// carries that flag, and a stage reachable from anywhere is not a step in a
// sequence, so it has no tab. It has no criteria and no approvals either,
// so its tab would be permanently empty. The chevron already shows it, and
// the control for losing a deal arrives in Phase 7.
//
// Closed Won is terminal but NOT reachable-from-anywhere: it is entered
// from Negotiating like any other forward move, so it keeps its tab.
// The key is SANITISED, and that is not cosmetic.
//
// It becomes part of several element ids, and an id containing a space works
// with getElementById and breaks silently in any CSS selector:
// querySelector('#opp-stage-criteria-stage-Solution Alignment') parses as
// "#opp-stage-criteria-stage-Solution" with a descendant "Alignment" and
// matches nothing, with no error. Four of the six Opportunity stages are two
// words, so the fault would have been latent in two thirds of the panels and
// invisible until something used a selector rather than an id lookup.
//
// Found in Phase 7 by a verification probe doing exactly that. createTabStrip
// already sanitises the same way when it builds button ids, which is where
// the pattern comes from.
//
// The real stage name is never derived back from this: every generated
// element carries data-opp-stage-tab or data-opp-stage-panel with the
// unsanitised name, so two stages that sanitised to the same key would still
// be distinguishable, and none of the seven do.
function oppStageTabKey(stageName) {
  return `stage-${String(stageName).replace(/[^a-zA-Z0-9_-]+/g, '-')}`
}

function renderOppStageTabs(stages, currentStage) {
  const strip = document.getElementById('opp-detail-tabs')
  const host = document.getElementById('view-opportunity-detail')
  if (!strip || !host) return

  // ── CAPTURED BEFORE THE REBUILD, AND THE POSITION IS THE FIX ────────────
  //
  // Round 41, X1. This line must sit ABOVE the two removals below, and the
  // first attempt at this correction put it at the BOTTOM of the function -
  // after the rebuild it exists to survive. It read undefined every time and
  // behaved identically to the version it was replacing.
  //
  // Caught by the widened probe still failing all four cases with the "fix"
  // applied, which is the argument for writing the probe first: an unchanged
  // failure after a change that looks correct is evidence the change never
  // reached the code path. Architecture 9's diagnostic signature, and it fired
  // against the person who wrote that sentence into this file.
  const selectedBeforeRebuild = oppTabStrip.current()

  const stageTabs = (stages ?? []).filter(s => !s.reachable_from_any_stage)

  // ── R4/R7: RECONCILE, DO NOT TEAR DOWN AND REFILL ──────────────────────
  //
  // This removed and recreated every stage tab and panel on every render. A
  // recreated panel is an EMPTY panel, and the criteria arrive one round trip
  // later, so the exit criteria vanished and came back on every poll tick that
  // detected a change. Measured before the fix, sampling every 40ms across a
  // tick: the panel's content went 207 characters -> 0 -> 207 while the panel
  // COUNT never dropped, which is why it read as a flicker rather than as a
  // missing panel.
  //
  // The rebuild exists for a real reason - switching between records with
  // different stage lists would otherwise accumulate tabs from both - so it is
  // kept and made CONDITIONAL rather than removed. The signature is the thing
  // the rebuild actually depends on: the stage names in order, and each one's
  // terminal flag, because a terminal stage gets a different panel body.
  //
  // WHAT THIS DELIBERATELY DOES NOT TOUCH on the reconcile path: the selection.
  // X1's restore below exists because a rebuild steals the open tab; nothing is
  // rebuilt here, so there is nothing to restore and the tab simply stays. The
  // record's own stage moving is handled by oppLandOnTabAfterLoad in
  // renderOppDetail, which is read after this function either way.
  const signature = stageTabs.map((s) => `${s.stage_name}|${s.is_terminal ? 1 : 0}`).join('\n')
  const existing = [...strip.querySelectorAll('.detail-tab[data-opp-stage-tab]')]
  if (host.dataset.oppStageSignature === signature && existing.length === stageTabs.length) {
    wireOppNextStageButton(currentStage, stages)
    // ── THE DOT IS A FUNCTION OF THE STAGE, NOT OF THE STAGE LIST ───────
    //
    // Round 41, W3, 2026-09-03, and it is a defect this session's own
    // reconcile introduced. The signature above is the stage LIST, which is
    // identical for every opportunity, so moving between records always takes
    // this path - and it returned before the current-stage dot was re-marked.
    // The dot therefore kept pointing at the PREVIOUSLY VIEWED record's stage.
    //
    // Measured: open a Qualification record, then a Proposal record, and the
    // dot still sits on Qualification. The walk saw the mirror image, a
    // Qualification record showing the dot on Proposal, and read it as the
    // record having come in at the wrong stage.
    //
    // The comment below says this path deliberately does not touch the
    // SELECTION, and that is still right. A dot is not a selection: it is the
    // record's own stage, and the record changed.
    markOppCurrentStageTab(currentStage)
    return
  }
  host.dataset.oppStageSignature = signature

  // Remove the previous record's generated tabs and panels before adding
  // this record's. Without this, switching between records with different
  // stage lists would accumulate tabs from both.
  strip.querySelectorAll('.detail-tab[data-opp-stage-tab]').forEach(b => b.remove())
  host.querySelectorAll('.detail-tab-panel[data-opp-stage-panel]').forEach(p => p.remove())
  // Round 29 Phase 3: the action container is static markup, and the stage
  // tabs below are appended, so without this it would sit before them. Moved
  // rather than rebuilt, so its buttons keep their identity and their wiring.
  const tabActions = document.getElementById('opp-tab-actions')

  for (const st of stageTabs) {
    const key = oppStageTabKey(st.stage_name)
    // The panel first, so the button's aria-controls resolves when adopt()
    // runs. Pointing it at nothing is worse than omitting it.
    const panel = document.createElement('div')
    panel.className = 'detail-tab-panel hidden'
    panel.id = `opp-tab-${key}`
    panel.dataset.oppStagePanel = st.stage_name
    // Phase 2 renders the slot. Phase 3 moves the exit criteria in, Phase 4
    // the approvals, Phase 5 documents and assessments. A placeholder that
    // says what is coming beats an empty box that looks broken.
    // A TERMINAL stage gets a different panel, not four empty cards.
    //
    // Round 10 Phase 7 settled this for Test Bed, superseding Round 9 Phase
    // 6.3's "renders nothing": the Closed tab hides the panel row and shows
    // the completed record instead. Closed Won has zero exit criteria and
    // zero approvals, because criteria belong to the stage you are LEAVING
    // and nothing leaves a terminal stage, so without this case it would
    // render four permanently empty placeholders. A placeholder on a working
    // stage says "not configured yet"; four of them on a stage that can
    // never have any says the screen is broken.
    //
    // Keyed on is_terminal from the stage row, not on the name 'Closed Won',
    // so a record type whose terminal stage is named something else behaves
    // the same way.
    if (st.is_terminal) {
      panel.innerHTML = `
        <div class="ref-cards">
          <div class="pg-card">
            <p class="pg-card-title">${escHtml(st.stage_name)}</p>
            <p class="empty-state">This is a closed state. There is nothing to complete here:
            exit criteria and approvals belong to the stage a record is leaving, and a closed
            record is not leaving one.</p>
          </div>
        </div>`
      host.appendChild(panel)
      const tbtn = document.createElement('button')
      tbtn.type = 'button'
      tbtn.className = 'detail-tab'
      tbtn.dataset.oppTab = key
      tbtn.dataset.oppStageTab = st.stage_name
      tbtn.textContent = st.stage_name
      strip.appendChild(tbtn)
      continue
    }

    // Phase 3 fills the exit criteria, Phase 4 the approvals. Documents and
    // Assessments are slots: the business wants them visible for what is
    // coming, and Test Bed renders empty panels the same way.
    //
    // Round 22 Phase 1: the order is Assessments, Terminus Documents, Exit
    // Criteria, Approvals, matching Test Bed position for position with
    // Assessments in the slot Test Bed gives Qualification scoring.
    //
    // The previous order was not a decision. Round 21 built these panels in
    // three phases and each appended its card at the end, so the row recorded
    // the build sequence: Phase 3 Exit Criteria, Phase 4 Approvals, Phase 5
    // Documents and Assessments. Nothing else ordered them, and no
    // hand-written document recorded an intended order.
    //
    // Round 21 described this as "a 2-up grid at 1240 and 1920". Measured in
    // Round 31 Phase 1 it is two columns at 1240, THREE at 1920 and seven at
    // 3440, because .ref-cards is repeat(auto-fit, minmax(280px, 1fr)) and
    // nothing declares a column count. The reading-order reasoning below still
    // holds; the number in it did not.
    //
    // Reordering the blocks is what orders them, because DOM position is the
    // only thing that does: there is no `order:` declaration anywhere in the
    // stylesheet. Each card addresses its own container by id, so moving the
    // blocks cannot disturb which container a loader fills.
    //
    // ── Round 31 Phase 1: THE ASSESSMENTS CARD IS GONE ──────────────────────
    //
    // It was never wired. `opp-stage-assessments-<key>` appeared exactly once
    // in the repository, at its own creation here, and nothing ever called
    // getElementById on it. Round 21 Phase 5 built it as a slot and it stayed
    // one for ten rounds.
    //
    // Its sentence said "No assessments configured for this stage." That was
    // TRUE when it was written and Round 25 Phase 2 made it false by
    // configuring assessCommBudgetConfirmed at Qualification. The business
    // read it and reported the assessments as lost. Nothing was lost.
    //
    // REMOVED RATHER THAN WIRED, which is the business's decision and the
    // reason is the one this project has recorded more often than any other:
    // the Assessment tab already holds the instrument, measured at 461px over
    // the seven criteria configured at the time, across the lens sub-tabs, and
    // a second surface showing the same criteria is a second thing to drift.
    //
    // Round 41 added an eighth criterion. The number above is left as the
    // measurement it was rather than re-stated, per CLAUDE.md Architecture 9's
    // fourth variant: a migration can falsify a string, so a count in prose is
    // pinned to when it was taken.
    //
    // TERMINUS DOCUMENTS STAYS. It is the same shape, an unwired placeholder
    // carrying its own text, and it is deliberately kept: it is a slot for
    // something that will exist, where Assessments duplicated a tab that
    // already works. Removing both because they look alike would be treating
    // the shape as the fault rather than the duplication.
    panel.innerHTML = `
      <div class="ref-cards">
        <div class="pg-card">
          <p class="pg-card-title">Terminus Documents</p>
          <div id="opp-stage-documents-${escHtml(key)}"><p class="empty-state">No documents configured for this stage.</p></div>
        </div>
        <div class="pg-card">
          <p class="pg-card-title">Exit Criteria</p>
          <div id="opp-stage-criteria-${escHtml(key)}"></div>
        </div>
        <div class="pg-card">
          <p class="pg-card-title">Approvals</p>
          <div id="opp-stage-approvals-${escHtml(key)}"></div>
        </div>
      </div>
      <div id="opp-stage-transition-${escHtml(key)}" style="margin-top:24px"></div>`
    host.appendChild(panel)

    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'detail-tab'
    btn.dataset.oppTab = key
    btn.dataset.oppStageTab = st.stage_name
    btn.textContent = st.stage_name
    strip.appendChild(btn)
  }

  // The generated buttons need the ARIA the factory applies at construction.
  oppTabStrip.adopt()
  if (tabActions) strip.appendChild(tabActions)
  wireOppNextStageButton(currentStage, stages)
  markOppCurrentStageTab(currentStage)



  // ── A RE-RENDER MUST LEAVE A TAB SELECTED. Round 41 walk item D ─────────
  //
  // THE MEASUREMENT. Before a transition: six panels, one visible. After a
  // SUCCESSFUL one: six panels, ZERO visible. No throw, every call 200, the
  // record correctly moved. The view as a whole even GREW, 27,955 characters to
  // 54,722 - what emptied was the region the person was reading.
  //
  // The cause is three lines above: this function removes every generated tab
  // and panel and rebuilds them, so whatever was selected is gone. On a first
  // load the caller selects a tab afterwards; on a RE-RENDER nothing did, and
  // the strip came back with nothing active and all six panels hidden.
  //
  // ONE PLACE, NOT PER CALLER, and that is the business's ruling and the right
  // shape besides. Four paths re-render after a stage change -
  // requestTransition, decideRequest, withdrawRequest and submitStageApproval's
  // Opportunity branch - and a fix in each is four readers of one rule, three of
  // which would be correct until somebody adds a fifth path. This runs wherever
  // the strip is rebuilt, which is the only moment a selection can be lost.
  //
  // THE NEW STAGE'S TAB, THEN REFERENCE. Ruled by the business. A person who
  // moved a record wants the stage they moved it to; a record whose current
  // stage has no tab - a terminal stage reached from elsewhere, or a stage list
  // that changed - still lands somewhere real rather than nowhere.
  //
  // GUARDED ON current(), so it never overrides a selection a caller has
  // already made. It restores a lost one; it does not impose one.
  //
  // THREE OUTCOMES, IN ORDER OF WHOSE INTENT THEY HONOUR:
  //
  //   the tab the person had open, if it still exists after the rebuild
  //   the record's current stage, when nothing was open or the tab is gone
  //   Reference, when even that has no tab (a stage list that changed)
  //
  // The middle case is what a stage list changing under a person produces: the
  // tab they were on no longer exists, so there is nothing to preserve and the
  // record's own stage is the only defensible landing place.
  const stillExists = (key) => !!key && !!document.querySelector(`[data-opp-tab="${key}"]`)
  if (stillExists(selectedBeforeRebuild)) {
    // Re-selected even though a static tab may still carry .active from before
    // the rebuild: select() is idempotent, and re-running it re-reveals the
    // pane, which a generated tab needs because its panel was just recreated
    // hidden.
    oppTabStrip.select(selectedBeforeRebuild)
  } else {
    const stageKey = oppStageTabKey(currentStage)
    oppTabStrip.select(stillExists(stageKey) ? stageKey : 'reference')
  }
}

// One token per stage-tab load, mirroring tbStageTabLoadToken. Clicking
// through tabs quickly leaves two loads in flight, and an older, slower
// response can resolve after a newer one and paint the WRONG stage's
// criteria under the new stage's heading. Test Bed found that live in Round
// 5 Phase 7; this strip is new, so it is guarded from the start rather than
// after the same discovery.
let oppStageTabLoadToken = 0

// What a stage tab shows: the criteria for LEAVING that stage, whether or
// not the record is currently in it.
//
// That is Test Bed's behaviour, read from its source rather than invented.
// renderTbStageExitCriteria fetches ?stage=<the tab's stage> with no
// reference to the record's status, and its `tickable` test is the field
// being a known criterion key with a label, again with no reference to the
// current stage. Confirmed against the API: exit-criteria answers for any
// stage, so a Qualification record asked about Negotiating returns
// Negotiating's eight requirements.
//
// So criteria are tickable on any stage tab. Approvals are the half Test
// Bed DOES gate to the current stage, and that arrives in Phase 4.
//
// The advance control renders only on the record's current stage, because
// that is the only stage it could act on: the transition endpoint moves the
// record from its own status, not from whichever tab is open.
async function loadOppStageTab(recordId, stageName, currentStage, stages) {
  const myToken = ++oppStageTabLoadToken
  currentOppStageTab = stageName
  // A terminal stage's panel is static markup with nothing to fetch. Asking
  // for criteria and approvals it can never have would be two round trips
  // whose only possible answer is empty.
  if ((stages ?? []).find(s => s.stage_name === stageName)?.is_terminal) return
  const key = oppStageTabKey(stageName)
  await renderOppExitCriteria(`opp-stage-criteria-${key}`, recordId, stageName,
    (stages ?? []).find(s => s.stage_name === stageName)?.is_terminal
      ? null
      : nextStageAfter(stages, stageName),
    () => myToken === oppStageTabLoadToken,
    // Round 27 Phase 1: this call site already HAD the record's stage and
    // was not passing it on, which is why the renderer could not make the
    // decision at all.
    currentStage)
  if (myToken !== oppStageTabLoadToken) return
  await renderOppStageApprovals(recordId, stageName, () => myToken === oppStageTabLoadToken)
  if (myToken !== oppStageTabLoadToken) return

  const tEl = document.getElementById(`opp-stage-transition-${key}`)
  if (!tEl) return
  if (stageName !== currentStage) {
    tEl.innerHTML = ''
    return
  }
  renderOppAdvanceControl(tEl, recordId, currentStage, stages)
}

// Approvals for ONE stage, mirroring renderTbStageApprovals.
//
// The asymmetry with the criteria panel is deliberate and is Test Bed's
// rule, not a simplification. Criteria tick on any stage tab. Approvals are
// clickable only when st.state === 'current' AND the track is not already
// approved. Both halves come from buildStageTrackListHtml, which is already
// shared and already correct, so this renders through it rather than
// growing a fourth copy of the same markup.
//
// A non-current stage renders READ-ONLY, not absent. Someone looking at
// Proposal from Qualification should see what will be required there, which
// is the whole reason the tab exists before the record reaches it.
async function renderOppStageApprovals(recordId, stageName, isStillCurrent = () => true) {
  const el = document.getElementById(`opp-stage-approvals-${oppStageTabKey(stageName)}`)
  if (!el) return
  const result = await api('GET', `/api/records/${recordId}/stage-approvals`)
  if (!isStillCurrent()) return
  if (!result.ok) {
    el.innerHTML = '<p class="empty-state">Failed to load approvals for this stage.</p>'
    return
  }
  const entry = (result.data ?? []).find(st => st.stage_name === stageName)
  el.innerHTML = entry
    ? buildStageTrackListHtml(recordId, entry, 'opportunity')
    : '<p class="empty-state">Unknown stage.</p>'
}

function nextStageAfter(stages, stageName) {
  const list = stages ?? []
  const i = list.findIndex(s => s.stage_name === stageName)
  if (i < 0) return null
  if (list[i]?.is_terminal) return null
  return list[i + 1]?.stage_name ?? null
}

// Round 27 Phase 1: is `stageName` STRICTLY AHEAD of the record's own stage.
//
// Strictly ahead, not `!== current`, and the difference is the whole point.
// Test Bed's approval rows use `st.state === 'current'` because an approval
// on a past stage already exists and shows its date. This criterion is not
// like that: its rule is `entry_stage_at_or_after`, so an entry written now
// and dated at the record's current stage SATISFIES an earlier stage's rule.
// A past stage is genuinely tickable and clicking it genuinely works.
// Copying the approval discriminator would have disabled the row on stages
// where it still does something.
//
// Fails OPEN. An unknown stage on either side leaves the row exactly as it
// renders today rather than disabling it, because this is a display guard
// over a write the server already handles safely, and a guard that gets it
// wrong should not be the thing that stops legitimate work.
function oppStageIsAhead(stages, stageName, recordStage) {
  const list = stages ?? []
  const here = list.findIndex(s => s.stage_name === stageName)
  const at = list.findIndex(s => s.stage_name === recordStage)
  if (here < 0 || at < 0) return false
  return here > at
}

// ── Round 29 Phase 3: the record-level controls, on the tab line ────────
//
// SECTION 10's FINDING IS THE DECISION INSIDE THIS PHASE. Test Bed and
// Opportunity have always enforced the same business rule, stage progression
// happens from inside the stage itself, by OPPOSITE mechanisms: Test Bed
// disables its control off the record's current stage tab, Opportunity cleared
// the slot so the control did not exist there. Moving the control to the tab
// line means adopting Test Bed's mechanism, so the disabling rule comes with
// it or the rule is lost.
//
// Cached because the button's enabled-ness depends on the OPEN TAB, which
// changes with no re-render. Test Bed's tbNextStageState (app.js:4217) for the
// same reason.
let oppNextStageState = null

function wireOppNextStageButton(currentStage, stages) {
  const row = (stages ?? []).find(s => s.stage_name === currentStage)
  oppNextStageState = {
    recordId: currentOppDetailId,
    currentStage,
    nextStage: nextStageAfter(stages, currentStage),
    isTerminal: !!row?.is_terminal,
  }
  const fb = document.getElementById('opp-next-stage-feedback')
  if (fb) fb.innerHTML = ''
  refreshOppNextStageButton()
}

// TWO CONDITIONS FOR ADVANCE, ONE FOR CLOSED LOST, and the difference is the
// part that is a decision rather than a copy.
//
// ADVANCE is stage-scoped. It moves the record from its own stage to the next,
// and the rule says review that stage's criteria and approvals first, so it
// carries both of Test Bed's conditions: final stage, and not on the record's
// current stage tab.
//
// MARK CLOSED LOST IS RECORD-SCOPED AND DOES NOT CARRY THE SECOND. The
// close-lost route says so itself (src/routes/opportunities.js:598): Closed
// Lost carries zero gate rules, and it is reached through
// reachable_from_any_stage, so there is no adjacency to satisfy and no
// criteria to review from any particular tab. Disabling it off the current
// stage tab would disable a control that would have worked, which is exactly
// the fault Round 27 recorded when a two-state discriminator was borrowed onto
// a three-state control. The discriminator encodes why the rule exists, and
// this rule does not exist for losing a deal.
//
// It IS disabled on a terminal record, because you cannot lose a deal that is
// already closed. Disabled rather than hidden, so the pair keeps its shape and
// reads as one group whatever the record's state.
function refreshOppNextStageButton() {
  const btn = document.getElementById('opp-next-stage-btn')
  const lost = document.getElementById('opp-close-lost-btn')
  if (!btn || !oppNextStageState) return
  const { recordId, currentStage, nextStage, isTerminal } = oppNextStageState

  // ── THE DOOR DECIDES, AND THIS RENDER MUST ASK IT ────────────────────
  //
  // UI hygiene v2 P2.1. The sweep sets `disabled` on every action button, and
  // THIS FUNCTION RUNS AFTER IT and writes `disabled` from the gate's answer
  // alone. On a record the user does not own it therefore re-enabled the
  // button the sweep had just closed: measured, `opp-next-stage-btn` carried
  // `is-inert-action` (so the sweep had reached it) and `disabled=false`.
  //
  // This is the two-writers problem the sweep's own comment warns about
  // (Verification 20), and the fix is not to make the sweep win a race. It is
  // that a control's render reads the SAME function the enforcement reads, so
  // the two cannot disagree - Verification 43, and the shared reader is
  // `canEditFields()`, which is what the door itself asks.
  if (typeof window.canEditFields === 'function' && !window.canEditFields()) {
    for (const el of [btn, lost]) {
      if (!el) continue
      el.disabled = true
      el.onclick = null
      el.classList.add('is-inert-action')
    }
    if (btn) btn.title = 'This record belongs to another user'
    return
  }

  // ── U8: PAINT ONCE, WHEN THE GATE'S ANSWER IS KNOWN ───────────────────
  //
  // Ruled 2026-09-04. This runs on tab activation, before the stage-approvals
  // fetch resolves, so it painted an ENABLED button from an absent
  // oppStageTracks and then greyed it when the answer arrived. The walk saw the
  // button highlight and then go dead as criteria were ticked.
  //
  // A null oppStageTracks is NOT KNOWN, which is a different state from "no
  // version tracks here" - the same distinction oppVersionGateApplies draws, and
  // for the same reason. Held in a neutral, inert state until the fetch lands,
  // then painted once from the real answer.
  //
  // Same principle as U11: do not render a control's state before the data it
  // depends on has arrived. No paint-then-correct.
  if (oppStageTracks === null && nextStage) {
    btn.disabled = true
    btn.textContent = 'Checking...'
    btn.title = 'Reading what this stage requires'
    btn.onclick = null
    return
  }

  if (lost) {
    lost.disabled = isTerminal
    lost.onclick = isTerminal ? null : () => openCloseLostPrompt(recordId, currentStage)
  }

  // No next stage. Two reasons produce it and they are told apart by the
  // label, following Test Bed: "Final stage" is terminal and nothing the user
  // does will change it. Opportunity's terminals are Closed Won and Closed
  // Lost, and Closed Lost is reachable_from_any_stage so it has no tab at all,
  // which means a lost record can never satisfy the current-stage condition
  // below. Handling the no-next-stage case first is what stops that reading as
  // "open the right tab" when there is no right tab to open.
  if (!nextStage) {
    btn.disabled = true
    btn.textContent = isTerminal ? 'Final stage' : 'No further stage'
    btn.onclick = null
    return
  }

  // ── THE VERB CHANGED, AND SO DID THE OUTCOME. Round 41 ─────────────────
  //
  // "Move to X" moved the record. "Request X" raises a transition request and
  // FREEZES the record until every required track has decided. Same position,
  // different act, so the label has to say which.
  // ── Round 41 ruling I: "Request next stage", on every stage ─────────────
  //
  // It read `Request ${nextStage}` - "Request Solution Alignment", "Request
  // Proposal" - so the label changed on every stage and the button was a
  // different-looking control each time. The business ruled one wording: the
  // panel already names the target, so the button does not have to.
  //
  // The destination is not lost, it moves to the title attribute, which is where
  // a confirmation belongs rather than in the label a person scans for.
  btn.textContent = 'Request next stage'
  btn.title = `Raise a request to move this record to ${nextStage}`
  // Compared on data-opp-stage-tab, which carries the RAW stage name, rather
  // than on data-opp-tab, which carries the sanitised key. Both are set on a
  // stage tab (app.js:521-522); the raw name needs no round trip through
  // oppStageTabKey to compare, and it is undefined on Reference, Commercials
  // and Assessment, so those correctly fail the test rather than accidentally
  // matching a key.
  const activeStage = document.querySelector('#opp-detail-tabs .detail-tab.active')?.dataset.oppStageTab
  if (activeStage !== currentStage) {
    btn.disabled = true
    btn.onclick = null
    return
  }
  // A record with a request open cannot have another raised on it, and the
  // button says so rather than being silently inert.
  if (oppOpenRequest) {
    btn.textContent = 'Awaiting approval'
    btn.disabled = true
    btn.onclick = null
    // THE TITLE MUST NOT CONTRADICT THE LABEL. Walk, 2026-09-03: the title is
    // set to "Raise a request to move this record to X" further up, before this
    // branch is known, so a control reading "Awaiting approval" carried a
    // tooltip telling the reader to raise the request they are waiting on.
    btn.title = 'A request to move this record is already open and waiting on its approvals'
    return
  }
  // ── R8: A VERSION-GATED MOVE SAYS WHAT IS MISSING, AND IS NOT CLICKABLE ─
  //
  // From Proposal onward the transition is a CHECK against a standing sign-off
  // held on the issued major version. If that sign-off is not there the request
  // is refused, and before this the control let a person click into that
  // refusal. A control that can only fail is a slower way of saying no.
  //
  // READ FROM THE GATE'S OWN ANSWER, never re-derived here. `oppStageTracks`
  // holds what `buildStageTracks` returned for this stage - the same function
  // the enforcement uses - so the button cannot disagree with the route
  // (Verification 43, which this project has had three instances of).
  const versionTracks = (oppStageTracks ?? []).filter((t) => t.scope === 'version')
  if (versionTracks.length) {
    const unapproved = versionTracks.filter((t) => !t.approved)
    if (unapproved.length) {
      btn.disabled = true
      btn.onclick = null
      btn.textContent = 'Request next stage'
      // THE REASON IS ON THE CONTROL, not only in a panel below it. Two
      // different absences need two different sentences: nothing issued at all
      // is a different act from something issued and not yet signed off.
      const nothingIssued = !Number.isInteger(oppIssuedMajor)
      btn.title = nothingIssued
        ? 'Submit a major pricing version for approval before requesting this move'
        // R-VL4: the ONE composer, so the banner and the ladder name a version
        // the same way. An approved major is always x.0.
        : `${versionLabel({ major: oppIssuedMajor, minor: 0 })} is not approved yet on ${unapproved.map((t) => t.track).join(', ')}`
      const why = document.getElementById('opp-next-stage-why')
      if (why) {
        why.textContent = nothingIssued
          ? 'Submit the pricing version for approval first.'
          : `${versionLabel({ major: oppIssuedMajor, minor: 0 })} is waiting on ${unapproved.map((t) => t.track).join(', ')}.`
      }
      return
    }
  }
  const why = document.getElementById('opp-next-stage-why')
  if (why) why.textContent = ''
  btn.disabled = false
  btn.onclick = () => requestTransition(recordId, nextStage)
}

// ── THE STAGE APPROVALS WORKFLOW, CLIENT SIDE. Round 41 ────────────────────
//
// ONE LOADED VALUE, read by everything. Verification 20: a second reader of the
// same value always drifts, and eleven controls depend on this one fact.
let oppOpenRequest = null
// DEAL RADAR Phase 3: every request the same fetch returned, kept so the
// radar's stage-change instant (R-RAD4) reads the requests this load already
// has rather than asking again. Null when the fetch failed, which is not the
// same as "no requests".
let oppAllRequests = null

// R8: what buildStageTracks said about the record's CURRENT stage, held once.
// The button, the panel and the gate then answer from one place.
let oppStageTracks = null
let oppIssuedMajor = null

// MAIN: the open pricing-approval request, held beside the transition one. Two
// kinds, two holders, because they mean different things: a transition request
// FREEZES the record and a review request does not, and a screen that conflated
// them would freeze on the wrong one.
let oppPendingReview = null
let oppLastRejected = null
let oppReviewRejection = null
window.oppPendingPricingApproval = () => oppPendingReview
window.oppLastRejectedRequest = () => oppLastRejected

// ── U12: THE REJECTION'S OWN PROPAGATION ─────────────────────────────────
//
// Distinct from the approve path's refusal surface, which says a DECISION could
// not be recorded. This says a decision WAS recorded and what it means for the
// record: the request is closed, nobody is waiting, and the deal is editable
// again. Both screens render it from the same request row.
function renderOppRejectedBanner() {
  const el = document.getElementById('opp-rejected-banner')
  if (!el) return
  // THE REVIEW HALF ASKS THE CURRENT VERSION, not the request history. Read at
  // render time rather than cached, because the versions load after this first
  // runs and the answer changes when they arrive.
  const versionRejection = window.oppCurrentVersionRejection?.() ?? null
  const req = oppLastRejected
  if (!req && !versionRejection) { el.classList.add('hidden'); el.innerHTML = ''; return }

  if (!req && versionRejection) {
    el.classList.remove('hidden')
    el.innerHTML = `<div class="rejected-banner">`
      + `<p class="label" style="margin-bottom:6px">Rejected</p>`
      + `<p style="font-size:14px;margin:0 0 8px">`
      + `<strong>${escHtml(versionRejection.label)}</strong> is the current submitted version and it was `
      + `rejected${versionRejection.decidedAt ? ' on ' + escHtml(formatDateTime(versionRejection.decidedAt)) : ''}.</p>`
      + `<p class="sa-approval-meta" style="margin:0">Submit a new major version with the point `
      + `addressed, then ask for approval of that.</p></div>`
    return
  }
  const rej = (req.decisions ?? []).find(d => d.decision === 'rejected')
  const who = rej?.track ? `${rej.track}` : 'An approver'
  const when = req.closed_at ? formatDateTime(req.closed_at) : 'an unknown time'
  const reason = (req.close_reason ?? '').trim()
  const what = req.kind === 'review'
    ? `the pricing approval for ${escHtml(req.version_label ?? 'the submitted version')}`
    : `the move to ${escHtml(req.to_stage)}`
  el.classList.remove('hidden')
  el.innerHTML = `<div class="rejected-banner">`
    + `<p class="label" style="margin-bottom:6px">Rejected</p>`
    + `<p style="font-size:14px;margin:0 0 8px"><strong>${escHtml(who)}</strong> rejected `
    + `${what} on ${escHtml(when)}.</p>`
    + (reason ? `<p style="margin:0 0 8px"><em>${escHtml(reason)}</em></p>`
      : '<p style="margin:0 0 8px"><em>No reason was recorded.</em></p>')
    + `<p class="sa-approval-meta" style="margin:0">`
    + (req.kind === 'transition'
      ? 'The request is closed and the record is editable again. Raise a new one when the point is addressed.'
      : 'The request is closed. Submit a new major version for approval, or raise a new approval, when the point is addressed.')
    + `</p></div>`
}

// ── DOES A PRICING APPROVAL APPLY AT ALL AT THIS STAGE? ──────────────────
//
// Walk, 2026-09-03. Asking for one before Proposal is refused, correctly: the
// version gate begins at Proposal exit and there is nobody to ask before it. A
// control that can NEVER act at the current stage is clutter, which is a
// different thing from one disabled for a reason that clears where you stand.
//
// READ FROM THE GATE'S OWN ANSWER, exactly as the next-stage button does.
// oppStageTracks holds what buildStageTracks returned for this stage, the same
// function the enforcement uses, so the control cannot disagree with the route
// (Verification 43). Testing the stage NAME here would be a second reader that
// agrees today and stops agreeing the moment the gate moves stage.
// NULL WHEN NOT KNOWN, which is not the same as "no version tracks here". The
// stage-approvals fetch can fail, and hiding the control on a failed read would
// remove a working affordance for a reason the person cannot see. The caller
// treats null as "show", matching the next-stage button's own fall back to
// enabled: the route still refuses if the answer turns out to be no.
window.oppVersionGateApplies = () => (oppStageTracks === null
  ? null
  : oppStageTracks.some((t) => t.scope === 'version'))

async function loadOppOpenRequest(recordId) {
  oppOpenRequest = null
  oppPendingReview = null
  oppLastRejected = null
  oppAllRequests = null
  const r = await api('GET', `/api/records/${recordId}/transition-requests`)
  if (!r.ok) return
  const all = r.data ?? []
  oppAllRequests = all
  const open = all.filter(x => x.status === 'open')
  oppOpenRequest = open.find(x => x.kind === 'transition') ?? null
  oppPendingReview = open.find(x => x.kind === 'review') ?? null
  // ── A BANNER IS A LIVE-STATUS SURFACE ─────────────────────────────────
  //
  // Restated by the business 2026-09-04, and it is a cleaner rule than the
  // recency bound it replaces: a banner reflects the CURRENT version's CURRENT
  // state and only that. It must never assert a state from a superseded
  // version. At V3, a banner narrating a V1 rejection from two majors ago is
  // wrong BY CONSTRUCTION - the banner's job is "what is true now", not an
  // event log.
  //
  // THE SUPERSEDED RULE, kept visible: it showed the most recent rejection,
  // suppressed only by a newer OPEN request of the same kind. That let V1's
  // rejection from 02:25 sit on a record whose pricing had reached V3 and been
  // approved twice since. No recency window replaces it, because "recent" was
  // never the question.
  //
  // A REVIEW rejection is now shown only when the CURRENT ISSUED MAJOR is
  // itself rejected, read from the same approval state the Versions panel
  // renders. A rejection that has been responded to is history and lives there.
  //
  // A TRANSITION rejection is a fact about the RECORD rather than a version, so
  // its own supersession test is the record having left the stage the request
  // was raised from - once it has moved, the refusal is history too.
  const rejectedTransition = all
    .filter(x => x.status === 'rejected' && x.kind === 'transition'
      && x.from_stage === currentOppStage
      && !open.some(o => o.kind === 'transition'))
    .sort((a, b) => String(b.closed_at ?? '').localeCompare(String(a.closed_at ?? '')))[0] ?? null
  oppLastRejected = rejectedTransition
  oppReviewRejection = null
}

// ── MAIN: RAISE A PRICING APPROVAL AGAINST AN ISSUED VERSION ─────────────
//
// kind='review', so `refuse_write_while_frozen` does not match it and the
// record stays editable while the sign-off is gathered. The version is named
// here and VALIDATED by the route: the caller says which version it wants
// approved, the database says whether that version is issued and belongs to
// this record.
// ── DUAL MODE. Round 4 Phase 2 ───────────────────────────────────────────
//
// CALLED BARE it behaves exactly as it always has, writing
// #pricing-approval-state and #btn-request-pricing-approval directly. That is
// the vanilla card's path and it is also the FORM'S REVERT PATH: restoring one
// script tag brings the vanilla card back, and it must find this function
// unchanged.
//
// CALLED WITH A REPORTER it performs NO DOM WRITES AT ALL and reports instead.
// A React card owns those two elements, and an imperative write into them is
// overwritten by the next render - silently, and with the button re-enabling
// itself mid-request. Round 4 Phase 0 measured the four write sites; this is
// the interface that replaces them.
//
// The two modes are calibrated against each other rather than asserted equal.
window.requestPricingApproval = async function (versionId, label, reporter) {
  const state = document.getElementById('pricing-approval-state')
  const btn = document.getElementById('btn-request-pricing-approval')
  const started = () => {
    if (reporter) { reporter.onStart(); return }
    if (btn) { btn.disabled = true; btn.textContent = 'Requesting...' }
    if (state) state.textContent = ''
  }
  const failed = (message) => {
    if (reporter) { reporter.onResult(message, false); return }
    if (state) {
      state.textContent = message
      state.className = 'pricing-approval-state msg-error'
    }
    if (btn) { btn.disabled = false; btn.textContent = `Request approval of ${label ?? 'this version'}` }
  }
  started()
  // `to_stage` NAMES THE MOVE THIS SIGN-OFF UNLOCKS, not the current stage.
  // Two reasons, and the second is the one that settled it:
  //
  //   raise_transition_request refuses a to_stage equal to the record's own
  //   status - "record is already in that stage" - so the current stage is not
  //   available; and
  //
  //   the approval is FOR something. "Approve V2 so this can go to Evaluation"
  //   is what is being asked, and the request row then says so on both screens.
  //
  // The approvals row still records `from_stage`, the stage the record is in, so
  // the history reads "approved at Proposal" as specified.
  const next = nextStageAfter(currentOppStages, currentOppStage)
  if (!next) {
    failed('This record is at its final stage, so there is no move to approve pricing for.')
    return
  }
  const r = await api('POST', `/api/records/${currentOppDetailId}/transition-requests`,
    { to_stage: next, kind: 'review', version_id: versionId })
  if (!r.ok) {
    failed(r.data?.error ?? 'The pricing approval could not be requested.')
    return
  }
  // SUCCESS. The reporter is released with nothing to say: the reload re-renders
  // the card, and its own view says which version is now awaiting approval.
  if (reporter) reporter.onResult('', true)
  await loadOpportunityDetail(currentOppDetailId)
}

window.requestTransition = async (recordId, toStage) => {
  const fb = document.getElementById('opp-next-stage-feedback')
  if (fb) fb.innerHTML = ''
  const r = await api('POST', `/api/records/${recordId}/transition-requests`, { to_stage: toStage })
  if (!r.ok) {
    // THE BLOCKERS ARE THE ANSWER, not a sentence about them. The request is the
    // gate's front door, so a refusal has to say what is unmet.
    const list = (r.data?.blocking ?? []).map(b =>
      `<li>${escHtml(b.label ?? b.field ?? b.requirement_detail?.track ?? b.requirement_type)}</li>`).join('')
    // W-K: a precondition doing its job is not an error. The route says which
    // this is; the screen does not guess from the wording.
    const cls = r.data?.notice ? 'msg-notice' : 'msg-error'
    if (fb) {
      fb.innerHTML = `<p class="${cls}">${escHtml(r.data?.error ?? 'The request could not be raised.')}</p>`
        + (list ? `<ul class="${cls}" style="margin-top:6px;padding-left:18px">${list}</ul>` : '')
    }
    return
  }
  // ── A TRANSITION THAT EXECUTED LANDS ON THE NEW STAGE. Round 41, W-A ────
  //
  // REVERSES the 1 September ruling, NARROWLY, and the scope is the whole of
  // the reversal: this fires when a transition COMPLETES, not on any re-render.
  //
  // The 1 September ruling was that a re-render never moves the screen, on the
  // reasoning that "your selection always survives" is a rule a person can hold
  // where one that is usually true is one they have to check. Three walks then
  // showed people following a record wanting to follow it, and the business has
  // reversed it for this one trigger.
  //
  // WHAT MUST NOT COME BACK is the tab-yank the 1 September ruling fixed: a
  // person reading a tab while somebody ELSE moves the record still keeps their
  // tab, because that path is a re-render and this is not. The general
  // selection-restore in renderOppStageTabs is untouched.
  //
  // The existing hook, not a new mechanism. oppLandOnTabAfterLoad is what the
  // assessment panel already sets, and it outranks the restore by design.
  if (r.data?.status === 'approved') {
    window.landOppOnStage?.(r.data.to_stage)
  }
  await loadOpportunityDetail(recordId)
}

// W-B: re-read the request state on demand, on both surfaces that show it.
// Deliberately the SAME loader the page already uses rather than a narrower
// fetch: a partial refresh that updated the banner and not the criteria beside
// it would be a second reader of the request, which is the defect this round
// has now fixed three times.
// ── ONE RE-READ PATH, USED BY THE POLL AND BY THE BUTTON. F4 ──────────────
//
// Verification 20: the manual Refresh and the background poll answer the same
// question, and a second path that agrees today will disagree later. Before
// this they already differed - Refresh re-read but did NOT follow a stage
// change, so a person who pressed it after a transition landed back on the
// pre-transition tab via the X1 restore, which is most of what F4 reported.
async function oppRereadFollowingStage(recordId, newStage) {
  // Set BEFORE the reload: loadOpportunityDetail reads oppLandOnTabAfterLoad,
  // and that intent outranks the X1 selection restore.
  if (newStage && newStage !== currentOppStage) window.landOppOnStage?.(newStage)
  await loadOpportunityDetail(recordId)
}

window.refreshOppRequestState = async function (recordId) {
  const el = document.querySelector('#opp-freeze-banner .appr-refresh')
  if (el) { el.textContent = 'Refreshing...'; el.disabled = true }
  // The same cheap read the poll uses, so the button follows a stage change the
  // same way the poll does rather than being the one path that does not.
  const r = await api('GET', `/api/records/${recordId}/pulse`)
  await oppRereadFollowingStage(recordId, r.ok ? r.data?.status : null)
}

window.refreshApprovalsQueue = async function () {
  const el = document.getElementById('approvals-refresh')
  if (el) { el.textContent = 'Refreshing...'; el.disabled = true }
  await loadApprovalsQueue()
}

window.withdrawRequest = async (requestId, recordId) => {
  // Item C: the same in-page dialogue as the rejection, and the write happens
  // inside it so a refusal keeps the typed reason.
  const { confirmed } = await decisionDialogue({
    heading: 'Withdraw this request',
    contextLabel: 'Request', contextValue: 'Awaiting approval',
    promptLabel: 'Why are you withdrawing it (required)',
    confirmLabel: 'Withdraw the request',
    emptyReasonError: 'A reason is required to withdraw a request.',
    warning: 'Withdrawing releases the record so it can be edited again. Any decisions already '
      + 'made on this request stay as a record and a new request starts from nothing.',
    returnFocusTo: 'opp-freeze-banner',
    action: async (reason) => {
      const r = await api('POST', `/api/transition-requests/${requestId}/withdraw`, { reason })
      return { ok: r.ok, error: r.data?.error ?? 'It could not be withdrawn.' }
    },
  })
  if (!confirmed) return
  await loadOpportunityDetail(recordId)
}

// ── NO NATIVE DIALOGUES ON THE RECORD SURFACE. Round 41 walk item C ───────
//
// Three survived: the reject reason and the withdraw reason on window.prompt,
// and the key-contact removal on a bare confirm(). All three render as
// "localhost:3000 says", carry none of the product's type or spacing, cannot
// validate anything, and are the one control on the screen a person cannot tell
// from a browser warning.
//
// REUSED, NOT REBUILT. window.requestChangeReason already owns the focus trap,
// the single Escape owner, the focus return and the stays-open-on-failure
// behaviour INTERACTION_STANDARDS.md Section 4 requires, and it is the
// save-with-reason discipline the ruling names. A second modal would be a second
// place for all four of those to drift.
//
// THE WRAPPER PRESERVES THE PROPERTY THAT MATTERS. requestChangeReason is
// callback-shaped because the WRITE happens inside onConfirm: a failed write
// leaves the dialogue open with the typed reason intact, rather than closing and
// losing it. A naive promise wrapper that resolved with the text and closed
// would throw that away, so `action` runs inside onConfirm and its {ok, error}
// decides whether the dialogue closes.
window.decisionDialogue = decisionDialogue
function decisionDialogue({ heading, contextLabel, contextValue, promptLabel, confirmLabel,
  emptyReasonError, warning, returnFocusTo, action }) {
  return new Promise((resolve) => {
    let settled = false
    window.requestChangeReason({
      heading, contextLabel, contextValue, promptLabel, confirmLabel, emptyReasonError,
      ...(warning ? { warning } : {}),
      ...(returnFocusTo ? { returnFocusTo } : {}),
      onConfirm: async (reason) => { const r = await action(reason); if (r.ok) settled = true; return r },
      onDone: () => resolve({ confirmed: true }),
      onCancel: () => { if (!settled) resolve({ confirmed: false }) },
    })
  })
}

// ── A DECISION IN FLIGHT CANNOT BE MADE TWICE. Round 41 walk item A2 ──────
//
// The walk hit "an approval decision from you already exists" and then a raw
// 409 on a request that had already completed. Diagnosed: the write is correct
// and the 409 is decide_transition_request refusing a request that is no longer
// open. What made it reachable is that the buttons stayed live while the
// decision was in flight, and item D meant the screen said nothing afterwards -
// so there was no signal that the first click had landed.
//
// THE CONTROLS GO BEFORE THE AWAIT, not after it. A guard that clears them once
// the reload finishes leaves them clickable for the whole round trip, which is
// exactly the window a person clicks in when nothing has visibly happened.
// Which (request, track) pairs are mid-flight. A click on one of them must be
// answered, not swallowed: the whole finding was that a silent no-op reads as a
// success. Keyed by track rather than by request, so an approver decides three
// tracks concurrently if they click that fast.
const decisionsInFlight = new Set()

window.decideRequest = async (requestId, track, decision, recordId) => {
  const flightKey = `${requestId}|${track}`
  // THE CONTROLS GO BEFORE ANYTHING AWAITS. A guard applied after the round trip
  // leaves them clickable for its whole duration, which is exactly the window a
  // person clicks in when nothing has visibly happened.
  //
  // ── DISABLED, NOT REMOVED. Round 41, sixth walk V6 ─────────────────────
  //
  // The first version REMOVED every button in the banner. It closed the
  // double-click window and opened a worse one: clicking Approve on Commercial
  // made the Technical and Legal controls VANISH until the write returned, so
  // the screen answered a click by deleting three unrelated controls.
  //
  // Ruled: disable with a pending state, never remove and restore. Disabled is
  // the honest state - the control still exists, still says what it does, and
  // says it cannot be used yet - and it is what a person can reason about. The
  // "re-enabling is a second thing to get right" argument was real and is
  // answered by the reload rebuilding the banner on BOTH paths, which was
  // already true when it was used to justify removal.
  //
  // THE ONE CLICKED SAYS WHAT IT IS DOING. The others say nothing new: they are
  // dimmed and inert, which is a state a person reads as "wait", where a
  // disappearance is one they read as "what did I just break".
  // ── THE HANDLER RESOLVES ITS OWN SURFACE ──────────────────────────────
  //
  // Round 41, 2026-09-03. This was bound to the STAGE banner's ids -
  // opp-freeze-banner and opp-request-feedback - and the pricing-approval
  // banner calls the same handler. On that surface `buttons` was EMPTY,
  // `clicked` was undefined, and every refusal was written to an element that
  // is not on the banner the person is looking at.
  //
  // SO A REFUSED PRICING DECIDE SAID NOTHING AT ALL, and that silence is very
  // likely why the version-gate defect presented as "clicking does nothing"
  // and cost several walks to find. opp-review-feedback was created in e721611
  // and never written to: one occurrence, one commit, the
  // container-written-and-never-read signature.
  //
  // RESOLVED FROM THE CLICKED CONTROL, not from a second hardcoded id. Walk up
  // to the nearest [data-decision-banner] and take that banner's own feedback
  // slot, so a future banner inherits the pending state, the double-click
  // guard and the visible refusal by carrying the two attributes.
  const banners = [...document.querySelectorAll('[data-decision-banner]')]
  const clicked = banners
    .flatMap((b) => [...b.querySelectorAll('button')])
    .find((b) => (b.getAttribute('onclick') ?? '')
      .includes(`'${requestId}','${track}','${decision}'`))
  const banner = clicked?.closest('[data-decision-banner]')
    ?? banners.find((b) => b.innerHTML.includes(requestId))
    ?? null
  // The id is captured rather than the element, because done() re-resolves
  // AFTER loadOpportunityDetail has rebuilt the banner and the old node is gone.
  const bannerId = banner?.id ?? null
  //
  // THE BANNER'S OWN SLOT FIRST, AND A FLOOR UNDER IT. A refusal that has gone
  // stale removes the banner it came from, so writing only there means the
  // person sees nothing in exactly the case they most need telling. Measured on
  // both surfaces before this fallback existed: NOTHING RENDERED.
  const feedbackEl = () => ((bannerId ? document.getElementById(bannerId) : banner)
    ?.querySelector('[data-decision-feedback]'))
    ?? document.getElementById('opp-decision-feedback')
    ?? null
  // A SECOND CLICK ON A TRACK ALREADY IN FLIGHT IS TOLD SO.
  if (decisionsInFlight.has(flightKey)) {
    const busy = feedbackEl()
    if (busy) {
      busy.innerHTML = `<p class="msg-error">The ${escHtml(track)} decision is still being `
        + 'recorded. Wait for it to finish before deciding it again.</p>'
    }
    return
  }
  decisionsInFlight.add(flightKey)

  const fb = feedbackEl()
  if (fb) fb.innerHTML = ''
  const floor = document.getElementById('opp-decision-feedback')
  if (floor) floor.innerHTML = ''
  const buttons = [...(banner?.querySelectorAll('button') ?? [])]
  // ── ONE TRACK AT A TIME, NOT ONE BANNER AT A TIME ─────────────────────
  //
  // Walk, 2026-09-03, and this is a defect this session introduced. The guard
  // disabled EVERY button in the banner for the round trip, which is right for
  // a double-click on one control and wrong for the ordinary case it did not
  // have: an approver seated on three tracks, clicking each in turn.
  //
  // MEASURED, two fixtures differing only in clicking speed: three quick clicks
  // recorded ONE approval and the transition never fired; the same three with a
  // wait between recorded all three and the record moved. Two decisions were
  // swallowed in silence, and the screen gave no sign - the clicked control read
  // "Approving...", the others dimmed and came back enabled and un-ticked, which
  // a person reads as done.
  //
  // THIS REFINES V6'S SCOPE RATHER THAN REVERSING IT. The sixth walk ruled
  // "disable with a pending state, never remove and restore", against a version
  // that made three unrelated controls VANISH. Both still hold: nothing is
  // removed, and the same control cannot be double-clicked. What changes is
  // that "the same control" means the same TRACK, not the same banner.
  //
  // The clicked control stays ENABLED so a second click reaches the guard above
  // and is TOLD, rather than being absorbed by a disabled button that says
  // nothing. Its opposite decision on the same track is disabled, because
  // approving and rejecting one track at once is a conflict rather than a queue.
  const sameTrack = buttons.filter((b) => (b.getAttribute('onclick') ?? '')
    .includes(`'${requestId}','${track}','`))
  for (const b of sameTrack) {
    if (b === clicked) { b.classList.add('is-pending'); continue }
    b.disabled = true
    b.classList.add('is-pending')
  }
  const pending = (text) => {
    if (clicked) { clicked.dataset.label = clicked.textContent; clicked.textContent = text }
  }

  const send = async (reason) => {
    pending(decision === 'approved' ? 'Approving...' : 'Rejecting...')
    const r = await api('POST', `/api/transition-requests/${requestId}/approvals`,
      { track, decision, ...(reason ? { reason } : {}) })
    // W-A applies to the APPROVER too, and the ruling says so: "requester and
    // approver both". The decide route answers `transitioned` when the last
    // outstanding track closes the request and the record moves, so the hook
    // fires on the same fact the database acted on rather than on a guess about
    // which approval was the last one.
    if (r.ok && r.data?.transitioned) {
      const req = (oppOpenRequest && oppOpenRequest.id === requestId) ? oppOpenRequest : null
      if (req?.to_stage) window.landOppOnStage?.(req.to_stage)
    }
    return { ok: r.ok, error: r.data?.error }
  }

  const done = async (failure) => {
    // THE RELOAD RUNS ON FAILURE TOO. Without it the banner stays stripped of
    // its controls and the person is left with a message and no way to act on
    // it, which is the same dead end from the other direction.
    await loadOpportunityDetail(recordId)
    if (!failure) return
    const el = feedbackEl()
    if (el) el.innerHTML = `<p class="msg-error">${escHtml(failure)}</p>`
  }

  if (decision === 'rejected') {
    // The write happens INSIDE the dialogue, so a refusal leaves it open with
    // the typed reason intact. Item C.
    const { confirmed } = await decisionDialogue({
      heading: `Reject on the ${track} track`,
      contextLabel: 'Track', contextValue: track,
      promptLabel: 'Why are you rejecting (required)',
      confirmLabel: 'Record the rejection',
      emptyReasonError: 'A reason is required to reject a transition request.',
      warning: 'A rejection closes the request. The other tracks keep their decisions as a record, '
        + 'and a new request has to be raised to move the deal.',
      returnFocusTo: bannerId,
      action: send,
    })
    if (!confirmed) {
      decisionsInFlight.delete(flightKey)
      await loadOpportunityDetail(recordId)
      return
    }
    await done(null)
    decisionsInFlight.delete(flightKey)
    return
  }

  try {
    const r = await send(null)
    await done(r.ok ? null : (r.error ?? 'The decision could not be recorded.'))
  } finally {
    decisionsInFlight.delete(flightKey)
  }
}

// ── THE OPEN REQUEST, AND WHAT IT IS WAITING FOR. Round 41 ───────────────
//
// THE CRITERIA STATE IS NEVER ABSENT, and it is the resolution of the raise-path
// residual: a request raised by calling the function directly looks entirely
// normal to an approver, so the banner says what the gate says about it RIGHT
// NOW rather than leaving the approver to assume.
//
// RENDERED AT THE TOP OF THE RECORD. The first version put it inside the stage
// panel, and the capture showed why that is wrong: somebody landing on Reference
// saw an ordinary record with every field greyed and nothing saying why.
// ── Round 41 W1: one statement, at the top, saying why nothing can be changed ──
//
// THE SAME SENTENCE THE SERVER SENDS. src/lib/write-errors.js OWNERSHIP_REFUSAL
// is the wording of every refusal this screen would have produced, so a person
// who sees the banner and a person who sees a 403 read the same words. Kept as a
// literal here because the client cannot import from src/, and named as a
// deliberate second copy rather than left to look like a coincidence: if one
// changes the other has to, and commercials-wiring asserts they match.
const OWNERSHIP_REFUSAL_TEXT =
  'This record belongs to another user. You can view it, but only its owner can change it.'

// ── READ-ONLY BY CONTROL TYPE, NOT BY ENUMERATION ─────────────────────────
//
// W1 made another user's record non-interactive and it was measured and green.
// It was measured against `input, textarea, select` - the CSS says that, and
// W1's own probe enumerated the same three tags, so the rule and the instrument
// shared one blind spot and agreed with each other.
//
// MEASURED ON A NON-OWNED RECORD, 2026-09-02: all 55 form controls were
// correctly inert, and EIGHTEEN elements that behave as controls without being
// one were all still live - the record-name `h1`, and the display div of every
// click-to-edit field including Opportunity owner. Clicking one opened its
// editor, revealing a `<select>` that was `pointer-events: none` and NOT
// disabled, so it was still operable by keyboard. That is how a person could
// choose a new owner and then be refused on save.
//
// TWO LAYERS, because each covers what the other cannot:
//
//   1. The EDIT-OPENING elements are neutralised by class in CSS, and made
//      unreachable by keyboard here. A div with onclick is a control however it
//      is spelled.
//   2. Every form control is `disabled`, not merely pointer-events: none.
//      pointer-events is a MOUSE guard; disabled is what stops a focused select
//      responding to arrow keys, which is the path actually taken.
//
// NAVIGATION IS DELIBERATELY UNTOUCHED. Tabs, disclosure chevrons and the back
// button are controls too, and a read-only record still has to be readable. The
// rule is about controls that EDIT, which is why it targets the edit-opening
// classes rather than every `[onclick]` in the view.
const EDIT_OPENING_SELECTOR = [
  '.ref-field-display',   // every click-to-edit Reference row, staff dropdowns included
  '.cd-name-display',     // the record-name header
  '.deal-toggle',         // factoring and gross-up
  '[role="switch"]',
].join(', ')

// ── R3: AN ACTION IS ALSO A THING A NON-OWNER MUST NOT DO ─────────────────
//
// The earlier read-only pass covered EDIT affordances - form controls and the
// divs that open editors - and left ACTIONS alone. Measured on a non-owned
// record: three buttons were still clickable, and one of them was
// `Mark Closed Lost`.
//
// NAVIGATION IS NOT AN ACTION and stays live, or a read-only record stops being
// readable. Tabs, the back button, show/hide detail and Refresh all change
// nothing about the record, so they are listed as exceptions rather than the
// actions being listed one by one - a list of actions would be an enumeration
// that the next button escapes.
//
// AND TEXT SELECTION IS UNTOUCHED. Copying a reference or a URL changes
// nothing, and a read-only record has to stay usable: measured, the reference
// is a plain <span> with no onclick and `user-select: auto`, so it was never a
// control and nothing here makes it less copyable.
const NATIVE_CONTROL_SELECTOR = 'input, textarea, select, button, a[href]'
const WIDGET_ROLES = new Set(['radio', 'checkbox', 'switch', 'button', 'menuitem', 'option', 'slider', 'combobox'])

// ── HELP IS NOT AN ACTION, AND THE TEST IS STRUCTURAL ────────────────────
//
// A first version of this exemption named `.help-dot`, WHICH IS THE .btn-text
// DEFECT AGAIN: a class name asserting a property nobody measured, under which
// the ninth help-shaped widget added under a different class dies silently.
//
// An ARIA role is a declaration of WHAT THE THING IS, so the exemption keys on
// that. These roles are non-interactive by specification: an element carrying
// one is describing content, not offering an action, however it is styled and
// whatever it is called. A tabindex on such an element is a READING affordance
// - it makes the note focusable so a keyboard user can reach the explanation -
// and taking it away is the opposite of what the door is for.
//
// A real control is still caught: role is what distinguishes them, so the same
// span with role="button" is neutralised, and an element with a native control
// inside is excluded as a container by the rule below.
//
// ── 'tabpanel', ASSESSMENT PANE FIXES F3, ruled by John 2026-11-15 ──────────
//
// A tab panel is declared CONTENT: the region a tab shows, never an action.
// It was missing here, and that mattered only because of timing. The third
// loop below excludes a container of controls by what it holds AT SWEEP TIME,
// and #opp-tab-assessment and #opp-tab-reference are swept while still empty,
// before their async mounts fill them. Empty, a tabindex=0 panel looked like a
// widget and was marked inert, so on a not-mine record every lens sub-tab
// inside it inherited pointer-events none and could not switch panes. Later
// sweeps skip it as a container and never remove the mark.
//
// Keyed on the declared role rather than on an id, so the next lazily filled
// panel is covered too. Nothing editable is released: inputs are disabled by
// the first loop and buttons by the second, independently of this one.
const NON_WIDGET_ROLES = new Set([
  'note', 'tooltip', 'status', 'img', 'presentation', 'none',
  'definition', 'term', 'separator', 'heading', 'paragraph', 'caption',
  'tabpanel',
])

const NON_ACTION_SELECTOR = [
  '[data-opp-tab]', '[data-opp-stage-tab]', '[data-tb-tab]',
  // ── `.btn-text` NARROWED. UI hygiene v2 P2.1 ─────────────────────────
  //
  // `.btn-text` was exempted as a navigation shape. It is a VISUAL STYLE, and
  // measured across the estate it dresses: Back buttons, Sign out and Refresh
  // (navigation, correctly exempt), a disclosure toggle - AND `deleteContact`,
  // `clearTbFilter`, and the deal version `Restore`. Two of the four controls
  // the Phase 1 census found reachable on an unowned record were sheltered by
  // this one class.
  //
  // Verification 19: a category name asserting a property nobody measured. The
  // exception now names the SHAPES it was written for rather than the styling
  // they happen to share, so a new `.btn-text` action is swept by default
  // instead of exempt by default.
  // ── HELP IS NOT AN ACTION. UI hygiene v2 P2.2 ────────────────────────
  //
  // A DEFECT THE P2.1 WIDGET RULE INTRODUCED, and it would have been
  // multiplied by eight by R2d. A help-dot is `span.help-dot[tabindex=0]
  // [role=note]` with no native control inside, which is exactly the widget
  // shape, so the rule set tabindex=-1 and pointer-events:none on every one:
  // help was DEAD on a record you may not edit, which is the record where you
  // are most likely to need it.
  //
  // IT WAS INVISIBLE TO THE CENSUS, and the reason is worth keeping. The
  // census enumerates by role, tab-order membership, native tag or inline
  // handler. Removing the tab stop removed the ONLY property by which a
  // help-dot was found, so neutralised dots did not read as blocked - they
  // VANISHED from the population. Measured: 6 on the owned record, 0 on the
  // unowned one.
  // ── A DISCLOSURE DECLARES ITSELF, AND THAT IS THE EXEMPTION ──────────
  //
  // P3, 2026-09-11. The Lead Detail redesign collapses Contact Details and
  // Address by default, and their toggles are real `<button>`s - so the door
  // disabled them, and AN UNOWNED LEAD BECAME UNREADABLE. Measured:
  // disabled=true, pointer-events:none on the toggle, with the panel's
  // contents behind it.
  //
  // That is the door doing the one thing it must never do. A person who may
  // not EDIT a record must still be able to READ it, and a panel they cannot
  // open is a panel they cannot read.
  //
  // `[aria-expanded]` rather than a class or an id, per Verification 19: an
  // exemption enumerates by a DECLARED PROPERTY and fails on the unrecorded
  // instance. aria-expanded is what a disclosure IS - the attribute exists to
  // say "I show and hide something" - so every future collapsible is covered
  // without anybody remembering to add it here, and anything carrying it is
  // making a claim a reviewer can check.
  '[aria-expanded]',
  // ── AND `aria-controls`, FOR THE SAME REASON ONE STEP OUT ────────────
  //
  // P4. The notes expand rungs - Latest 2 / Last 10 / All - change how much of
  // the record is SHOWN. They write nothing. The door disabled all three on an
  // unowned card, so a person who may not edit a lead could not expand its
  // notes to read them: P3's collapse toggle again, on the list.
  //
  // They are not `aria-expanded`, and forcing that on them would be a lie - it
  // is a boolean and this is a three-rung selector. `aria-controls` is the
  // true statement: these buttons control that region.
  //
  // MEASURED BEFORE ADDING IT: every existing user of `aria-controls` in this
  // estate - the deal latches, the detail disclosure - ALSO carries
  // `aria-expanded`, so they are already exempt by the line above. This widens
  // the read-affordance category by exactly the control it was added for,
  // rather than by an unknown set.
  '[aria-controls]',
  '.detail-tab', '.appr-refresh', '.disclose-chevron', '.btn-text.disclose',
  '[id^="btn-back-"]', '#btn-signout', '#approvals-refresh',
  '#btn-back-opps', '#opp-btn-list', '#opp-btn-grid', '.ot-sort',
  // ── THE THIRD CATEGORY: DECISIONS. Ruled 2026-09-02 ──────────────────
  //
  // R3 knew two kinds of control - navigation, allowed, and actions, blocked -
  // and an approver fell in the gap: they are ALWAYS a non-owner, and approving
  // is the one action they exist to take. The pricing-approval and
  // stage-approval banners both had their Approve and Reject controls disabled
  // by the sweep, and the read-only probe reported "0 actions clickable" as a
  // PASS because it could not tell the two apart.
  //
  // `data-decision-track` is written only inside the `mayDecide.has(track)`
  // branch of the two banner renderers, so this exemption IS the server's
  // authorisation rather than a class somebody can add. Withdraw carries no
  // such attribute and stays blocked: it is the requester's control, not the
  // approver's.
  '[data-decision-track]',
  // ── A DECLARED LINK IS NAVIGATION. AFTER-SAVE STATE C, ruled 2026-11-15 ──
  //
  // The key contact's name (`span.kc-name role="link"`) opens the contact. Its
  // role is in neither WIDGET_ROLES nor NON_WIDGET_ROLES, so the third loop
  // read its tabindex=0 alone, classed it as a widget, and killed it: a reader
  // could see a contact's name on somebody else's record and not open it. The
  // contact view applies the door itself, so opening it releases nothing.
  //
  // Keyed on the DECLARED ROLE, not on `.kc-name`, for the reason F3 and
  // Verification 19 give. scripts/tests/role-link-census.test.mjs holds the
  // population at its one member, so a second role="link" is a red test, read
  // by whoever adds it, rather than a silent exemption.
  '[role="link"]',
  // ── CREATING YOUR OWN RECORD FROM A RECORD YOU MAY READ. R7, 2026-11-22 ──
  //
  // CREATE_FROM_ANY_CONTACT, ruled by John: any signed-in user may create an
  // Opportunity or a Test Bed from ANY contact they can see. The creator owns
  // the new record, and creation writes nothing on the contact or its Account.
  // So these two controls are not edits of the record the door protects; they
  // are a reader's action that produces a record of their own. Phase 0
  // measured the door disabling them on an unowned contact, which is why the
  // contact's own screen sent no request at all.
  //
  // Keyed on a DECLARED PROPERTY, not on `.contact-create-item` or a testid,
  // per Verification 19: the class also dresses the Contacts list's items, and
  // an exemption by styling is how two write controls were once sheltered.
  // The attribute says what the control does - it creates a record the caller
  // will own - which a reviewer can check. R7 rules the set EXACTLY: the
  // contact screen's create-Test-Bed and create-Opportunity items.
  // scripts/tests/create-from-any-contact.test.mjs holds the population at
  // those two, so a third declaration is a red test read by whoever adds it.
  '[data-creates-own-record]',
].join(', ')

// ── THE DOOR MUST OUTLIVE THE RENDER IT WAS APPLIED IN ──────────────────
//
// UI hygiene v2 Phase 1. applyReadOnlyControls is a ONE-SHOT SWEEP: it runs
// inside a render and covers what exists at that instant. Anything rendered
// afterwards is never swept, and on this view a great deal is.
//
// MEASURED on an unowned Opportunity:
//
//   +3540ms  is-loading clears   144 controls    0 typeable   <- swept, correct
//   +4045ms  later content       296 controls  152 typeable   <- never swept
//
// Of those 152, 116 are vanilla and 36 are in the React assessment pane, so
// this is NOT a React problem: it is a TIMING problem, and framing it as
// React's would have fixed a third of it. Everything in the view has
// pointer-events:none from the CSS half, which is descendant CSS and reaches
// late content for free. The JS half is what runs once.
//
// This is Architecture 8 exactly: correct for every caller that existed, and
// wrong for the caller that arrived later. Nothing regressed; the sweep was
// always a snapshot and the surface grew around it.
//
// A DISABLED INPUT CLOSES BOTH GAPS AT ONCE, which is why the fix is a re-run
// rather than a longer selector list. A label does not activate a disabled
// input, so the mouse path through label.opp-assess-level closes; and a
// disabled control is out of the tab order, so the keyboard path closes. The
// treatment targets the operating surface without naming a single new control.
let doorObserver = null
let doorSweeping = false
let doorSweepQueued = false

function armDoorObserver(viewIdOrRoot, notMine) {
  if (doorObserver) { doorObserver.disconnect(); doorObserver = null }
  if (!notMine) return
  const view = typeof viewIdOrRoot === 'string'
    ? document.getElementById(viewIdOrRoot)
    : viewIdOrRoot
  if (!view) return
  doorObserver = new MutationObserver((records) => {
    // RE-ENTRANCY IS REAL HERE: the sweep writes disabled, a class and
    // tabindex, so its own writes are mutations. A module-scope flag rather
    // than a closure variable, because two callbacks in one tick both read a
    // stale closure - the inert-guard lesson from Verification 9.
    if (doorSweeping) return
    // ── ONLY ADDED ELEMENTS, AND ONLY ONCE PER FRAME ────────────────────
    //
    // A DEFECT THIS OBSERVER ITSELF INTRODUCED, measured and fixed here
    // rather than left for somebody else. The first version re-swept on ANY
    // childList change. The page carries a live clock whose tick replaces a
    // text node, so every second triggered a full sweep of 296 controls, and
    // the interaction probe's mutation floor went from 3 to 391 - a 130-fold
    // rise in the noise of an instrument this round depends on.
    //
    // Nothing was broken and no test failed. It is Architecture 9's shape from
    // the performance side: the door was correct and cost a full sweep a
    // second to be correct.
    if (!records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1))) return
    if (doorSweepQueued) return
    doorSweepQueued = true
    requestAnimationFrame(() => {
      doorSweepQueued = false
      doorSweeping = true
      try { applyReadOnlyControls(viewIdOrRoot, true) } finally { doorSweeping = false }
    })
  })
  doorObserver.observe(view, { subtree: true, childList: true })
}

// ── P4: IT TAKES A ROOT, NOT ONLY A VIEW ─────────────────────────────────
//
// Every caller until now passed a view id, because every doored surface was a
// DETAIL view: one record, one owner, one answer for the whole screen.
//
// A LIST BREAKS THAT. The Leads list stacks many cards and each belongs to
// somebody; "this view is not mine" is not a question it can answer. The door
// has to be asked per card.
//
// An ELEMENT is accepted as well as an id, and nothing else changes. The
// alternative was a second sweep for cards, which would be two readers of one
// rule - and the rule is long, subtle, and has already been wrong twice in
// ways that took a live walk to find. One definition, reused.
// STEADY_1 item 2: the marker a React-owned control carries, and the sweep's
// own record of a `disabled` it wrote. One name each, read nowhere else.
const REACT_DOOR_ATTR = 'data-react-door'
const DOOR_DISABLED_ATTR = 'data-door-disabled'
function applyReadOnlyControls(viewIdOrRoot, notMine) {
  const view = typeof viewIdOrRoot === 'string'
    ? document.getElementById(viewIdOrRoot)
    : viewIdOrRoot
  if (!view) return
  // BY TYPE. Every form control in the view, whatever it is called and whenever
  // it was added, so a control built after this rule is covered by it.
  // ── WHO OWNS `disabled`: THE SWEEP FOR FIELDS, THE RENDER FOR BUTTONS ──
  //
  // U11, 2026-09-04, and it is two correct rulings meeting. W1 ruled that this
  // sweep RESTORES, because your own record must stay fully typeable; the U11
  // work found it clobbering controls disabled moments earlier for a business
  // reason. Both are right about different controls, and the split is which
  // thing writes `disabled` the rest of the time.
  //
  // FORM FIELDS: nothing else manages them. Measured - a fresh visit to your
  // own record shows 98 of 98 inputs enabled, and after visiting somebody
  // else's first, only 35 of 96, because the panels are not all rebuilt. So the
  // sweep owns them and must restore both ways, exactly as W1 ruled.
  for (const c of view.querySelectorAll('input, textarea, select')) {
    // STEADY_1 item 2: a control React owns the door for is React's alone.
    if (c.hasAttribute(REACT_DOOR_ATTR)) continue
    c.disabled = notMine
  }
  // R3: every action control, found by what it IS rather than by name. A button
  // or a link-shaped action inside the record view is an action unless it is
  // navigation, and the exception list is short and stable where a list of
  // actions would not be.
  for (const el of view.querySelectorAll('button, a[href]')) {
    if (el.matches(NON_ACTION_SELECTOR) || el.closest(NON_ACTION_SELECTOR)) continue
    // BUTTONS: a render sets each one's disabled state from the record's own
    // situation - no draft to issue, criteria unmet, a draft newer than the
    // issued major - and this sweep runs inside that render, after it. Writing
    // `false` here undid all of it.
    //
    // MEASURED: the pricing-approval request correctly disabled itself because
    // a newer draft existed, printed the sentence saying so, and was re-enabled
    // by this line. The screen said "issue it first" on a live button.
    // Verification 20: two writers of one property, and this one ran last.
    //
    // The inert CLASS still toggles both ways, because that is purely this
    // sweep's own marker and nothing else writes it.
    // ── STEADY_1 item 2 (John's rulings of 2026-11-30): ONE WRITER PER CONTROL ──
    //
    // The line above this block used to be `if (notMine) el.disabled = true`:
    // one way only. A pass with "not mine" during a load followed by one with
    // "mine" therefore left a button disabled that its own render had enabled,
    // with nothing in flight (the K10 start finding), and React's render had
    // no reason to write it again.
    //
    // GROUP 1: React renders a `disabled` prop for the control and applies
    // canEditFields() itself, the function this door asks. It carries
    // data-react-door and the sweep does not touch it at all.
    if (el.hasAttribute(REACT_DOOR_ATTR)) continue
    // GROUP 2: everything else is written both ways, AS ITS OWN WRITE. The
    // sweep re-enables only a control it disabled itself, recorded as
    // data-door-disabled, exactly as the tabindex restore below records what it
    // changed so it cannot invent one. Unconditional `disabled = notMine` would
    // undo every render that disables a button for a business reason: the
    // Next Stage gate is written by refreshOppNextStageButton and this sweep
    // runs after it in the load, which is the U11 defect the comment above
    // records.
    if (notMine) {
      if (!el.disabled) { el.disabled = true; el.setAttribute(DOOR_DISABLED_ATTR, '') }
    } else if (el.hasAttribute(DOOR_DISABLED_ATTR)) {
      el.disabled = false
      el.removeAttribute(DOOR_DISABLED_ATTR)
    }
    el.classList.toggle('is-inert-action', notMine)
    if (el.tagName === 'A') el.setAttribute('tabindex', notMine ? '-1' : '0')
  }
  // ── A CONTROL THAT IS NOT A CONTROL ELEMENT ─────────────────────────
  //
  // Measured after the re-run landed: 28 controls remained reachable on an
  // unowned record and NOT ONE was an input. They are divs, spans and labels
  // with their own handlers - the ring-radio structure picker, the tickable
  // criterion rows - and disabling inputs cannot touch them. The interaction
  // proof confirmed the ring-radio still RESPONDED, took focus, and drove 1364
  // mutations on a record the user does not own.
  //
  // FOUND BY WHAT THEY ARE, not by name, for the same reason R3 gave for
  // actions: a list of class names is an enumeration the next widget escapes,
  // and `.ring-radio` is exactly the widget that escaped the CSS list.
  //
  // The existing `is-inert-action` class already carries the pointer-events
  // and opacity treatment under `.is-not-mine`, so this needs no new CSS.
  for (const el of view.querySelectorAll('*')) {
    if (el.matches(NATIVE_CONTROL_SELECTOR)) continue
    if (el.matches(NON_ACTION_SELECTOR) || el.closest(NON_ACTION_SELECTOR)) continue
    // ── A CONTAINER OF CONTROLS IS NOT A CONTROL ────────────────────────
    //
    // A REGRESSION THIS LOOP ITSELF CAUSED, found by walking the ancestor
    // chain of a control that had gone dead and fixed here rather than left.
    //
    // Tab panels carry tabindex="0" as a scroll and focus affordance (see the
    // pane setup above), so `tabindex >= 0` matched `#opp-tab-commercial`, and
    // `.is-not-mine .is-inert-action { pointer-events: none }` then killed the
    // WHOLE Commercials panel by inheritance: every control inside it, the
    // disclosure toggle that must stay alive, and the panel's own tab stop.
    //
    // It also FLATTERED THE MEASUREMENT. "mouse reachable: 0" was partly a
    // blanket container kill rather than controls being treated, which is the
    // shape where a number improves while the screen gets worse.
    //
    // The test is structural and needs no list: a control does not CONTAIN
    // other controls. A ring-radio holds text; a panel holds inputs.
    if (el.querySelector(NATIVE_CONTROL_SELECTOR)) continue
    const role = el.getAttribute('role')
    // Declared as content rather than as a control: not a widget, whatever
    // class it carries.
    if (role && NON_WIDGET_ROLES.has(role)) continue
    const ti = el.getAttribute('tabindex')
    const inlineHandler = el.getAttributeNames().some((a) => a.startsWith('on'))
    const isWidget = (role && WIDGET_ROLES.has(role)) || (ti !== null && Number(ti) >= 0) || inlineHandler
    if (!isWidget) continue
    if (notMine) {
      // The prior tabindex is recorded so the restore cannot invent one. An
      // element that never carried the attribute gets it removed, not set to 0.
      if (!el.hasAttribute('data-door-ti')) el.setAttribute('data-door-ti', ti === null ? '' : ti)
      el.setAttribute('tabindex', '-1')
      el.setAttribute('aria-disabled', 'true')
      el.classList.add('is-inert-action')
    } else if (el.hasAttribute('data-door-ti')) {
      const prior = el.getAttribute('data-door-ti')
      if (prior === '') el.removeAttribute('tabindex')
      else el.setAttribute('tabindex', prior)
      el.removeAttribute('data-door-ti')
      el.removeAttribute('aria-disabled')
      el.classList.remove('is-inert-action')
    }
  }

  // Re-armed on every application so leaving the view, or arriving at a record
  // that IS yours, tears the observer down rather than leaving it sweeping.
  // The observer needs a stable handle, and a ROOT is one - it re-sweeps the
  // same element rather than looking an id up again. Passing `viewIdOrRoot`
  // rather than the old `viewId` is not cosmetic: `viewId` no longer exists in
  // this scope, and reading it would have been an undefined global that only a
  // browser would have found. The pure suite caught it on the first run.
  if (!doorSweeping) armDoorObserver(viewIdOrRoot, notMine)
  for (const el of view.querySelectorAll(EDIT_OPENING_SELECTOR)) {
    // Removed from the tab order rather than left focusable-but-dead: a control
    // you can Tab to and press Enter on is not read-only, it is a slower dead
    // end. Restored to 0 rather than removed, because that is what these
    // elements carry when they are live.
    el.setAttribute('tabindex', notMine ? '-1' : '0')
    el.setAttribute('aria-disabled', notMine ? 'true' : 'false')
  }
}

function renderOppReadOnlyBanner(notMine) {
  const el = document.getElementById('opp-readonly-banner')
  if (!el) return
  if (!notMine) { el.innerHTML = ''; return }
  el.innerHTML = `
    <div class="freeze-banner">
      <p class="label" style="margin-bottom:6px">Read only &middot; another user's record</p>
      <p style="font-size:14px;margin:0">${escHtml(OWNERSHIP_REFUSAL_TEXT)}</p>
    </div>`
}

// A track name is free text on a configuration row, so it is not safe in an id
// or a selector as written. One helper, used by the row and by the jump, so the
// two cannot disagree about what the id is.
function trackKey(track) {
  return String(track ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
}

// F2's jump-to-decide. Moves to the row and puts focus on its Approve button,
// so the affordance works for a keyboard as well as a pointer: scrolling
// somebody to a control they then have to hunt for is half an answer.
window.jumpToDecide = function (key) {
  const row = document.getElementById(`opp-decide-${key}`)
  if (!row) return
  row.scrollIntoView({ block: 'center', behavior: 'smooth' })
  row.classList.add('is-jump-target')
  setTimeout(() => row.classList.remove('is-jump-target'), 1600)
  row.querySelector('.btn-accept')?.focus({ preventScroll: true })
}

// ── MAIN: A PRICING APPROVAL IN FLIGHT, STATED WHERE THE FREEZE IS NOT ────
//
// Its own banner rather than the frozen one, because the two say opposite
// things about the record: a transition request FREEZES it, and this does not.
// Rendering a pricing approval in the freeze banner would tell the reader the
// record is locked when it is deliberately still editable.
function renderOppPricingApprovalBanner(recordId) {
  const el = document.getElementById('opp-review-banner')
  if (!el) return
  if (!oppPendingReview) { el.innerHTML = ''; return }
  const req = oppPendingReview
  const decided = new Map((req.decisions ?? []).map(d => [d.track, d]))
  const mayDecide = new Set(req.may_decide ?? [])
  const rows = (req.required ?? []).map((t) => {
    const d = decided.get(t)
    // ── R-L4: THE THREE STATES, AND THIS PANEL HOLDS THE MIDDLE ONE ─────
    //
    // A submitted-but-unsigned major lives here. "Awaiting approval" rather
    // than "Waiting", so the word matches the version card's badge and the
    // headline's absence: one vocabulary for one fact across three surfaces.
    //
    // ONLY THIS BANNER. `renderOppFreezeBanner` carries the identical
    // expression and keeps "Waiting", because it is about a STAGE MOVE and not
    // about a version. The edit tool refused the first attempt as ambiguous
    // across the two, which is the refusal doing its job.
    const state = d ? (d.decision === 'approved' ? 'Approved' : 'Rejected') : 'Awaiting approval'
    // Same authorisation marker as the stage banner, for the same reason: an
    // approver is a non-owner, and the sweep must let through exactly what the
    // server authorised and nothing else in this banner.
    const buttons = d || !mayDecide.has(t) ? '' :
      `<button class="btn-sm btn-primary btn-accept" data-decision-track="${escHtml(t)}" onclick="decideRequest('${req.id}','${escHtml(t)}','approved','${recordId}')">Approve</button>`
    const reject = d || !mayDecide.has(t) ? '' :
      `<button class="btn-sm btn-ghost" data-decision-track="${escHtml(t)}" onclick="decideRequest('${req.id}','${escHtml(t)}','rejected','${recordId}')">Reject</button>`
    return `<div class="data-row sa-decision-row" id="opp-decide-${escHtml(trackKey(t))}">`
      + `<span class="sa-track">${escHtml(t)}</span>`
      + `<span class="sa-approval-meta">${state}${d?.decided_at ? ' ' + formatDate(d.decided_at) : ''}</span>`
      + `<span class="sa-why"></span><span class="sa-act">${buttons}</span><span class="sa-act">${reject}</span></div>`
  }).join('')
  el.innerHTML = `
    <div class="freeze-banner review-banner">
      <p class="label" style="margin-bottom:6px">Pricing approval requested
        <button class="btn-text appr-refresh" type="button" onclick="refreshOppRequestState('${recordId}')"
          title="Re-read this request.">Refresh</button></p>
      <p style="font-size:14px;margin:0 0 10px">
        <strong>${escHtml(req.version_label ?? 'The submitted version')}</strong> is awaiting
        Proposal/Pricing approval.
        <em>The record is not frozen: work continues while this is decided.</em></p>
      <!-- ── U5: WHEN IT WAS RAISED ──────────────────────────────────────
           2026-09-04. "Waiting" with no timestamp cannot answer the only
           question a person waiting actually has, which is whether to chase.
           Read against the clock in the corner it becomes one: raised at 09:14,
           screen says 11:40. -->
      <p class="sa-approval-meta" style="margin:0 0 10px">Request raised
        ${escHtml(formatDateTime(req.requested_at))}</p>
      ${rows}
      <div id="opp-review-feedback" data-decision-feedback style="margin-top:10px"></div>
      ${req.requested_by_is_me ? `<button class="btn-sm btn-ghost" style="margin-top:10px"
        onclick="withdrawRequest('${req.id}','${recordId}')">Withdraw this request</button>` : ''}
    </div>`
}

function renderOppFreezeBanner(recordId) {
  const el = document.getElementById('opp-freeze-banner')
  if (!el) return
  if (!oppOpenRequest) { el.innerHTML = ''; return }
  const req = oppOpenRequest
  const decided = new Map((req.decisions ?? []).map(d => [d.track, d]))
  // ── DECISION CONTROLS ONLY WHERE A DECISION IS POSSIBLE. Round 41 item B ─
  //
  // The walk saw Approve and Reject rendered for the REQUESTER, who can never
  // decide their own request. The refusal was correct and it arrived after the
  // click, which is the same shape as W1 one screen along.
  //
  // ONE LOADED VALUE, and it is the server's. `may_decide` is computed by the
  // route with mayDecide - the SAME function the decide route enforces with - so
  // a track offered here is a track that route will accept, and a track hidden
  // here is one it would have refused. The client tests nothing: fetching
  // track_approvers and re-deriving the rule would be two readers of it, and the
  // screen's copy is the one nobody exercises against a real refusal.
  const mayDecide = new Set(req.may_decide ?? [])
  const rows = (req.required ?? []).map((t) => {
    const d = decided.get(t)
    const state = d ? (d.decision === 'approved' ? 'Approved' : 'Rejected') : 'Waiting'
    // ── `data-decision-track` IS THE SERVER'S ANSWER, CARRIED ─────────────
    //
    // These two strings are only ever inserted inside the `mayDecide.has(t)`
    // branch below, so the attribute exists exactly when the server said this
    // identity may decide this track - it is not a style, a class, or a
    // property of the banner.
    //
    // The read-only sweep exempts it. That matters because an APPROVER IS
    // ALWAYS A NON-OWNER: R3 blocked every action for a non-owner, which is
    // right for Mark Closed Lost and wrong for the one action an approver
    // exists to take. Keyed to the authorisation rather than to a CSS class,
    // because a class-based exemption is an enumeration the next control
    // escapes - which is the mistake R3 itself was fixing.
    const approveBtn = `<button class="btn-sm btn-primary btn-accept" data-decision-track="${escHtml(t)}" onclick="decideRequest('${req.id}','${escHtml(t)}','approved','${recordId}')">Approve</button>`
    const rejectBtn = `<button class="btn-sm btn-ghost" data-decision-track="${escHtml(t)}" onclick="decideRequest('${req.id}','${escHtml(t)}','rejected','${recordId}')">Reject</button>`
    // A WAITING TRACK YOU CANNOT DECIDE STILL SAYS SO, rather than showing a
    // bare "Waiting" beside three tracks that have buttons. Silence there reads
    // as a screen that has not loaded.
    // ── U6: THE USEFUL FACT, NOT A DEAD-END STATUS ───────────────────────
    //
    // Ruled 2026-09-04. "Waiting - you raised this request" tells the requester
    // something they already know and nothing they can act on. WHEN it was
    // raised is the fact a person actually wants while waiting, and it is the
    // one the clock makes usable: "raised at 09:14" against a screen reading
    // 11:40 is an answer about whether to chase.
    //
    // "Not yours to decide" STAYS for a non-approver, because that one explains
    // an absence: it says why there is no button, which is not a dead end.
    const why = d || mayDecide.has(t) ? ''
      : `<span class="sa-approval-meta">${escHtml(req.requested_by_is_me
        ? `Request raised ${formatDateTime(req.requested_at)}`
        : 'Not yours to decide')}</span>`
    // ── FIVE CELLS, ALWAYS, SO THE COLUMNS LINE UP ───────────────────────
    //
    // Internal review item 2(a). The rows were `.data-row`, which is flex with
    // space-between, so every row laid itself out independently and each
    // Approve landed at whatever x the text before it happened to end at. The
    // buttons were at three different positions down one short list.
    //
    // Emitting the empty cells matters as much as the grid: a row whose track
    // is already decided has no buttons, and skipping its cells would let the
    // NEXT row's Approve slide left into column 4's space.
    //
    // F2: the row keeps its id so the prompt above can move to it, keyed
    // through the same helper so a track named with a space cannot produce a
    // broken selector.
    return `<div class="data-row sa-decision-row" id="opp-decide-${escHtml(trackKey(t))}">`
      + `<span class="sa-track">${escHtml(t)}</span>`
      + `<span class="sa-approval-meta">${state}</span>`
      + `<span class="sa-why">${why}</span>`
      + `<span class="sa-act">${d || !mayDecide.has(t) ? '' : approveBtn}</span>`
      + `<span class="sa-act">${d || !mayDecide.has(t) ? '' : rejectBtn}</span>`
      + `</div>`
  }).join('')

  // ── F2: AN APPROVAL IS WAITING FOR YOU ─────────────────────────────────
  //
  // Shown ONLY to somebody who can actually decide a track that is still
  // outstanding on THIS request. Ruled: not to non-approvers, and not for
  // tracks already decided.
  //
  // `may_decide` is the server's, computed by the route with mayDecide, the
  // same function the decide route enforces with. The client tests nothing:
  // re-deriving the rule here would be a second reader of it, and the screen's
  // copy is the one nobody exercises against a real refusal (Verification 43).
  //
  // In the EXISTING banner rather than a new one, so it inherits what the
  // banner already gets right: it sits above the tab strip, so it is on every
  // tab without a second render, and it is rebuilt by every load, so a refresh
  // shows it or stops showing it without a special case.
  const outstanding = (req.required ?? []).filter((t) => !decided.has(t) && mayDecide.has(t))
  const waitingForYou = outstanding.length ? `
    <p class="appr-waiting" style="margin:0 0 10px">
      <strong>An approval is waiting for you.</strong>
      ${escHtml(outstanding.length === 1
        ? `The ${outstanding[0]} track is yours to decide.`
        : `${outstanding.length} tracks are yours to decide: ${outstanding.join(', ')}.`)}
      <button class="btn-sm btn-primary btn-accept" type="button"
        onclick="jumpToDecide('${escHtml(trackKey(outstanding[0]))}')">Go to decide</button>
    </p>` : ''
  const met = req.criteria === 'met'
  el.innerHTML = `
    <div class="freeze-banner">
      <!-- ── W-B: a refresh, not a poll. Round 41, seventh walk ────────────
           walk65 saw a stale banner after the approver decided, until a manual
           refresh. Two sessions on one record and no live channel between them.

           A CONTROL RATHER THAN A TIMER, ruled. Polling would hide the staleness
           instead of removing it, put a request every few seconds against every
           open record, and still be stale between ticks. One control that says
           what it does is honest about the fact that this screen does not know.
           Polling is a named later item if this grates. -->
      <p class="label" style="margin-bottom:6px">Frozen &middot; awaiting approval
        <button class="btn-text appr-refresh" type="button"
          onclick="refreshOppRequestState('${recordId}')"
          title="Re-read this request. Another person may have decided since this screen loaded.">Refresh</button></p>
      ${waitingForYou}
      <p style="font-size:14px;margin:0 0 10px">A move to <strong>${escHtml(req.to_stage)}</strong> is
        waiting on approvals. Nothing on this record can be edited until every track has approved,
        someone rejects, or the request is withdrawn.</p>
      <p class="${met ? 'msg-success' : 'msg-error'}" style="margin:0 0 10px">
        ${met ? 'Exit criteria met.' : 'Exit criteria NOT EVALUATED.'}
        ${escHtml(req.criteria_note ?? '')}</p>
      ${(req.criteria_blockers ?? []).length
        ? `<ul class="msg-error" style="margin:0 0 10px;padding-left:18px">${
          req.criteria_blockers.map(b => `<li>${escHtml(b.label ?? b.field ?? b.requirement_type)}</li>`).join('')}</ul>`
        : ''}
      <!-- R6: WHAT IS BEING ASKED FOR, in the same words the requester's stage
           panel uses. It is not a blocker - a request exists to collect these -
           so it is stated rather than listed as a fault. Both screens read one
           sentence from computeBlocking. -->
      ${(req.approval_notes ?? []).length
        ? `<p class="appr-what" style="margin:0 0 10px">${
          req.approval_notes.map(n => escHtml(n)).join('<br>')}</p>`
        : ''}
      ${rows}
      <div id="opp-request-feedback" data-decision-feedback style="margin-top:10px"></div>
      <button class="btn-sm btn-ghost" style="margin-top:10px"
        onclick="withdrawRequest('${req.id}','${recordId}')">Withdraw request</button>
    </div>`
}

function renderOppAdvanceControl(el, recordId, currentStage, stages) {
  // The banner is at the top of the record; the stage panel points at it rather
  // than rendering a second copy, which would be two readers of one request.
  if (oppOpenRequest) {
    const req = oppOpenRequest
    el.innerHTML = `
      <p class="muted" style="font-size:14px">This record is frozen while a move to
        <strong>${escHtml(req.to_stage)}</strong> is decided. The request, its exit-criteria state
        and the approve controls are at the top of this record.</p>`
    return
  }

  const next = nextStageAfter(stages, currentStage)
  if (!next) {
    const row = (stages ?? []).find(s => s.stage_name === currentStage)
    el.innerHTML = row?.is_terminal
      ? `<p class="muted" style="font-size:14px">${escHtml(currentStage)} is a closed state. Nothing further to move toward.</p>`
      : '<p class="muted" style="font-size:14px">This record has reached the final stage.</p>'
    return
  }
  // Round 29 Phase 3: BOTH CONTROLS HAVE MOVED to the tab line. What remains
  // here is the sentence telling the reader where the record can go, which is
  // information about this stage and belongs in this stage's panel.
  //
  // A STALE MEASUREMENT IS CORRECTED RATHER THAN INHERITED. This block
  // previously carried "Phase 2 measured the eight-tab strip at 876px in 876px,
  // zero margin, so a ninth control there would overflow it at 1240px", and
  // that is why Mark Closed Lost was put here in the first place. Round 29
  // Phase 0 measured the strip again: nine tabs total 832px in 876px, leaving
  // 683px free at 1240 and 564px at 1920, and Test Bed already carries three
  // controls in a strip with 33px free. The number that decided this placement
  // was wrong, and leaving it written here would have the next round re-derive
  // the same conclusion from it.
  el.innerHTML = `
    <p class="muted" style="font-size:14px;margin-bottom:16px">Request <strong>${escHtml(next)}</strong> from the control on the tab row. The record freezes until every track has decided.</p>`
}

// Losing a deal, Round 21 Phase 7.
//
// Uses requestChangeReason rather than a second modal, so the focus trap,
// the Escape handling and the stays-open-on-failure behaviour are the ones
// INTERACTION_STANDARDS.md Section 4 already governs. Test Bed's precedent
// for a destructive action is confirm-delete-modal, a bare confirm; the
// precedent for an action needing a reason is this dialogue. Losing a deal
// is both, and this is the one that already carries a reason.
//
// Irreversible today, and the wording says so, because whether a loss can be
// reopened is still an open decision in OPPORTUNITY_DESIGN.md. When that is
// decided the wording changes; until then it must not imply an undo that
// does not exist.
window.openCloseLostPrompt = async (recordId, currentStage) => {
  const reasons = await api('GET', '/api/closed-lost-reasons')
  if (!reasons.ok) {
    // Round 29 Phase 3: repointed. This wrote to #transition-feedback, which
    // lived inside the stage panel and no longer exists now the control is on
    // the tab row. The `if (fb)` guard meant it would not have thrown; it
    // would have reported a failure to nothing, which is the worse half of
    // that pair.
    const fb = document.getElementById('opp-next-stage-feedback')
    if (fb) fb.innerHTML = '<p class="msg-error">Could not load the Closed Lost reasons.</p>'
    return
  }
  window.requestChangeReason({
    heading: 'Mark this opportunity Closed Lost',
    contextLabel: 'Stage at which it is being lost',
    contextValue: currentStage,
    choiceLabel: 'Reason (required)',
    choices: (reasons.data ?? []).map(r => ({ value: r.id, label: r.label })),
    promptLabel: 'Notes (optional)',
    confirmLabel: 'Mark Closed Lost',
    // Stated on the screen, not only in a comment. Whether a loss can be
    // reopened is an open decision in OPPORTUNITY_DESIGN.md, so today it
    // cannot be, and the dialogue must not imply an undo that does not
    // exist. When that decision lands, this line changes with it.
    warning: 'This cannot be undone. A closed deal cannot be reopened or moved to another stage.',
    emptyReasonError: 'A reason is required to close a deal as lost.',
    // Round 22 Phase 3: the real id of the control that opened this. It was
    // 'opp-stage-transition', which matches nothing: the generated ids all
    // carry the stage key, as `opp-stage-transition-${key}`. getElementById
    // returned null and the `?.focus()` swallowed it, so cancelling this
    // dialogue dropped focus silently. Same family as Round 21 Phase 7's
    // element ids built from a stage name: an id that resolves in the mind
    // and not in the document.
    //
    // It points at the button rather than that container, because the
    // container is a <div> with no tabindex and .focus() on one is a no-op:
    // fixing the id alone would have replaced a silent failure with a
    // quieter one.
    // Round 29 Phase 3: the id lost its stage suffix when the button moved to
    // the tab row, where there is one button rather than one per stage. Round
    // 22 Phase 3 fixed this exact line once already, for the same reason: an
    // id that resolves in the mind and not in the document, whose failure is
    // swallowed by an optional call. Moving a control renames it, and every
    // reference to the old name is a silent failure waiting.
    returnFocusTo: 'opp-close-lost-btn',
    onConfirm: async (note, reasonId) => {
      const result = await api('POST', `/api/opportunities/${recordId}/close-lost`, { reason_id: reasonId, note })
      return { ok: result.ok, error: result.data?.error }
    },
    // Round 22 Phase 3: a lost deal lands on Reference, carried through the
    // SAME one-shot an advance uses rather than a second switch call here.
    //
    // Reference because a lost deal is not a stage you work in, which is the
    // same reasoning that keeps Closed Lost out of the tab strip, and because
    // Reference is where you look to see what happened. Landing on the stage
    // it died at would show exit criteria for a transition that will never
    // happen.
    //
    // Set BEFORE the reload, since the reload is what consumes it.
    onDone: async () => {
      oppLandOnTabAfterLoad = 'reference'
      await loadOpportunityDetail(recordId)
    },
  })
}

// The green dot on the tab matching the record's REAL stage, mirroring
// markTbCurrentStageTab. It matters more here than on Test Bed, because
// Opportunity's stage names are not obviously ordered: Solution Alignment
// and Evaluation give a reader no clue which comes first, so without the
// dot the strip says nothing about where the record actually is.
function markOppCurrentStageTab(currentStage) {
  document.querySelectorAll('#opp-detail-tabs .detail-tab[data-opp-stage-tab]').forEach(btn => {
    const isCurrent = btn.dataset.oppStageTab === currentStage
    let dot = btn.querySelector('.opp-tab-current-dot')
    if (isCurrent && !dot) {
      dot = document.createElement('span')
      dot.className = 'sa-dot opp-tab-current-dot'
      // display:inline-block set explicitly, not left to .sa-dot: that
      // class's width and height only take effect inside a flex container,
      // and a <button> is not one. The same trap markTbCurrentStageTab
      // documents.
      dot.style.cssText = 'background:var(--green);margin-right:6px;display:inline-block'
      btn.prepend(dot)
    } else if (!isCurrent && dot) {
      dot.remove()
    }
  })
}

// A real click on the tab row is the user picking a tab. Wired here rather
// than inside createTabStrip because the shared factory serves Test Bed's
// strip too, and that one already has its own flag.
document.getElementById('opp-detail-tabs')?.addEventListener('click', e => {
  const btn = e.target.closest('.detail-tab')
  if (!btn) return
  oppUserPickedTab = true
  // A stage tab loads its own panel on open, rather than every panel being
  // populated up front. Six stages times two fetches on every record open is
  // work nobody asked for, and Test Bed loads per tab for the same reason.
  const stage = btn.dataset.oppStageTab
  if (stage && currentOppDetailId) {
    loadOppStageTab(currentOppDetailId, stage, currentOppStage, currentOppStages)
  }
})

// Test Bed detail tabs (Reference / Commercials / 8 stage tabs) - same
// static-tab-bar-wired-once pattern as Opportunity's above.
//
// tbUserPickedTab (Round 5 Phase 7, 2026-08-17): a real race found by
// testing, not assumed safe. renderTestBedDetail's own load sequence
// does two real, awaited network round-trips (fetchStages,
// loadTerminusStaffIfNeeded) after the page and its tab bar are already
// visible and clickable, before its own unconditional switchTbTab
// ('reference') call runs - a real user clicking a stage tab in that
// window (the tab buttons are static HTML, clickable the instant the
// view itself is shown, well before that data has necessarily finished)
// had their click silently overwritten moments later when the page's
// own default-to-Reference call finally ran, confirmed live: the
// stage tab's content loaded correctly in the background, but the
// panel stayed hidden, Reference stayed shown. Fixed by tracking
// whether the user has genuinely clicked a tab since the current load
// began; the auto-switch-to-Reference is skipped if so, deferring to
// their real choice instead of quietly discarding it. Reset to false at
// the start of every loadTestBedDetail call, so a genuinely new
// navigation (a different Test Bed, or the existing save-triggered
// reload behaviour, both pre-existing and unchanged) still defaults to
// Reference exactly as before - this only protects a click that
// happens to race ahead of that same load's own completion.
const ARROW_NAV_TYPES = new Set(['text', 'email'])

function isArrowNavField(el) {
  if (!el || el.tagName !== 'INPUT') return false
  if (!ARROW_NAV_TYPES.has(el.type)) return false
  if (el.disabled) return false
  return el.offsetParent !== null
}

document.addEventListener('keydown', e => {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
  // A modified arrow is somebody else's shortcut, not this.
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
  const el = e.target
  if (!isArrowNavField(el)) return

  // SCOPE. Every focus-trapping dialog in this app carries .modal-backdrop -
  // Park, the two Account modals, New Lead, the inline buyer contact, the
  // change-reason dialogue, New Test Bed. Scoping to the nearest one means
  // arrow navigation can never carry focus out of a trapped dialog, which is
  // the same confinement INTERACTION_STANDARDS Section 4 already requires of
  // Tab. Written against the shared container rather than against a list of
  // dialog ids, so a dialog added later is covered without being enumerated.
  const scope = el.closest('.modal-backdrop') ?? document

  // Candidates include readonly fields, so one can be navigated OUT of.
  const fields = [...scope.querySelectorAll('input')].filter(isArrowNavField)
  const i = fields.indexOf(el)
  if (i === -1) return

  // Always swallow the key on an eligible field, whether or not a move
  // follows. A bare up or down in a single-line input jumps the caret to the
  // start or end of the value, so letting it through at the ends of a form
  // would make the last field behave differently from every other one.
  e.preventDefault()

  // Readonly fields are not landing targets: the ten computed Deal Sheet cost
  // figures would otherwise be stops on a route through fields a person can
  // actually type in. Step past them rather than skipping a single neighbour,
  // since they occur in runs.
  const step = e.key === 'ArrowDown' ? 1 : -1
  for (let j = i + step; j >= 0 && j < fields.length; j += step) {
    if (fields[j].readOnly) continue
    fields[j].focus()
    // Caret to the end, matching what focusing a field by Tab does, rather
    // than leaving it wherever the previous field's offset happened to be.
    try { fields[j].setSelectionRange(fields[j].value.length, fields[j].value.length) } catch { /* not selectable */ }
    return
  }
  // Deliberately no wraparound. Tab does not wrap at the end of a form and
  // neither does this; the last field simply stays put.
})

// ── API ───────────────────────────────────────────────────────────────────────
async function api(method, path, body) {
  if (!currentSession) return { ok: false, data: { error: 'not authenticated' } }
  // Content-Type: application/json only set when there's a real body -
  // Fastify's JSON body parser rejects an empty body under that header
  // (FST_ERR_CTP_EMPTY_JSON_BODY), which silently broke every bodyless
  // POST (createFromContact's + Create was the one real call site).
  const headers = { Authorization: `Bearer ${currentSession.access_token}` }
  if (body) headers['Content-Type'] = 'application/json'
  // Round 10 Phase 5A: a network-level failure must return {ok:false}, not
  // reject. fetch() rejects on a dropped connection, an offline client or an
  // aborted request, and this function had no catch - so every caller's
  // `if (!result.ok)` branch was unreachable in exactly the case it was
  // written for, and the await threw instead. That was survivable while a
  // failed load simply left the previous content on screen. It stopped being
  // survivable the moment this round added a synchronous pending state: the
  // throw skipped the error branch, nothing cleared the marker, and the
  // panel sat on "Loading ..." permanently - the precise
  // permanently-static-UI outcome the phase was told not to produce.
  // Found by aborting the requests deliberately, not by reasoning.
  let res
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined
    })
  } catch (err) {
    return { ok: false, status: 0, data: { error: 'Network request failed. Check your connection and try again.' } }
  }
  // A non-JSON body (a proxy error page, a 502 from infrastructure) must
  // not throw here either, for the same reason.
  let data = null
  try {
    data = await res.json()
  } catch {
    data = { error: `Unexpected response from the server (HTTP ${res.status}).` }
  }
  // ── THE REVISION HANDSHAKE, IN ONE PLACE. Round 41, walk finding 1 ──────
  //
  // Every response that carries a new revision updates the number the client
  // sends with its next write. HERE rather than at each call site, and that is
  // the whole fix: oppPatch did it correctly and nineteen other call sites did
  // not, so the record advanced under the user's own hand while the Commercials
  // tab kept a number from before and refused its own save.
  //
  // A PER-CALL-SITE RULE IS ONE A NEW ROUTE CAN BE ADDED WITHOUT. This cannot
  // be forgotten by the next route, because the next route does not have to
  // remember anything.
  if (res.ok) noteRevisionFromResponse(path, data)
  return { ok: res.ok, status: res.status, data }
}

// Scoped to the opportunity currently on screen, because that is the only
// record whose revision this client tracks. A response about another record is
// not this record's revision, and matching on the path is what tells them apart.
// ── THE PULSE IS NOT A READ OF THE RECORD. F4, 2026-09-02 ─────────────────
//
// Found by the calibration failing, not by review, and it is Architecture 8:
// the poll builds on this hook and did not exercise the branch it relies on.
//
// /records/:id/pulse answers `revision_number`, so this hook ADOPTED it - and
// as a 'write', because a write's response is what carries that spelling. The
// held revision therefore advanced to the new number before the poll compared
// against it, so `seen === oppLoadedRevision` was true on every tick and THE
// POLL COULD NEVER FIRE. Measured: the held revision went 1 -> 2 with zero
// re-reads.
//
// Excluding it is the fix rather than renaming the field, because the reason is
// a fact about what the pulse IS: a liveness probe that reads nothing the screen
// renders. Adopting from it would mean the page holds a revision it never
// loaded, which is worse than the poll not firing - the next save would be sent
// against a number the screen has never seen.
const PULSE_PATH = /\/records\/[^/]+\/pulse$/

function noteRevisionFromResponse(path, data) {
  if (PULSE_PATH.test(String(path).split('?')[0])) return
  // ── THE APPROVAL PAGE JOINS THE HANDSHAKE. Round 41 walk item F ─────────
  //
  // It reports the revision under `meta.revisionNumber` rather than
  // `revision_number`, so every response it ever returned fell out of the guard
  // below and the one loaded revision this app keeps was never told. The walk
  // saw 26 against a record at 54.
  //
  // The ROUTE is not stale: it reads the latest revision at request time. What
  // was stale is a page rendered once and never told the record had moved, and
  // the mechanism for being told already existed and did not cover this shape.
  //
  // Normalised HERE, in the one function that already owns "what revision are we
  // at", rather than by giving the approval page its own tracker. Verification
  // 20: a second reader of the loaded revision is the thing this function exists
  // to prevent.
  // ── THE THIRD KEY. Round 41, fourth walk X3 ─────────────────────────────
  //
  // `latest_revision_number` is what every GET carries, and this function read
  // neither it nor meta.revisionNumber. So the holder was written ONCE at record
  // load and thereafter only by this session's own writes: a record advanced by
  // anybody else left it frozen, and issuing a version was refused against a
  // number 18 revisions old. Record at 24, version would have recorded 6.
  //
  // The version path was never a second reader. It sends
  // window.getOppLoadedRevision() like every other write. The gap was that a
  // READ could not update the one holder, which is why the fix is one line in
  // one reader rather than another route added to a list.
  //
  // THREE SPELLINGS OF ONE FACT, and naming all three here is the point: a write
  // answers `revision_number`, the approval page answers `meta.revisionNumber`,
  // and a read answers `latest_revision_number`. Each was correct in its own
  // route and none of them agreed.
  //
  // ── AND `revision_number` IS NO LONGER ONE OF THEM. T4, 2026-09-02 ──────
  //
  // A bare `revision_number` is AMBIGUOUS: a `deal_sheet_versions` row has one
  // too, and it means the revision the version was TAKEN at. Measured:
  // `POST /deal-sheet-versions/:vid/issue` appends a revision to the RECORD and
  // returns the version row via `.select()`, so the response carried
  // `record_id` - passing the guard below - AND a `revision_number` at or below
  // the current one. The forward-only rule correctly rejected it, and the
  // holder was left exactly one revision behind. The next save of either kind
  // was refused with "This record changed since the screen loaded".
  //
  // THE CORRECTNESS IS AT THE READER, NOT THE N WRITERS. Ruled by the business,
  // and it is the round's recurring shape one more time: a rule that every
  // route must remember to omit or translate a field is a rule that will be
  // broken by the next route. So the hook DEMANDS a name that means only one
  // thing, and a version-shaped response simply does not match.
  //
  //   record_revision_number   only a record-ADVANCING response sets it
  //   latest_revision_number   only a record READ sets it
  //   meta.revisionNumber      the approval page's read, same fact
  //
  // A version row can carry none of the three.
  const advanced = data?.record_revision_number
  const read = data?.latest_revision_number ?? data?.meta?.revisionNumber
  const rev = Number.isInteger(advanced) ? advanced : read
  if (!Number.isInteger(rev)) return
  if (!currentOppDetailId) return
  // The response may name its own record. When it does, trust that; when it
  // does not, the path has to mention the record we are tracking.
  const named = data?.record_id
  if (named ? named !== currentOppDetailId : !String(path).includes(currentOppDetailId)) return
  // 'read' when nothing ADVANCED the record: that is a GET reporting where the
  // record actually is, which is the case that must warn. A write's own
  // response is this session catching up with itself.
  window.setOppLoadedRevision(rev, { source: Number.isInteger(advanced) ? 'write' : 'read' })
}

// ── "Mine" toggle ─────────────────────────────────────────────────────────────
// Read access is team-wide (records_select etc. broadened 2026-08-12);
// this is a client-side filter on top of that, not a security boundary -
// the boundary is still entirely in RLS. Default off (show everything).
// Filters against records.owner_id (present on every list row already),
// not anything in payload, so it works identically across every screen
// that uses it.
function filterMine(records, mineOnly) {
  if (!mineOnly) return records
  const myId = currentSession?.user?.id
  return records.filter(r => r.owner_id === myId)
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function daysAgo(dateStr) {
  const days = Math.floor((Date.now() - new Date(dateStr)) / 86400000)
  if (days === 0) return 'Today'
  if (days === 1) return '1 day'
  return `${days} days`
}

// ── R7: BOTH DELEGATE. ONE IMPLEMENTATION, IN src/lib/format-dates.js ────
//
// Phase 0 censused sixteen sites producing seven shapes, and these two fed
// nineteen of the call sites between them. They are kept as names because
// nineteen callers read better than nineteen edits, and because a delegate
// that cannot drift is the point - the body is one line and there is nothing
// in it to get wrong.
//
// The bundle loads before this file (index.html: terminus-react.js then
// app.js), so the published functions are there by the time anything calls
// these. The fallback returns the value unchanged rather than inventing a
// second format: if the bundle ever fails to load, a raw value is a visible
// fault, and a quietly-different format is not.
function formatDate(dateStr) {
  if (!dateStr) return '--'
  return (window.tmsFormatDate ? window.tmsFormatDate(dateStr) : String(dateStr)) || '--'
}

// Date + time, for records where "when exactly" matters (Notes History)
// - distinct from formatDate(), which every date-only field (Est. Close
// Date, Key Dates, Opportunity's own Notes panel) keeps using unchanged.
function formatDateTime(dateStr) {
  if (!dateStr) return '--'
  return (window.tmsFormatTimestamp ? window.tmsFormatTimestamp(dateStr) : String(dateStr)) || '--'
}

// P5 (2026-09-11): regionForCountry is DELETED, and the finding is recorded
// rather than quietly absorbed. Its own comment above said it was "scoped to
// the New Lead creation form only", and that form is retired, so a
// comment-stripped sweep of the whole estate found the declaration and ZERO
// readers. The map itself is in git and in the prototype at
// Terminus Ops.dc.html:7510-7523.
//
// THE CAPABILITY IS GONE FROM THE ESTATE, not moved: typing a country no
// longer fills in a region anywhere. It never worked on the detail page (that
// comment recorded the reason), and the ruled batch grid has no address
// columns at all, so there is no surface here to carry it. Named for John as
// a lost capability, not rebuilt inside this phase.

// Currency label is hardcoded (2026-08-15 fix), not a real backing field
// - no currency picklist/payload key exists anywhere for Test Bed or
// Opportunity cost values, confirmed by checking every formatCost() call
// site (Test Bed's Accumulated Cost, Indicative Cost, per-unit costs;
// Opportunity's Test Bed Cost stat - all 4 share this one function, all
// were showing GBP). Corrected to USD, the currency documented for this
// same cost data elsewhere (Prototype-110826/CLAUDE.md: "Hardware Costs
// (USD/Unit)... mirrored from the Base Cost Data object", and
// PROTOTYPE_SPECIFICATION.md's own Deal sheet (USD) citation). A real per-record currency
// field is a separate, undesigned feature (new field, UI, migration
// decision) - not built here, this is a label correction only.
function formatCost(val) {
  if (val == null || val === '') return '--'
  return `USD ${Number(val).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// ── Stage definitions cache ───────────────────────────────────────────────────
const stageCache = {}

async function fetchStages(record_type) {
  if (stageCache[record_type]) return stageCache[record_type]
  const result = await api('GET', `/api/stage-definitions?record_type=${encodeURIComponent(record_type)}`)
  if (result.ok && result.data.length) {
    stageCache[record_type] = result.data  // [{stage_name, sort_order, phase}]
  }
  return stageCache[record_type] ?? []
}

// ── Terminus staff cache (2026-08-16) ───────────────────────────────────────
// Sources Terminus Lead / Commercial / Technical / Legal Authority on both
// Test Bed and Opportunity - fetched once, lazily, same pattern as
// stageCache above. Called from both renderTestBedDetail and
// renderOppDetail (app.js) before their own panel's render, since both
// need the names available synchronously by the time their field rows
// build their <select> options.
let terminusStaffCache = []

async function loadTerminusStaffIfNeeded() {
  if (terminusStaffCache.length) return
  const result = await api('GET', '/api/terminus-staff')
  if (result.ok) terminusStaffCache = result.data
}

// ── Inline qualified Contact creation from Buyer Role dropdowns
// (Round 5 Phase 9, 2026-08-17) ──────────────────────────────────────
// Shared by Test Bed and Opportunity - one implementation, matching the
// brief's own "confirmed scope, both." Orchestrates four already-proven,
// existing endpoints in sequence rather than a new backend endpoint:
// POST /contacts, POST /contacts/:id/link-account, POST
// /records/:id/transition (the exact same real gate check every other
// Qualified transition in this app goes through - "being selected as a
// buyer implies qualification" per the brief, not a shortcut that just
// marks the row qualified), then the record type's own buyer-contacts
// endpoint. Each already has its own real validation; chaining them is
// genuinely just orchestration, not a second implementation of
// anything.
// { recordType: 'test_bed' | 'opportunity', recordId, accountId, role,
//   roleId?, roleOther? }
//
// role is the DISPLAY label in both cases and is what the error messages
// name. roleId/roleOther are the Opportunity shape only, added Round 35
// Phase 5 when the four fixed slots retired: Test Bed still links by one of
// three hardcoded strings, Opportunity links by a catalog uuid or by text
// typed on the deal, and step 4 below sends whichever its record type takes.
let ibcContext = null
let ibcKeydownHandler = null

window.openInlineBuyerContactModal = async function (recordType, recordId, accountId, role, roleId, roleOther) {
  ibcContext = { recordType, recordId, accountId, role, roleId, roleOther }
  // Round 6 Phase 2 (2026-08-17): title stays "New Contact" regardless
  // of which buyer role triggered this - previously interpolated the
  // role in ("New Client Commercial Buyer"), dropped deliberately, the
  // role context still lives in the subtitle text below and in which
  // field the resulting Contact gets linked back to.
  document.getElementById('inline-buyer-contact-heading').textContent = 'New Contact'
  ;['ibc-name', 'ibc-jobrole', 'ibc-email', 'ibc-mobile', 'ibc-address', 'ibc-address2', 'ibc-city', 'ibc-postcode', 'ibc-country', 'ibc-linkedin', 'ibc-summary']
    .forEach(id => { document.getElementById(id).value = '' })
  document.getElementById('ibc-region').value = ''
  document.getElementById('ibc-source').value = ''
  document.getElementById('inline-buyer-contact-error').classList.add('hidden')

  if (!industriesCache.length) {
    const result = await api('GET', '/api/industries')
    if (result.ok) industriesCache = result.data
  }
  document.getElementById('ibc-industry').innerHTML = '<option value="">Select industry</option>' +
    industriesCache.map(i => `<option value="${i.id}">${escHtml(i.name)}</option>`).join('')
  document.getElementById('ibc-industry').value = ''

  const modal = document.getElementById('inline-buyer-contact-modal')
  modal.classList.remove('hidden')
  document.getElementById('ibc-name').focus()

  // Full focus trap (INTERACTION_STANDARDS.md Section 4), same generic
  // querySelectorAll pattern already used for the Account Details panel
  // (contact-detail.js) rather than a hardcoded field list - this form
  // has a similar field count.
  ibcKeydownHandler = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeInlineBuyerContactModal(); return }
    if (e.key !== 'Tab') return
    const focusable = [...modal.querySelectorAll('input, select, button, textarea')].filter(el => el.offsetParent !== null && !el.disabled)
    if (!focusable.length) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }
  document.addEventListener('keydown', ibcKeydownHandler)
}

window.closeInlineBuyerContactModal = function () {
  document.getElementById('inline-buyer-contact-modal').classList.add('hidden')
  if (ibcKeydownHandler) { document.removeEventListener('keydown', ibcKeydownHandler); ibcKeydownHandler = null }
  ibcContext = null
}

window.saveInlineBuyerContact = async function () {
  const errEl = document.getElementById('inline-buyer-contact-error')
  errEl.classList.add('hidden')
  if (!ibcContext) return

  const val = (id) => document.getElementById(id).value.trim()
  const fields = {
    name: val('ibc-name'), industry_id: document.getElementById('ibc-industry').value,
    jobRole: val('ibc-jobrole'), email: val('ibc-email'), mobile: val('ibc-mobile'),
    address: val('ibc-address'), address2: val('ibc-address2'), city: val('ibc-city'),
    postcode: val('ibc-postcode'), country: val('ibc-country'), region: document.getElementById('ibc-region').value,
    linkedin: val('ibc-linkedin'), source: document.getElementById('ibc-source').value, summary: val('ibc-summary'),
  }

  // Client-side check is a hint only - the real, authoritative gate is
  // the Qualified transition attempted below (step 3), same "never
  // trust client-only validation for a decision-relevant state change"
  // rule this app applies everywhere else. address2 deliberately
  // excluded - it's genuinely optional in leadQualifyRequired.
  const REQUIRED = ['name', 'industry_id', 'jobRole', 'email', 'mobile', 'address', 'city', 'postcode', 'country', 'region', 'linkedin', 'source', 'summary']
  const missing = REQUIRED.filter(k => !fields[k])
  if (missing.length) {
    errEl.textContent = `Missing: ${missing.join(', ')}`
    errEl.classList.remove('hidden')
    return
  }

  const btn = document.getElementById('inline-buyer-contact-save')
  btn.disabled = true
  const originalText = btn.textContent
  btn.textContent = 'Creating...'

  try {
    // Step 1: create. Company auto-derived from the record's own real
    // linked Account (never re-typed by the user) - the free-text field
    // still gets a real, accurate value, just not one asked for
    // redundantly when the real Account link (step 2) is what actually
    // matters for qualification.
    const accountName = accountsCache.find(a => a.id === ibcContext.accountId)?.payload?.name ?? ''
    const created = await api('POST', '/api/contacts', {
      name: fields.name, company: accountName, email: fields.email, mobile: fields.mobile,
      industry_id: fields.industry_id, source: fields.source, jobRole: fields.jobRole,
      linkedin: fields.linkedin, address: fields.address, address2: fields.address2 || undefined,
      city: fields.city, postcode: fields.postcode, country: fields.country, region: fields.region,
      summary: fields.summary,
    })
    if (!created.ok) {
      errEl.textContent = created.data?.error ?? 'Failed to create Contact.'
      errEl.classList.remove('hidden')
      return
    }
    const contactId = created.data.id

    // Step 2: the real Account link - satisfies the qualification
    // gate's own "Company" requirement (parent_record_id, not the
    // free-text field written in step 1).
    const linked = await api('POST', `/api/contacts/${contactId}/link-account`, { account_id: ibcContext.accountId })
    if (!linked.ok) {
      errEl.innerHTML = `${escHtml(linked.data?.error ?? 'Failed to link Account.')} The Contact was created but is not yet linked or qualified - open it directly (Contacts list) to fix this rather than creating another one.`
      errEl.classList.remove('hidden')
      return
    }

    // Step 3: the real transition - the exact same endpoint and gate
    // check every other Qualified transition in this app goes through.
    const qualified = await api('POST', `/api/records/${contactId}/transition`, { to_stage: 'Qualified' })
    if (!qualified.ok) {
      const reason = qualified.status === 422 && qualified.data.blocking?.length
        ? qualified.data.blocking.map(b => b.message).join('; ')
        : (qualified.data?.error ?? 'Qualification failed.')
      errEl.innerHTML = `Contact created and linked to the Account, but qualification was genuinely blocked: ${escHtml(reason)}. Open the Contact directly (Contacts list) to fix this.`
      errEl.classList.remove('hidden')
      return
    }

    // Step 4: link in this specific role, the same endpoint the ordinary
    // (already-qualified-Contact) dropdown flow already uses.
    //
    // TWO SHAPES, ONE STEP. Round 35 Phase 5. Test Bed links by one of three
    // hardcoded role strings; Opportunity's four fixed slots were retired for
    // Key Customer Contacts, so it links by a catalog role_id or by a
    // role_other typed on the deal. Branching here rather than building a
    // second modal keeps the four proven endpoints this orchestrates as one
    // sequence, which is the whole reason this function exists.
    const path = ibcContext.recordType === 'test_bed'
      ? `/api/test-beds/${ibcContext.recordId}/buyer-contacts`
      : `/api/opportunities/${ibcContext.recordId}/key-contacts`
    const body = ibcContext.recordType === 'test_bed'
      ? { role: ibcContext.role, contact_id: contactId }
      : { contact_id: contactId,
          ...(ibcContext.roleId ? { role_id: ibcContext.roleId } : { role_other: ibcContext.roleOther }) }
    const roleLinked = await api('POST', path, body)
    if (!roleLinked.ok) {
      errEl.innerHTML = `Contact created, linked to the Account, and qualified, but linking as ${escHtml(ibcContext.role)} failed: ${escHtml(roleLinked.data?.error ?? 'unknown error')}. It can be linked directly from the role dropdown now that it's qualified.`
      errEl.classList.remove('hidden')
      return
    }

    // Full success - return to the original screen, per the brief, with
    // the new Contact now selectable and correctly linked (the reload below
    // picks it up via the record's own buyer_contacts on Test Bed, or
    // key_contacts on Opportunity, already written by step 4).
    const { recordType, recordId } = ibcContext
    closeInlineBuyerContactModal()
    if (recordType === 'test_bed') {
      loadTestBedDetailOrSayWhyNot(recordId)
    } else {
      await loadOpportunityDetail(recordId)
    }
  } finally {
    btn.disabled = false
    btn.textContent = originalText
  }
}

document.getElementById('inline-buyer-contact-close').addEventListener('click', window.closeInlineBuyerContactModal)
document.getElementById('inline-buyer-contact-cancel').addEventListener('click', window.closeInlineBuyerContactModal)
document.getElementById('inline-buyer-contact-save').addEventListener('click', window.saveInlineBuyerContact)
document.getElementById('inline-buyer-contact-modal').addEventListener('click', (e) => {
  if (e.target.id === 'inline-buyer-contact-modal') window.closeInlineBuyerContactModal()
})

// Chevron-style strip — used for Test Beds and Opportunities (2026-08-16
// - the old dot-based renderStageTracker, used only by Opportunity, is
// removed entirely, not left dead alongside this).
// Phase groups (e.g. all Planning sub-stages) collapse to a single chevron.
function renderChevronStrip(elementId, currentStage, stages) {
  const el = document.getElementById(elementId)
  if (!el) return

  const hasPhases = stages.some(s => s.phase)
  let mainItems
  if (hasPhases) {
    const seen = new Set()
    mainItems = []
    for (const s of stages) {
      if (s.phase) {
        if (!seen.has(s.phase)) { seen.add(s.phase); mainItems.push({ label: s.phase }) }
      } else {
        mainItems.push({ label: s.stage_name })
      }
    }
  } else {
    mainItems = stages.map(s => ({ label: s.stage_name }))
  }

  const currentStageObj = stages.find(s => s.stage_name === currentStage)
  const currentMainLabel = currentStageObj?.phase ?? currentStage
  const currentMainIdx = mainItems.findIndex(m => m.label === currentMainLabel)

  // Test Bed's flat 8-stage list has no phase grouping to collapse down
  // to the ~6 items this component was originally sized for - see the
  // .chevron-strip.many CSS rule.
  el.classList.toggle('many', mainItems.length > 6)

  el.innerHTML = mainItems.map((item, i) => {
    const cls = i < currentMainIdx ? 'done' : i === currentMainIdx ? 'current' : ''
    const zIndex = mainItems.length - i
    // data-stage only when the label is a real stage rather than a phase
    // grouping - Opportunity's chevron collapses stages into phases, and a
    // phase has no exit-criteria of its own to show.
    const isRealStage = stages.some(s => s.stage_name === item.label)
    const stageAttr = isRealStage ? ` data-stage="${escHtml(item.label)}"` : ''
    return `<div class="chevron-item ${cls}" style="z-index:${zIndex}"${stageAttr}>${escHtml(item.label)}</div>`
  }).join('')
}

// Round 7 Phase 9: hovering a chevron shows that stage's outstanding
// exit criteria.
//
// Two things are prevented BY CONSTRUCTION rather than tested for
// afterwards, because both are transient and nearly unreportable:
//
//  1. Debounce. A pointer sweeps eight chevrons in well under a second.
//     Firing on every mouseover would issue eight requests for one
//     gesture, so the fetch only starts once the pointer has rested.
//  2. A load token, the same discipline loadTbStageDetailTab already uses
//     (tbStageTabLoadToken) after Round 5 Phase 7 found a real race there.
//     Hovering is faster and less deliberate than clicking, so responses
//     can and will arrive out of order; a stale one must never paint. The
//     symptom would be the wrong stage's criteria appearing for a moment
//     and vanishing - invisible to any test that hovers once and waits.
let tbChevronHoverTimer = null
let tbChevronLoadToken = 0
const TB_CHEVRON_HOVER_DELAY_MS = 180

// Round 29 Phase 5: ONE hover mechanism for both record types, parameterised,
// rather than a second implementation of it.
//
// The four properties below are precisely the ones that look incidental and
// would be re-derived wrongly by anyone copying the visible behaviour: the
// debounce, the load token, mouseleave on the wrapper, and no click handler
// ever. A shared function is the only arrangement in which they CANNOT drift
// apart. renderChevronStrip is already shared between the two strips for the
// same reason, so this follows an established pairing rather than inventing
// one.
//
// Distinct from Round 9 Phase 6.2's decision to keep two approval builders as
// siblings: those two callers genuinely need different columns. These two need
// identical behaviour against the identical endpoint, and the only thing that
// differs is which element ids to read.
let chevronPopupId = 'tb-chevron-popup'

function hideChevronPopup() {
  clearTimeout(tbChevronHoverTimer)
  // Bump the token so any in-flight response is stale and cannot paint
  // after the pointer has already left.
  tbChevronLoadToken++
  const popup = document.getElementById(chevronPopupId)
  if (popup) popup.classList.add('hidden')
}

// Centre on the chevron, then clamp inside the wrapper. This is what
// stops the leftmost and rightmost popups being clipped at the viewport
// edge - the strip runs the full page width, so Closed sits hard against
// it and a centred popup would overflow.
function positionChevronPopup(item, popup, wrap) {
  const wrapRect = wrap.getBoundingClientRect()
  const itemRect = item.getBoundingClientRect()
  popup.classList.remove('hidden')
  const popupWidth = popup.getBoundingClientRect().width
  const centred = (itemRect.left - wrapRect.left) + (itemRect.width / 2) - (popupWidth / 2)
  const maxLeft = wrapRect.width - popupWidth
  popup.style.left = `${Math.max(0, Math.min(centred, Math.max(0, maxLeft)))}px`
}

// Round 18 Phase 1: WHICH RECORD is read at hover time, from the element,
// rather than captured when the listener was created.
//
// Two faults with one cause, both present since Round 7 Phase 9 built this
// (1918f03) and neither touched since:
//
//  1. `tb-chevron-wrap` is STATIC markup in index.html, so `dataset.wired`
//     survives every navigation. The early return meant that on the second
//     and every later Test Bed opened in a page session, this function did
//     nothing and the listener kept the FIRST record's id in its closure.
//  2. The popup cached what it was showing by stage NAME alone, so hovering
//     the same stage name on a different record counted as "already showing
//     this" and issued no request at all, leaving the previous record's
//     answer on screen.
//
// Either alone still gives a wrong answer on a second record, so the fix is
// record identity rather than two patches: the id lives on the element and is
// read when the pointer rests, and the cache key is record plus stage.
//
// WHY IT SURVIVED FOUR ROUNDS: it is correct for the first record opened in a
// page session, and every test opens one record and hovers.
//
// The listeners are still attached exactly once. That part was right, and the
// wrap being static is precisely why attaching per record would accumulate
// them.
function wireChevronHover({ wrapId, popupId, recordId }) {
  const wrap = document.getElementById(wrapId)
  const popup = document.getElementById(popupId)
  if (!wrap || !popup) return
  // Which popup hideChevronPopup should hide. Set before any early return, so
  // a pointer leaving one record type's strip cannot hide the other's.
  chevronPopupId = popupId

  // Updated on EVERY load, before the wiring guard below.
  wrap.dataset.recordId = recordId
  // A popup still open from the previous record describes a record the user
  // has left. Drop it and its cache key rather than letting a stale answer
  // survive the switch.
  hideChevronPopup()
  popup.dataset.key = ''

  if (wrap.dataset.wired === '1') return
  wrap.dataset.wired = '1'

  wrap.addEventListener('mouseover', (e) => {
    const item = e.target.closest('.chevron-item[data-stage]')
    if (!item) return
    const stage = item.dataset.stage
    // Read now, not closed over. This is the line that makes the handler
    // belong to whichever record is on screen.
    const currentId = wrap.dataset.recordId
    if (!currentId) return
    const key = `${currentId}::${stage}`
    if (popup.dataset.key === key && !popup.classList.contains('hidden')) return

    clearTimeout(tbChevronHoverTimer)
    tbChevronHoverTimer = setTimeout(async () => {
      const myToken = ++tbChevronLoadToken
      const result = await api('GET', `/api/records/${currentId}/exit-criteria?stage=${encodeURIComponent(stage)}`)
      // A newer hover has started, or the pointer has left. Drop this one.
      if (myToken !== tbChevronLoadToken) return

      if (!result.ok) {
        popup.innerHTML = '<div class="linked-record-row">Could not load exit criteria.</div>'
      } else {
        const blocking = result.data?.blocking ?? []
        popup.innerHTML = `<p class="chevron-popup-title">${escHtml(stage)}</p>` + (blocking.length
          ? blocking.map(b => `<div class="linked-record-row">${escHtml(b.message)}</div>`).join('')
          : '<div class="linked-record-row">Nothing outstanding.</div>')
      }
      popup.dataset.key = key
      positionChevronPopup(item, popup, wrap)
    }, TB_CHEVRON_HOVER_DELAY_MS)
  })

  // On the WRAPPER, so moving the pointer from a chevron into the popup is
  // not a leave. The chevron itself stays non-clickable - confirmed by
  // history in Round 5 Phases 7 and 8 that it has never had a click
  // handler, and adding hover must not add click.
  wrap.addEventListener('mouseleave', hideChevronPopup)
}

// The Opportunity exit-criterion payload keys, mirroring the same 19 names
// inside SALESPERSON_WRITABLE_KEYS on the server.
//
// Duplicated here deliberately, for the reason TB_EXIT_CRITERION_KEYS already
// records: the browser has no import path to a server module, and the only
// alternative is trusting whatever `label` a rule happens to carry. `label`
// is additive and ignored by the gate engine, so ANY payload_field_required
// rule may be given one purely for display. A panel keyed on the label alone
// would render that rule as a tick box, and ticking it would write into an
// unrelated payload field. Key-set membership is the half that makes the
// control safe; the label is only the half that makes it readable.
//
// The server validates the same set independently on every PATCH, so drift
// between the two lists costs a rejected save, never a write to an
// unintended field.
// ── Opportunity stage state, Round 21 Phase 1 ───────────────────────────
//
// The tick handler needs to know which record and which stage it is acting
// for WITHOUT re-reading the page, which is the whole point of the fix
// below. Mirrors currentTbStageTab, which Test Bed has kept for ten rounds.
let currentOppDetailId = null
let currentOppStage = null
// The record's stage list, so a tick can work out the destination for its
// own stage without refetching it.
let currentOppStages = []
// Which stage TAB is open, as distinct from currentOppStage, which is the
// record's own stage. Phase 3 made those two different things.
let currentOppStageTab = null

// Serialises ticks. Test Bed's tbCriterionQueue exists because a person
// ticking three boxes quickly issues three overlapping PATCHes and three
// overlapping re-renders, and the slowest can land last and paint a stale
// panel. Round 11A is the precedent this project already paid for: a
// mechanism correct for one interaction and untested for a repeated one.
let oppCriterionQueue = Promise.resolve()

// oppUserPickedTab, Round 21 Phase 1. The same race Round 5 Phase 7 found
// on Test Bed and fixed there with tbUserPickedTab, never ported here.
//
// renderOppDetail ends with an unconditional switchOppTab('reference'), and
// it runs AFTER several awaited round trips, while the tab bar is already
// visible and clickable. A user who clicks Stage and Approvals in that
// window has the click silently overwritten moments later when the page's
// own default finally lands.
//
// Measured in Phase 1 rather than assumed: with the page allowed to settle
// first, three consecutive ticks hold the tab; without settling, the first
// tick appeared to reset it, and that reset was this load completing rather
// than anything the tick did. Two causes, one symptom, and this one
// survived the tick-handler fix.
//
// Cleared on ARRIVAL at a record, so opening an Opportunity still lands on
// Reference exactly as before. This only protects a click that races that
// same load's own completion.
let oppUserPickedTab = false

// ── ARRIVAL OR RELOAD. AFTER-SAVE STATE B, ruled by John 2026-11-15 ────────
//
// Every load of a record was treated as an arrival: the lens went back to
// Commercial, the scroll to 0 and the save message away, and a tab that had
// not been clicked went to Reference. Measured after a save that landed: the
// person's own write moves the record's freshness, the pulse reloads it 2.8s
// later, and they lose their place and the sentence saying what happened.
//
// Ruled option (b): the reload still happens, so nothing anybody else does is
// hidden, but a reload of the SAME record keeps the person where they were.
// Only an ARRIVAL - a navigation, or a different record - resets the view, and
// it still lands on Reference, which is the deliberate rule below.
let oppArrivalPending = false
let oppRenderedRecordId = null

// ── THE SCROLL IS KEPT BY NOT RESETTING, NOT BY RESTORING ─────────────────
//
// The ruling asked for the scroll to be restored once the remount settles, and
// that was built and then MEASURED OUT. What the person experiences was held to
// the element at the middle of the window and where it sits on screen, across a
// reload of the same record, on every top tab:
//
//   without a restore   10 of 10 tabs: the content stays exactly where it was
//   with the restore     7 of 10 tabs: the content jumps up by 128px
//
// The scroll was only ever lost because the lens went back to Commercial and
// the page changed height under the person (Phase 1: 259 -> 0; with the lens
// kept and the restore removed, 599 -> 599). With the lens kept, the browser's
// own scroll anchoring holds the place, including when an outside change grows
// content ABOVE the reader. A restore that writes the old scrollTop back fights
// that anchoring and moves the content by exactly the growth. So the place is
// kept by not taking it away, and there is no restore to fight it.




// Round 25 Phase 5: the lens vocabulary, fetched ONCE for the page rather than
// per record. Lenses are global reference data, so a per-record fetch would
// re-ask the same question on every opportunity opened.
//
// Caching it here is what keeps the sub-tab mount cheap enough to run on
// record load: the first opportunity pays one small request and every one
// after it mounts synchronously. Round 22 measured a one-second window where a
// stage panel was on screen with its control not yet rendered, and this avoids
// the same shape by not putting a fetch between the tab and its strip.
let oppLenses = null
let oppLensesPromise = null

async function ensureOppLenses() {
  if (oppLenses) return oppLenses
  if (!oppLensesPromise) {
    oppLensesPromise = api('GET', '/api/scoring-lenses').then(r => {
      oppLensesPromise = null
      if (!r.ok) return null
      oppLenses = r.data
      return oppLenses
    })
  }
  return oppLensesPromise
}

// The lens sub-tabs inside the Assessment tab, one per scoring_lenses row.
//
// createSubTabs is a five-key destructuring allowlist: mount, tabs, label,
// adopt, onSelect. A sixth key is discarded with no error, so this passes only
// keys the function reads. Read from the definition rather than from its two
// existing consumers, which pass different subsets between them.
//
// KEYS ARE SANITISED. createSubTabs builds its pane ids as
// `${mount.id}-pane-${key}` from the RAW key, so a two-word lens name would
// produce an id that getElementById resolves and every CSS selector misses.
// That is Round 21 Phase 7 exactly, and it costs one replace to make
// impossible rather than to remember.
//
// No longer hypothetical: DEAL DYNAMICS (2026-11-14) added "Deal dynamics",
// the first lens name with a space, and its pane is
// `opp-assessment-mount-pane-deal-dynamics` because of this line.
function oppLensKey(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9_-]+/g, '-')
}

// Round 25 Phase 6: the Opportunity assessment panel.
//
// THE SHAPE IS TAKEN FROM renderTbScores AND THE FUNCTION IS NOT. That function
// is 187 lines bound to eleven module-level variables in test-bed-detail.js
// plus six references to measurabilityConfirmed, so it is Test Bed's panel
// rather than a panel. What is taken: current value from the newest entry,
// a select of levels, the anchor block on demand, a reason box whose
// obligation comes from the level, and history behind a count. What is left:
// every one of those module variables, the measurability special case, the
// tbEdits integration, and the shared save bar.
//
// CRITERIA ARE CACHED PER PAGE, not per record. They are reference data for
// the record type, and the record's own scores travel in opp.payload, which
// GET /api/opportunities/:id already returns. So after the first opportunity
// there is no fetch at all between opening the tab and seeing the panel.
let oppCriteria = null
let oppCriteriaPromise = null
const oppAssessDraft = {}
const oppAssessReason = {}
const oppAssessOpen = {}
// Round 28 Phase 6 added oppAssessHistoryOpen here, as record state that had to
// join the list cleared on a record change. Round 30 Phase 4 retires it with
// the second control: one control has one state, and the clearing list loses
// the entry in the same edit that removes the map rather than keeping a name
// nothing writes.
const oppAssessAnswer = {}   // criterion_key -> { amount, currency }

async function ensureOppCriteria() {
  if (oppCriteria) return oppCriteria
  if (!oppCriteriaPromise) {
    oppCriteriaPromise = api('GET', '/api/scoring-criteria?record_type=opportunity').then(r => {
      oppCriteriaPromise = null
      if (!r.ok) return null
      oppCriteria = r.data
      return oppCriteria
    })
  }
  return oppCriteriaPromise
}

// DEAL RADAR Phase 2: the sort lives in src/lib/lens-rollup.js, published by
// the bundle. A caller, not a copy, so the lens roll-up and every other reader
// of a criterion's history order entries one way.
function oppAssessSeries(key) {
  return window.tmsAssessSeries(currentOppPayload?.[key])
}

// Round 30 Phase 2: the record's own current answer for a criterion, and the
// reason that was given for it.
//
// These exist because the reason field is now PRESENT AT REST and PREFILLED.
// Before this phase the field was emitted only for a criterion with a pending
// draft, so reaching one reason took three steps and the level was necessarily
// restated; and the field it produced was empty, so "go back and correct one
// field" meant retyping 192 characters that were already on the screen.
function oppAssessCurrent(key) {
  const s = oppAssessSeries(key)
  return s.length ? s[s.length - 1] : null
}
function oppAssessStoredReason(key) {
  return String(oppAssessCurrent(key)?.reason ?? '')
}
// The field always holds text, so "has a reason" can no longer mean dirty.
// Dirty means the text DIFFERS from what the record already says.
function oppAssessReasonEdited(key) {
  return oppAssessReason[key] !== undefined
    && String(oppAssessReason[key]) !== oppAssessStoredReason(key)
}
// The level this save would record: the drafted one, or the record's own when
// only the reason was corrected. Undefined means the criterion has never been
// assessed and a reason alone cannot be recorded against it.
function oppAssessEffectiveLevel(key) {
  if (oppAssessDraft[key] !== undefined) return oppAssessDraft[key]
  const cur = oppAssessCurrent(key)
  return cur ? cur.value : undefined
}

// THE VOCABULARY, decided here because this is the first Opportunity screen to
// need it and it therefore sets the precedent.
//
// Round A Phase 4 found two in use: the score path prompts "Score..." and
// reads "Not scored"; the hardcoded measurabilityConfirmed block prompts
// "Confirm..." and reads "Not confirmed". Neither fits.
//
// "Score" implies a number, and these levels are named states: a select
// prompting "Score..." above Not applicable, Unknown, Our hypothesis, Buyer
// confirmed, Verified reads as though a number were being asked for.
// "Confirm" implies two outcomes and is wrong for five ordered ones.
//
// Chosen: "Assess..." and "Not assessed", after the instrument the business
// calls it. It fits five-level and binary alike, so when measurabilityConfirmed
// migrates it has a target that covers it rather than one that covers half the
// treatments. THIS IS DELIBERATELY A THIRD STRING and the reconciliation is
// still owed: it is the one to converge on, not one more to choose between.
//
// Round 30 Phase 3: OPP_ASSESS_PROMPT is gone with the select it was the
// placeholder for. Five visible segments have nothing to prompt: an empty
// group reads as nothing chosen without being told so.
//
// OPP_ASSESS_NONE STAYS AND KEEPS A JOB. Deleting it would retire the
// vocabulary note above along with it, and that note records a reconciliation
// this project still owes: three strings are in use for one idea, and this is
// the one to converge on rather than one more to choose between.
//
// Round 30 Phase 4 moved the job. It was on the under-row, which no longer
// exists; it now answers the "This assessment" section for a criterion nobody
// has assessed. Same string, and a better place for it: the five empty
// segments already say a criterion is unassessed, but they say it by silence,
// and a section that reads as blank looks like a failed render.
const OPP_ASSESS_NONE = 'Not assessed'

function renderOppAssessCriterion(c) {
  const series = oppAssessSeries(c.criterion_key)
  const current = series.length ? series[series.length - 1] : null
  const levels = Array.isArray(c.levels) ? c.levels : []
  const labelFor = v => levels.find(l => l.value === v)?.label ?? String(v)
  const anchorSet = c.anchors?.[c.current_version] ?? {}

  // Round 28 Phase 3: DISPLAY PRECEDENCE. A per-criterion anchor at this
  // criterion's current version wins; the scale's generic description is the
  // fallback. Every Commercial criterion carries anchors today, so this renders
  // exactly what it rendered before until an override is retired, and retiring
  // one is a decision the business has not yet taken.
  //
  // NO COUNT IN THIS SENTENCE, deliberately. It read "the seven Commercial
  // criteria" until Round 41 configured an eighth, at which point the sentence
  // was false about the count while still true about the claim that matters.
  // The claim is policed: INVARIANT 8 asserts anchors on any criterion a gate
  // rule names, and score-entry refuses a score against a criterion with none.
  //
  // ONLY FOR THE CURRENT DEFINITION BLOCK. Never for a historical entry: the
  // description is not versioned, so a later edit to it would silently restate
  // every past judgement in wording it was not made against, which is the one
  // thing anchor versioning exists to prevent.
  const wordingFor = l => anchorSet[l.value] ?? l.description ?? ''

  // AN UNANCHORED CRITERION, decided here.
  //
  // Round A Phase 4 found it renders as blank rows and the literal "Version
  // null". It is reachable: INVARIANT 8 covers only payload_field_required
  // rules, so a criterion pulled in by a rollup, or visible and ungated, can
  // carry no anchors at all.
  //
  // Decided: say so and REFUSE THE INTERACTION. The score endpoint answers 409
  // to a criterion with no anchors, so a select offered here is one that cannot
  // succeed, and an interaction guaranteed to fail is worse than a disabled one
  // that explains itself.
  const unanchored = c.current_version == null || !Object.keys(anchorSet).length

  // ── FROZEN, AT RENDER TIME. ASSESSMENT PANE FIXES F1 ─────────────────────
  //
  // John's ruling: scoring stays REFUSED while a transition request is open,
  // and the screen must be honest about it. The view-wide `.is-frozen` CSS
  // stops the mouse only: a level's <label for> still checks its radio, and the
  // keyboard reaches every input, so a person could draft a level, find the
  // figure and reason unclickable, and be refused with 423 on Save. `disabled`
  // closes the label, mouse and keyboard routes at once.
  //
  // Read from oppOpenRequest, the same ONE value the view's is-frozen class and
  // the banner read, so the pane cannot disagree with them. It is loaded before
  // the panes render (renderOppDetail awaits loadOppOpenRequest first), and a
  // withdraw reloads the record, which re-renders the panes editable.
  const frozen = !!oppOpenRequest


  // ── Round 30 Phase 3: THE FIVE LEVELS, VISIBLE ──────────────────────────
  //
  // The select is gone and so is the separate value cell, and they go together
  // because they were the same fact in two places: at rest one said "Buyer
  // confirmed" and the other said "Revise...", and the moment you drafted the
  // level it already held, both read "Buyer confirmed". 342px of a 876px row
  // to say one thing twice.
  //
  // ONE CLICK RATHER THAN TWO. A native select is one click to open and one to
  // choose, and it cannot be fewer, because the options do not exist until it
  // is open. Five segments are one click on the level you want, and the target
  // is visible before you reach for it, which is what "direct access to one
  // field without a sequence" asks for.
  //
  // Real radio inputs rather than buttons wearing role="radio", so arrow-key
  // navigation, the group semantics and the checked state are the platform's
  // rather than this file's.
  //
  // THE RECORDED LEVEL IS STILL LEGIBLE WHILE A DRAFT IS OPEN. The filled
  // segment is what the row now says; the one the record actually holds keeps
  // a marker underneath it, so a draft never hides what it is replacing. When
  // nothing is drafted they are the same segment and only the fill shows.
  const effective = oppAssessEffectiveLevel(c.criterion_key)
  const recordedValue = current ? current.value : undefined
  // Round 32 Phase 2: GENERALISED, on the business's decision, and the constant
  // that scoped it is retired.
  //
  // Round 31 Phase 3 prototyped the level definitions on one criterion and
  // Phase 6 measured what widening the gate would cost: six DOM nodes and no
  // layout change at all. The business had already approved the widening in
  // Round C's brief, and Round C has not started, so a round that left one row
  // hovering differently from the other six would have shipped the worse of the
  // two end states for no gain.
  //
  // WHAT REMAINS IS THE ANCHOR GUARD, and it is the real condition. A criterion
  // with no anchors at its current version has no wording to show, so hovering
  // its segments would open an empty box. That was always the substantive half
  // of this expression; the criterion key was the prototype's scaffolding.
  const hoverDefs = !unanchored

  const levelGroup = `
    <div class="opp-assess-levels" role="radiogroup" aria-label="${escHtml(c.name)}"${unanchored ? ' data-unanchored="1"' : ''}${
      // Round 32 Phase 1: the wrapper declares whether the LEVEL hover is wired
      // on this row. hideOppAssessDefn falls back to a focused segment, and now
      // that the popup exists on every row that fallback would have
      // generalised the level definitions to rows Round 31 Phase 6 deliberately
      // left without them. The gate has to be readable from the DOM because the
      // fallback runs from the element, not from this closure.
      hoverDefs ? ' data-level-hover="1"' : ''}${
      // MOUSELEAVE ON THE WRAPPER, not on each segment. Section 8's third
      // property, and the one that transfers unchanged: leaving one segment for
      // the next inside the same group is not a leave, and binding per segment
      // would hide and re-show the popup on every boundary crossed.
      hoverDefs ? ' onmouseleave="hideOppAssessDefn()"' : ''}>
      ${levels.map(l => {
        const id = `opp-assess-lv-${escHtml(c.criterion_key)}-${escHtml(String(l.value))}`
        const on = effective !== undefined && String(effective) === String(l.value)
        const wasRecorded = recordedValue !== undefined && String(recordedValue) === String(l.value)
        // Round 31 Phase 3: the criterion and the level ride ON THE ELEMENT.
        //
        // INTERACTION_STANDARDS section 8 records this as the lesson that cost
        // four rounds to learn: the chevron popup closed over its record and
        // keyed its cache on stage name alone, which is correct for the first
        // record opened in a page session and wrong for the second. A handler
        // reads what it is pointing at, never what it was built holding.
        //
        // The wording itself is NOT put in an attribute. It is already in the
        // client on oppCriteria, and duplicating it into the DOM would make the
        // markup a second copy to go stale against the anchors it came from.
        return `<input type="radio" class="opp-assess-level-input" name="opp-assess-lv-${escHtml(c.criterion_key)}"
                  id="${id}" value="${escHtml(String(l.value))}"${on ? ' checked' : ''}${(unanchored || frozen) ? ' disabled' : ''}
                  data-criterion="${escHtml(c.criterion_key)}" data-level="${escHtml(String(l.value))}"
                  onchange="setOppAssessDraft('${escHtml(c.criterion_key)}', this.value)"${hoverDefs ? `
                  onfocus="showOppLevelDefinition(this)" onblur="hideOppAssessDefn()"` : ''}>
                <label class="opp-assess-level${wasRecorded ? ' opp-assess-level--recorded' : ''}" for="${id}"
                  data-criterion="${escHtml(c.criterion_key)}" data-level="${escHtml(String(l.value))}"${hoverDefs ? `
                  onmouseover="showOppLevelDefinition(this)"` : ''}>${escHtml(String(l.label))}</label>`
      }).join('')}
    </div>`

  // Round 28 Phase 6: CLOSED UNLESS ASKED FOR, and back to two states.
  //
  // Phase 2 kept a default of "open while a draft is in progress", inherited
  // from a panel where each criterion saved on its own. Measured here with one
  // save for the panel: drafting all seven took the pane from 1849px to 4131px,
  // which hands back more than the close control ever bought.
  //
  // BOTH auto-open routes go, and the measurement is what showed the second one
  // mattered. The named suspect was the draft default, and it does fire: with
  // the state undecided and a draft present, seven blocks opened. But on the
  // path a person actually takes it never gets the chance, because focusing the
  // select to choose a level already opened the block. Removing the draft
  // default alone would have changed nothing a scorer would see.
  //
  // The reveal-on-focus existed because before Phase 2 there was no control at
  // all. There is one now, labelled, so opening a 200 to 400px block because
  // the cursor landed on a select is a surprise rather than a service.
  // Round 30 Phase 4: ONE open flag, because there is one control. Two states
  // for one control is a second source of truth waiting to disagree.
  const detailOpen = !!oppAssessOpen[c.criterion_key]
  // Round 28 Phase 6: the CURRENT assessment stays exactly where Round 26
  // Phase 1 put it, prominent and unconditional, reason and author and
  // timestamp. Only the earlier ones go behind a control. That distinction is
  // the whole of Round 26's finding: the reason is what a bid review
  // challenges, and the current one is precisely the one that gets challenged.

  // Round 30 Phase 4: the definitions are a SECTION now, not a control plus a
  // section. Their control has merged with the history's, and the merge is
  // forced by width rather than chosen for tidiness: see the criterion cell
  // below.
  const anchors = unanchored
    ? '<p class="opp-assess-note">No level definitions are recorded for this criterion yet, so it cannot be assessed.</p>'
    : `<p class="opp-assess-detail-h">Level definitions</p>
       <div class="opp-assess-anchors" id="opp-assess-anchors-${escHtml(c.criterion_key)}">
         ${levels.map(l => `
           <span class="opp-assess-anchor-n${wordingFor(l) ? '' : ' opp-assess-anchor--nowording'}">${escHtml(String(l.label))}</span>
           <span class="opp-assess-anchor-t">${escHtml(wordingFor(l))}</span>`).join('')}
         <p class="opp-assess-ver" style="grid-column:1/-1">Definition version ${escHtml(String(c.current_version))}</p>
       </div>`

  // Round 30 Phase 3, found while clearing up after Phase 2: THE "(REQUIRED)"
  // AFFORDANCE HAD GONE. It lived on the reason box's own <label>, and Phase 2
  // moved the reason on to the row and dropped the label with it, so the rule
  // was still enforced and no longer announced: the first a person heard of it
  // was the save refusing. mustGiveReason survived as a local nothing read,
  // which is what surfaced it.
  //
  // It reads from the DRAFTED level where there is one and the recorded level
  // otherwise, because a criterion already carrying an entry requires a reason
  // for its next one whatever is chosen.
  const effectiveForReason = oppAssessEffectiveLevel(c.criterion_key)
  const chosen = levels.find(l => String(l.value) === String(effectiveForReason))
  const mustGiveReason = !!chosen?.reason_required || series.length > 0
  // Round 26 Phase 3: the answer inputs, on the one criterion that carries one.
  //
  // Inside the draft area beside the reason, because the amount is part of the
  // same act as choosing the level and is recorded with it, not separately.
  const answerDraft = oppAssessAnswer[c.criterion_key] ?? {}
  // Round 31 Phase 4: DECLARED HERE, not further down where Round 30 Phase 2
  // left it. The inline value reads it, and a const declared after its first
  // reader is a temporal dead zone: renderOppAssessCriterion threw "Cannot
  // access 'dirty' before initialization" on the one criterion scoped into the
  // prototype, which is the only one whose branch reaches it.
  const dirty = oppAssessDraft[c.criterion_key] !== undefined || oppAssessReasonEdited(c.criterion_key)

  // ── Round 31 Phase 4: THE VALUE, INLINE, IN TWO STATES ──────────────────
  //
  // The brief treated the value as one thing. Measured it is two, and the
  // difference is 3x: as text it is 86px, as the two controls it is 260px, and
  // at 1920 the reason cell after it is 717px or 543px accordingly.
  //
  // TEXT AT REST, CONTROLS WHEN DRAFTING, and the reason is not that it is the
  // obvious shape. At rest the value is RECORDED DATA and reads like the level
  // beside it; while drafting it is an INPUT and needs room to type in. Giving
  // both states the wider treatment would take 174px from this row's reason at
  // all times to serve a state that exists only while somebody is editing. And
  // this criterion is the one that already carries the longest real reason in
  // the fixture, so it is the row that can least afford the permanent cost.
  //
  // The 260px does not fit the head line at 1240, where 137px remains after
  // the criterion cell and the segments. It wraps, which is what the row
  // already does with the reason at that width, and the wrapped line then
  // carries the controls and the reason together.
  const answerText = current?.answer
    ? `${escHtml(current.answer.currency)} ${escHtml(Number(current.answer.amount).toLocaleString('en-GB'))}`
    : ''
  // ── R7, 2026-09-19: THE FIGURE RENDERS ONLY AT A FIGURE-BEARING LEVEL ──
  //
  // Ruled by John. A budget figure is an answer to "how much", and at Not
  // applicable or Unknown there is no amount to give - so offering the input
  // invites a number that contradicts the level standing beside it.
  //
  // MATCHED ON THE LABEL, which is what the ruling named and what the business
  // reads, rather than on 3/4/5 - a scale that is renumbered would silently
  // move the gate, and the numbers are an implementation detail of this scale.
  // An unmatched label hides the box, which is the SAFE direction: hiding never
  // destroys anything, because the figure lives in the draft and the record and
  // not in the markup.
  //
  // PRESERVATION IS BY CONSTRUCTION, and it was checked before this was
  // written. `sendAnswer` is true only when an amount was actually typed into
  // the draft, so a save at a hidden level carries no `answer` key at all and
  // the stored figure is never overwritten. This is the one shape that would
  // have made hiding a control destructive - the control that edits a value is
  // usually also what supplies it on save - and here it is not.
  const figureLevel = (c.levels ?? []).find(l => String(l.value) === String(effective))
  const figureBearing = OPP_FIGURE_BEARING_LEVELS.has(String(figureLevel?.label ?? ''))
  const answerBox = (c.criterion_key !== OPP_VALUE_CAPTURE_KEY || !figureBearing) ? '' : `
    <span class="opp-assess-answer">
      <input type="text" inputmode="decimal" id="opp-assess-amount-${escHtml(c.criterion_key)}"
        aria-label="Budget figure, optional"${frozen ? ' disabled' : ''}
        value="${escHtml(String(answerDraft.amount ?? current?.answer?.amount ?? ''))}" placeholder="Budget figure"
        oninput="setOppAssessAnswer('${escHtml(c.criterion_key)}', 'amount', this.value)">
      <select id="opp-assess-currency-${escHtml(c.criterion_key)}"
        aria-label="Currency"${frozen ? ' disabled' : ''}
        onchange="setOppAssessAnswer('${escHtml(c.criterion_key)}', 'currency', this.value)">
        ${CURRENCY_CODES.map(x => `<option value="${x}"${(answerDraft.currency ?? current?.answer?.currency ?? 'SGD') === x ? ' selected' : ''}>${x}</option>`).join('')}
      </select>
    </span>`

  // Round 31 Phase 7: GATED BY WHICH CRITERION CARRIES A VALUE, not by which
  // one the round prototyped on.
  //
  // Phase 4 scoped this with OPP_HOVER_DEFINITIONS_KEY so Phase 6 would decide
  // one thing rather than hunt for two, and Phase 6 found that reasoning was
  // the wrong way round: there is nothing here to generalise, because one
  // criterion of seven carries an answer and the other six render nothing in
  // this position in either state. The scope is permanent, and its reason is
  // the value rather than the prototype.
  //
  // Round 32 Phase 2: THE SECOND OF THOSE TWO CASES HAS NOW HAPPENED. Phase 7
  // wrote that this gate would stop agreeing with the hover's the moment a
  // round generalised the hover and retired OPP_HOVER_DEFINITIONS_KEY. That
  // round is this one, and because the gate had already been re-pointed the
  // retirement moved the hover to seven criteria and left the value on one,
  // which is the intended behaviour and would not have been the behaviour a
  // round earlier.
  //
  // OPP_VALUE_CAPTURE_KEY is what answerBox and the two save paths already
  // use, so this is one gate for one fact rather than a second that agrees.
  const valueInline = c.criterion_key !== OPP_VALUE_CAPTURE_KEY ? ''
    : dirty ? answerBox
    : (answerText ? `<span class="opp-assess-value-inline">${answerText}</span>` : '')

  // Round 30 Phase 2: only the amount inputs are conditional now. The reason
  // moved on to the row, and the Record and Cancel buttons went to the shared
  // bar in Round 28 Phase 5. The per-criterion FEEDBACK line stays: a batch
  // that partly fails has to say which criterion failed, beside that
  // criterion, and one line on the bar cannot do that for four of seven.
  // The amount controls are on the ROW now, so what is left below it is the
  // per-criterion failure message alone.
  const reasonBox = `
    <span class="opp-assess-feedback" id="opp-assess-feedback-${escHtml(c.criterion_key)}"></span>`

  // Round 26 Phase 1: THE CURRENT ENTRY GETS ITS OWN BLOCK.
  //
  // The defect the business reported as "displaying 1 save behind" was not a
  // stale render: the payload refreshes correctly and the value was always
  // right. It was that `series.slice(0, -1)` excludes the newest entry from
  // the history and nothing else rendered it, so the current assessment's
  // REASON, AUTHOR and TIMESTAMP were absent from the screen entirely. Only
  // its level showed. Reproduced with three saves carrying distinct reason
  // strings, because two entries can share a displayed minute and timestamps
  // could not have separated them.
  //
  // Not fixed by unhiding the newest history row. OPPORTUNITY_DESIGN.md is
  // explicit that the reason must be shown PROMINENTLY, because the reason is
  // what a bid review challenges and the number is not; the current one is
  // precisely the one that gets challenged. A row at the top of a collapsed
  // list is present, not prominent.
  //
  // So the reason sits directly under the criterion, in reading colour, with
  // its author and time beneath in a quieter treatment. History keeps its
  // meaning as what the assessment USED to say, which is why slice(0, -1)
  // stays: the newest entry is above it now, not missing.
  //
  // An entry with no reason is legitimate: Not applicable requires none. It
  // says so rather than rendering an empty quote, because a blank space reads
  // as a failed render.
  // Round 30 Phase 2: THE REASON PARAGRAPH IS GONE FROM HERE, because the
  // reason is now an editable cell on the row itself. Rendering the same
  // sentence twice, once as prose and once inside the box you must type into,
  // is not a design; and Round 26's requirement that the current reason be
  // PROMINENT is better served by the widest cell on the row than by a quote
  // beneath it.
  //
  // What remains is who and when, and the figure where one was recorded. The
  // ANSWER JOINS THEM rather than taking a column: one criterion of seven
  // carries a value, so a column for it is empty on six rows, and at 1240 the
  // 876px row cannot spare the width. It belongs beside the author and the
  // timestamp because it is the same kind of fact, a property of the entry
  // that recorded it, which is Round 26 Phase 3's own reasoning for why it is
  // not carried forward onto later entries.
  // Round 30 Phase 4 put the figure on this line, on Round 26 Phase 3's
  // reasoning that it belongs to the ENTRY rather than the criterion. That
  // reasoning is untouched and it is still the current entry's figure; what
  // changed is where the entry's figure is READ. Behind a disclosure it was a
  // recorded money figure nobody could see without opening something, and
  // Round 15 Phase 4 is this project's record of what happens when the thing
  // whose whole purpose is to be read is given the quiet treatment.
  //
  // It LEAVES here rather than appearing in both places. A move is two claims.
  const currentBlock = !current ? `<p class="opp-assess-current-meta opp-assess-current-meta--none">${OPP_ASSESS_NONE}</p>` : `
    <p class="opp-assess-current-meta">${escHtml(current.by ?? '--')} &middot; ${escHtml(formatDateTime(current.at))}</p>`

  const earlier = series.length - 1
  const history = series.length > 1 ? `
    <p class="opp-assess-detail-h">${earlier} earlier assessment${earlier === 1 ? '' : 's'}</p>
    <div class="opp-assess-history" id="opp-assess-history-${escHtml(c.criterion_key)}">
      ${series.slice(0, -1).reverse().map(e => `<div class="opp-assess-entry"><span>${escHtml(formatDateTime(e.at))}</span><span>${escHtml(labelFor(e.value))}</span>${
        e.answer ? `<span class="opp-assess-entry-answer">${escHtml(e.answer.currency)} ${escHtml(Number(e.answer.amount).toLocaleString('en-GB'))}</span>` : ''
      }<span>${escHtml(e.reason ?? '')}</span></div>`).join('')}
    </div>` : ''

  // ── Round 30 Phase 2: THE ROW ──────────────────────────────────────────
  //
  // Four columns, three of them fixed, so seven criteria read as a grid rather
  // than as seven differently-shaped blocks. The reason takes what is left,
  // which puts the widest and most variable thing where the empty space
  // actually is: 676px of the pane at 1920 and 2196px at 3440.
  //
  // THE QUESTION COMES OFF THE ROW, and this is a departure from the brief's
  // proposed shape, which asked for "name and question in the left column".
  // Measured, it cannot be: name plus question is 521px at its worst, and with
  // the level label and the select that is 848px of the 876px a 1240 pane has,
  // leaving 28px for the reason. The question is static reference text,
  // identical on every record forever, so it goes where the rest of this
  // criterion's reference text already lives, the definitions block, and stays
  // reachable on hover without opening anything.
  //
  // THE NAME IS A FIXED COLUMN, which is Round 12 Phase 2's decision on Test
  // Bed taken deliberately rather than by coincidence. Its comment says the
  // eye travel from a criterion to its own score must not be set by the panel
  // width, "and is also why it is not a width problem to be solved by capping
  // the panel". Opportunity gave the name flex: 1 1 auto and capped the panel
  // at 880px, which is the opposite of both halves, and received the complaint
  // Round 12 was avoiding. The number differs because the names differ: Test
  // Bed borrows .ref-field-label's 170px, and "Competition, including
  // do-nothing" alone measures 227px.
  return `
    <div class="opp-assess-criterion" data-criterion="${escHtml(c.criterion_key)}" data-entries="${series.length}"${dirty ? ' data-dirty="1"' : ''}>
      <div class="opp-assess-row">
        ${/* Round 32 Phase 1: ONE POPUP PER ROW, and it is no longer gated on the
             criterion Round 31 prototyped the level hover on.

             The element now carries two different strings for two different
             targets: the criterion's question, hovered on the name, on every
             row; and a level's definition, hovered on a segment, on the one
             criterion Round 31 Phase 6 left it scoped to. Sharing the element
             is what makes them mutually exclusive BY CONSTRUCTION rather than
             by a rule somebody has to keep. Two elements could both be open,
             which the brief correctly called a state nobody had designed. */''}
        <div class="opp-assess-defn anchor-defn hidden" id="opp-assess-defn-${escHtml(c.criterion_key)}" role="tooltip" aria-hidden="true"></div>
        ${/* Round 30 Phase 4: THE CONTROL LIVES IN THE CRITERION CELL, and the
             position is the whole reason the merge happens.

             Measured: the under-row is 27px plus a 6px gap, 231px across seven
             criteria, and a third of the row height at 1920. It only goes away
             if its controls move on to the row, and the row has no width to
             give: a control at the end costs 38px of the reason cell and drops
             two of the six reasons that read whole on one line. Widening the
             criterion cell from 240 to 250 costs 10px and drops none, because
             the widest name measures 227px and the cell had spare.

             So ONE control rather than two, and the reason is arithmetic
             rather than the brief's preference for one link over two. Two
             chevrons in 22px would be indistinguishable from each other
             anyway; two LABELLED controls need 237px the row does not have.

             The count stays on the outside, because it is the one thing the
             collapsed row should still say: definitions always exist and are
             not news, who and when is not news, but "this judgement has moved
             twice" is. */''}
        <span class="opp-assess-crit">
        ${/* Round 32 Phase 1: THE AFFORDANCE IS THE FIX, and the popup is how it
             pays off.

             The `title` that stood here was added by Round 30 Phase 2 and was
             never removed: measured in Phase 0, present on all seven names at
             both widths, carrying the right question. The business still could
             not find it, and "a title is too quiet" turned out to be the wrong
             diagnosis. Measured on the live element, the name reported
             `cursor: auto`, `tabIndex: -1` and no underline. NOTHING ON THE ROW
             SAID THE NAME WAS HOVERABLE, so finding the question required
             resting a pointer on a word that gave no reason to rest there.

             So the underline is not decoration, it is the whole repair. DOTTED
             rather than solid, because this stylesheet already spends a solid
             underline on things you click: `.doc-link` and `.anchors-toggle`
             both pair one with `cursor: pointer` and a colour change. A solid
             underline here would promise a navigation that does not exist.
             `cursor: help` is the other half and it is the conventional half.

             THE TITLE IS REMOVED, not superseded. Leaving it would ship both:
             the popup on hover and the OS tooltip about a second later, on top
             of it. That is Verification 7's move claim, and the second half of
             it gets its own assertion.

             REMOVING IT WOULD OTHERWISE COST SCREEN READERS THE QUESTION, since
             the name is not focusable and the popup only exists while hovered.
             `aria-describedby` against a visually hidden span puts the question
             back where a title had it, permanently rather than on an event, and
             adds no tab stop. Hover only is a decision this round took on
             measurement: seven spans made focusable would be seven new tab
             stops in a panel the business has already said gains nothing from
             the keyboard, and the disclosure carries the question one
             reachable chevron away. */''}
          <span class="opp-assess-name${c.asks ? ' opp-assess-name--asks' : ''}" data-criterion="${escHtml(c.criterion_key)}"${c.asks ? `
            aria-describedby="opp-assess-q-${escHtml(c.criterion_key)}"
            onmouseover="showOppCriterionQuestion(this)" onmouseleave="hideOppAssessDefn()"` : ''}>${escHtml(c.name)}</span>${
            c.asks ? `<span class="visually-hidden" id="opp-assess-q-${escHtml(c.criterion_key)}">${escHtml(c.asks)}</span>` : ''}
          <button type="button" class="opp-assess-more" id="opp-assess-more-${escHtml(c.criterion_key)}"
            aria-expanded="${detailOpen ? 'true' : 'false'}" aria-controls="opp-assess-detail-${escHtml(c.criterion_key)}"
            title="${detailOpen ? 'Hide' : 'Show'} definitions, history and who recorded this"
            onclick="toggleOppAssessDetail('${escHtml(c.criterion_key)}')"><span class="opp-assess-more-c" aria-hidden="true"></span>${
              series.length > 1 ? `<span class="opp-assess-more-n">${series.length - 1}</span>` : ''
            }<span class="visually-hidden">${detailOpen ? 'Hide' : 'Show'} details for ${escHtml(c.name)}</span></button>
        </span>
        ${levelGroup}
        ${valueInline}
        ${/* PRESENT AT REST AND PREFILLED. Zero of seven reason fields existed
             before this phase, so amending one reason cost three steps and
             restated the level; and the field, once reached, was empty while
             the text it was replacing sat on the screen above it. Both of
             those are this element. */''}
        <textarea class="opp-assess-reason-cell" id="opp-assess-reason-${escHtml(c.criterion_key)}" rows="1"
          aria-label="Reason for ${escHtml(c.name)}"${(unanchored || frozen) ? ' disabled' : ''}
          placeholder="${mustGiveReason ? 'Reason (required)' : 'Reason'}"
          onfocus="growOppAssessReason(this)" onblur="resetOppAssessReason(this)"
          oninput="setOppAssessReason('${escHtml(c.criterion_key)}', this.value); growOppAssessReason(this)">${escHtml(oppAssessReason[c.criterion_key] ?? oppAssessStoredReason(c.criterion_key))}</textarea>
      </div>
      ${/* OUTSIDE the collapsed region, both of them, and for the same reason:
           they are about what is happening right now rather than about the
           criterion's background. The amount inputs only exist while a draft
           is open, and a save that fails for one criterion has to say so
           beside that criterion; a message rendered inside a collapsed block
           would be a refusal nobody saw. The feedback span collapses to
           nothing when empty rather than holding a line open. */''}
      ${reasonBox}
      ${/* Round 30 Phase 4, after opening it and looking: THREE SECTIONS EACH
           NEED A HEADING, and the first cut gave two of them one. The
           provenance line floated at the top with nothing saying what it was,
           and the question sat between the definitions grid and its own
           version line, an orphan sentence in the middle of a block about
           something else.

           The question LEADS, because it is what the criterion asks and the
           rest of the region is the answer to it: what the levels mean, what
           this record says, and what it used to say. */''}
      <div class="opp-assess-detail${detailOpen ? '' : ' hidden'}" id="opp-assess-detail-${escHtml(c.criterion_key)}">
        ${c.asks ? `<p class="opp-assess-asks">${escHtml(c.asks)}</p>` : ''}
        ${/* The heading is UNCONDITIONAL, so the section always answers the same
             question and "nothing yet" is an answer to it rather than an
             absence. That is also what keeps OPP_ASSESS_NONE doing a job: the
             five empty segments already say a criterion is unassessed, but
             they say it by silence, and a section that reads as blank looks
             like a failed render. */''}
        <p class="opp-assess-detail-h">This assessment</p>
        ${currentBlock}
        ${anchors}
        ${history}
      </div>
    </div>`
}

// Which criteria a lens shows: those visible AT THE RECORD'S CURRENT STAGE.
//
// Round A settled that visibility marks the stages a criterion can be answered
// at, and the Assessment tab is not a stage tab, so it needs a stage to mean
// anything. The record's own is the only defensible one: a criterion
// introduced at Proposal is not answerable on a record still in Qualification.
function renderOppAssessLens(pane, lensId) {
  const forLens = (oppCriteria ?? [])
    .filter(c => c.lens_id === lensId)
    .filter(c => (c.stages ?? []).some(st => st.stage === currentOppStage))
  if (!forLens.length) {
    pane.innerHTML = `<p class="empty-state">No criteria are configured for this lens at ${escHtml(currentOppStage ?? 'this stage')}.</p>`
    return
  }
  pane.innerHTML = forLens.map(renderOppAssessCriterion).join('')
}

window.setOppAssessDraft = function (key, value) {
  // Round 30 Phase 3: CHOOSING THE LEVEL THE RECORD ALREADY HOLDS IS NOT A
  // CHANGE. With a select this could not arise cleanly, because the control's
  // resting state was a "Revise..." placeholder rather than the current level;
  // with five visible segments the current one is right there to click, and
  // clicking it used to open a draft asserting what the record already said.
  // That is also where the duplicate reading came from in Phase 0: value cell
  // and control showing the same words, because the draft equalled the record.
  // AFTER-SAVE STATE B: a draft change is the first of the save message's
  // ruled drop conditions. The sentence described the last save, not this.
  dropOppAssessSaveReport()
  const cur = oppAssessCurrent(key)
  if (value === '' || (cur && String(cur.value) === String(value))) delete oppAssessDraft[key]
  else oppAssessDraft[key] = value

  // The lens re-renders, which replaces the radio that was just operated, so
  // keyboard focus would land back on the document and arrow-key navigation
  // through the group would stop after one step. The id is stable across the
  // render, so it is re-resolved rather than held: the same reasoning as the
  // save bar's feedback node in Round 28 Phase 7.
  const focused = document.activeElement?.id
  rerenderOppAssessLens()
  if (focused) document.getElementById(focused)?.focus()

  // ── R6: SELECTING COMMITS AND CLEARS THE POPUP ────────────────────────
  //
  // AFTER the focus restore, and that order is the whole of it: restoring focus
  // fires the radio's own `onfocus`, which shows the popup again. Dismissing
  // before the restore would be undone by it.
  //
  // The dismissal is remembered so the hide sweep's focus fallback does not
  // bring it back either, and it stands until the pointer re-enters or focus
  // returns - both of which run through showOppLevelDefinition and clear it.
  window.TerminusAnchor.dismiss(key)
}
// ── Round 31 Phase 3: the level definitions, on hover and on focus ────────
//
// NO FETCH, SO NO DEBOUNCE AND NO LOAD TOKEN. Section 8's first two properties
// exist because the chevron popup fetches: eight requests for one sweep, and
// responses arriving out of order. The wording here is already on oppCriteria,
// arriving with the criteria themselves, so there is no request to coalesce and
// no stale response that could paint. Copying them because the pattern has them
// would be carrying a remedy without its illness.
//
// The two that DO transfer are the identity read from the element, above, and
// the clamping below.
function oppLevelWording(criterionKey, levelValue) {
  const c = (oppCriteria ?? []).find(x => x.criterion_key === criterionKey)
  if (!c) return null
  const set = c.anchors?.[c.current_version] ?? {}
  const level = (c.levels ?? []).find(l => String(l.value) === String(levelValue))
  // The same precedence the definitions block uses, and for the same reason:
  // a per-criterion anchor at the CURRENT version wins, the scale's generic
  // description is the fallback. One resolution path, not two that agree today.
  const wording = set[levelValue] ?? set[Number(levelValue)] ?? level?.description ?? ''
  return wording ? { label: level?.label ?? String(levelValue), wording, version: c.current_version } : null
}

window.showOppLevelDefinition = function (el) {
  // READ FROM THE ELEMENT, never from anything this function was built holding.
  const key = el?.dataset?.criterion
  const value = el?.dataset?.level
  if (!key || value === undefined) return
  const box = document.getElementById(`opp-assess-defn-${key}`)
  if (!box) return
  const found = oppLevelWording(key, value)
  if (!found) return hideOppAssessDefn()


  // ── R2 OPTION B: THE MECHANISM MOVED OUT AND THIS IS NOW A CALLER ─────
  //
  // Everything that used to live here - the exclusivity sweep, the dismissal
  // that survives a re-render, the centred-then-clamped positioning and the
  // 420px clamp - is in frontend/anchor-popup.js, because the Test Bed's
  // scoring card needs the identical behaviour and Verification 23's remedy for
  // two rulings on one question is that one becomes a caller of the other.
  //
  // WHAT STAYS HERE IS WHAT IS GENUINELY THIS SURFACE'S: which criterion, which
  // level, and where the wording comes from. `oppLevelWording` is unchanged.
  box.classList.remove('opp-assess-defn--asks')
  window.TerminusAnchor.show({
    anchor: el, box: box, key: key,
    label: found.label, wording: found.wording,
    // The box is clamped to the ROW, and positioned under the level GROUP: the
    // row is the width the panel actually has.
    groupSelector: '.opp-assess-levels',
  })
}

// ── Round 32 Phase 1: the criterion's question, on the same element ───────
//
// SECTION 8 RE-DERIVED RATHER THAN COPIED, for the second time, and a copy
// would have been wrong twice.
//
// Floating rather than in-row TRANSFERS, and for the reason Round 31 gave:
// measured here at all three widths, an in-row question costs 36px on the row
// and moves every row below it down by 36px, under the pointer that asked for
// it.
//
// Identity read from the element TRANSFERS. The panel re-renders on every
// draft change, so anything this function was built holding can be stale by
// the time somebody hovers.
//
// CENTRING INVERTS. Round 31 centred and clamped because its target was a
// segment near the row's right edge, overhanging by 62px at 1240. A criterion
// name is the row's LEFTMOST element, and centring the box on it would start
// it 38px outside the pane at every width. Left aligned on the name is what
// the geometry asks for.
//
// AND THE CLAMP DOES NOT COME WITH IT, which this phase found by trying to
// prove the clamp could fire and failing. The comment that stood here said the
// clamp was kept because a long enough question would reach the right edge and
// Round C is about to add sixteen more questions. That was wrong, and it was
// wrong in the shape Round 31 Phase 0 recorded: a sentence typed into the code,
// derived from nothing, that nothing would have contradicted.
//
// Injected with a 400-character question, the box does not overhang. It wraps,
// because `.opp-assess-defn` is capped at `max-width: 420px` and the narrowest
// row measures 876px. The name is the row's first element, so the offset cannot
// be negative either. Both halves of `Math.max(0, Math.min(...))` were
// unreachable, and an unreachable guard reads as protection while providing
// none.
//
// THE CAP IS WHAT DOES THE WORK, and it is therefore load bearing. A round that
// raises or removes `max-width` on that rule puts the clamp back in scope.
// A SHOW DELAY, WHICH ROUND 31 REFUSED AND THIS PHASE MEASURED BACK IN.
//
// Phase 0 predicted the refusal would not transfer and this is the measurement.
// Round 31 refused a delay because it swept five ADJACENT SEGMENTS in 667ms and
// counted five shows on ONE box: the content changed in place, nothing hid
// between, and a delay would have been protecting against a flicker that did
// not exist.
//
// The same sweep down the name column reads 7 to 8 shows across SEVEN DISTINCT
// BOXES in 681ms, each shown and then hidden as the pointer left it. That is
// not one popup rewriting itself, it is seven popups opening and closing down
// the panel in under a second, and a pointer on its way to the save bar travels
// exactly that path.
//
// So the property does not merely fail to transfer, it inverts, which is the
// third of section 8's four to do so this round.
//
// 140ms, from the same measurement rather than from convention. The sweep
// crosses each name in about 97ms, so 140 suppresses all seven; a native title
// waits five to ten times longer, and that delay is part of what Phase 0
// diagnosed. HIDING IS NOT DELAYED. A tooltip that lingers after the pointer
// has left is a tooltip in the way.
let oppQuestionTimer = null
window.showOppCriterionQuestion = function (el) {
  // READ FROM THE ELEMENT, never from anything this function was built holding.
  // Read HERE and not inside the timer: the panel re-renders on every draft
  // change, so an element captured now can be detached 140ms from now, and the
  // key is what the timer actually needs.
  const key = el?.dataset?.criterion
  clearTimeout(oppQuestionTimer)
  if (!key) return
  oppQuestionTimer = setTimeout(() => oppShowCriterionQuestionNow(key), 140)
}

function oppShowCriterionQuestionNow (key) {
  const box = document.getElementById(`opp-assess-defn-${key}`)
  if (!box) return
  const asks = (oppCriteria ?? []).find(x => x.criterion_key === key)?.asks
  if (!asks) return hideOppAssessDefn()
  // RE-FOUND FROM THE DOM RATHER THAN CARRIED THROUGH THE TIMER, for the reason
  // above: a re-render between the hover and the fire would leave the captured
  // span detached, and a detached element measures 0 by 0 at the origin.
  const el = box.parentElement?.querySelector('.opp-assess-name')
  if (!el) return

  box.innerHTML = escHtml(asks)
  // THE QUESTION IS CONTENT, NOT SUPPORTING DETAIL, and the shared element
  // defaults to the treatment for supporting detail.
  //
  // Measured with the alpha composited: the box inherits `--muted` at alpha
  // 0.5, which puts the question at 4.83:1 against the popup's own background,
  // where the criterion name six pixels above it reads at 15.29:1. That clears
  // AA by a third of a point, at 12px, for the one sentence this phase exists
  // to make findable. It is Round 15 Phase 4's fault exactly: right place,
  // right words, and the least prominent treatment on the panel.
  //
  // The level definitions KEEP the muted treatment, because five of them are
  // read comparatively against each other and are genuinely supporting. Same
  // element, two roles, so the role is a modifier rather than a new box.
  box.classList.add('opp-assess-defn--asks')
  box.classList.remove('hidden')
  box.setAttribute('aria-hidden', 'false')

  // ANCHORED TO THE NAME, NOT TO THE ROW, which only looking at 1240 revealed.
  //
  // The CSS said `top: 100%`, and at 1920 the row is one line tall so the popup
  // landed six pixels under the name and was right. At 1240 the reason cell
  // wraps to its own line, the row is 110px tall, and `top: 100%` put the
  // question BELOW the reason and hard against the next criterion's name. It
  // read as labelling the row underneath it.
  //
  // Every programmatic check passed on that: shown, correct text, correct
  // identity, left aligned, no overhang. Position relative to the thing it
  // explains is not a property any of them named.
  const rr = box.parentElement.getBoundingClientRect()
  const er = el.getBoundingClientRect()
  box.style.left = `${er.left - rr.left}px`
  box.style.top = `${er.bottom - rr.top}px`
}

window.hideOppAssessDefn = function () {
  // Round 32 Phase 1: a PENDING show is cancelled here too. Without this a
  // pointer that crossed a name and left would still open its popup 140ms
  // later, over whatever the pointer had moved on to, which is the flicker the
  // delay exists to prevent arriving late instead of early.
  clearTimeout(oppQuestionTimer)

  // ── R2 OPTION B: A CALLER, NOT THE MECHANISM ──────────────────────────
  //
  // The sweep, the dismissal bookkeeping and the decision to re-show a focused
  // row all live in anchor-popup.js now. What this surface still answers is the
  // only question the module cannot: WHICH of my controls counts as focused.
  //
  // A FOCUSED SEGMENT OUTLIVES A HOVERED ONE, which is the whole reason the
  // fallback exists: a pointer crossing the group while somebody is arrow-keying
  // through it would otherwise take their wording away and never give it back.
  //
  // SCOPED TO A ROW THAT WIRES THE LEVEL HOVER, because the popup exists on all
  // seven rows and an unscoped fallback would show level definitions on the six
  // that were deliberately left without them.
  //
  // ── ROUND 34's `continue` IS NOW STRUCTURAL ───────────────────────────
  // That round fixed a `return` here which ended the sweep at the first focused
  // row and left every popup after it open - the business photographed five.
  // The loop is the module's now, so the bug cannot return by editing a keyword
  // in this file.
  window.TerminusAnchor.hide({
    focusedWithin: function (box) {
      return box.parentElement
        ? box.parentElement.querySelector('.opp-assess-levels[data-level-hover] .opp-assess-level-input:focus')
        : null
    },
    reshow: function (focused) { showOppLevelDefinition(focused) },
  })
}

// ── Round 31 Phase 5: the reason grows to its content ─────────────────────
//
// The cap is four lines, which is what Round 30 Phase 2 made the height. Its
// arithmetic holds and is reused: the visible band is padding-top plus whole
// lines, because `overflow` clips at the PADDING box and a bottom padding would
// show a slice of the next line. clientHeight runs two pixels under the
// declared height on this control, measured rather than derived, so the height
// set here is the content plus that two.
const OPP_REASON_MAX_H = 90   // 8 of padding + 4 lines of 20 + the 2

window.growOppAssessReason = function (el) {
  if (!el) return
  // 'auto' first, so scrollHeight reports the CONTENT rather than the box it is
  // already in. Without it a box that has grown can never shrink back as text
  // is deleted, because scrollHeight would keep returning the larger of the two.
  el.style.height = 'auto'
  el.style.height = `${Math.min(el.scrollHeight + 2, OPP_REASON_MAX_H)}px`
}
window.resetOppAssessReason = function (el) {
  // The inline height is REMOVED rather than set back to a number, so the rest
  // state stays the stylesheet's one line and there is one place that decides
  // what that is.
  if (el) el.style.height = ''
}

window.setOppAssessReason = function (key, value) {
  dropOppAssessSaveReport()
  oppAssessReason[key] = value
  // Round 30 Phase 2: the bar is updated, the pane is NOT re-rendered. A
  // corrected reason is now a change on its own, so the bar has to count it;
  // and rerenderOppAssessLens rewrites the pane's innerHTML, which would
  // destroy the very textarea this keystroke came from. renderOppAssessSaveBar
  // mutates the bar in place, which is why it was written that way.
  const row = document.querySelector(`.opp-assess-criterion[data-criterion="${key}"]`)
  if (row) row.toggleAttribute('data-dirty', oppAssessDraft[key] !== undefined || oppAssessReasonEdited(key))
  renderOppAssessSaveBar()
}
// Held without re-rendering, like the reason: re-rendering on every keystroke
// would destroy the input the person is typing into.
// R7: the levels at which a budget figure means anything. Named by LABEL
// because that is what the ruling named and what a person reads; a scale
// renumbering must not silently move the gate.
const OPP_FIGURE_BEARING_LEVELS = new Set(['Our hypothesis', 'Buyer confirmed', 'Verified'])

window.setOppAssessAnswer = function (key, field, value) {
  dropOppAssessSaveReport()
  oppAssessAnswer[key] = { ...(oppAssessAnswer[key] ?? {}), [field]: value }
}
window.cancelOppAssess = function (key) {
  delete oppAssessDraft[key]
  delete oppAssessReason[key]
  delete oppAssessAnswer[key]
  rerenderOppAssessLens()
}
// Round 28 Phase 6: revealOppAssessAnchors is GONE, along with the onfocus that
// called it. It existed to compensate for there being no visible control, and
// Phase 2 added one.

// The explicit control. DIRECT DOM MUTATION, NEVER A RE-RENDER, following
// showTbScoreAnchors' reasoning rather than this file's own previous habit:
// rerenderOppAssessLens rewrites the pane's innerHTML, which would destroy a
// reason textarea mid-sentence and drop the caret. The flag is set for later
// re-renders and this render is updated in place.
//
// Round 30 Phase 4: toggleOppAssessAnchorsOpen and toggleOppAssessHistory are
// one function, because they are one control. The direct DOM mutation is the
// part worth keeping and the reason is unchanged.
window.toggleOppAssessDetail = function (key) {
  const block = document.getElementById(`opp-assess-detail-${key}`)
  if (!block) return
  const open = block.classList.contains('hidden')
  oppAssessOpen[key] = open
  block.classList.toggle('hidden', !open)
  const btn = document.getElementById(`opp-assess-more-${key}`)
  if (btn) {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false')
    btn.setAttribute('title', `${open ? 'Hide' : 'Show'} definitions, history and who recorded this`)
    const sr = btn.querySelector('.visually-hidden')
    if (sr) sr.textContent = `${open ? 'Hide' : 'Show'} details for ${btn.closest('.opp-assess-criterion')?.querySelector('.opp-assess-name')?.textContent ?? 'this criterion'}`
  }
}

// ── Round 28 Phase 5: one save for the panel ────────────────────────────
//
// ASSESSMENT SCOPED, NOT RECORD WIDE, and the reasoning is recorded because
// the obvious precedent points the other way. Test Bed's equivalent is record
// wide: a score draft lands in tbEdits, the same dirty map every other Test
// Bed field uses, and #tb-save-all saves the lot. Opportunity has no such bar
// for scoring to join, and building one would mean unifying with
// opportunity-reference.js's own edit mechanism, which works. Unifying a
// working path with a new one is how working paths break. It would also be a
// half step toward the system-wide registry INTERACTION_STANDARDS.md Section 5
// specifies and that is explicitly not this round's, so it would be re-done
// rather than extended.
//
// THE REGISTRY IS DERIVED, NOT DECLARED. There is no oppEdits. The dirty set
// is read from oppAssessDraft, which already exists and already holds exactly
// this. A parallel map would be a second source of truth that agrees today,
// which is Architecture rule 3, and it would also need its own clearing on a
// record change. Because this is derived, Round 28 Phase 1's clearing of the
// three draft maps covers it for free.
function oppAssessDirtyKeys() {
  // Ordered by the criteria list rather than by insertion, so messages and
  // saves run in the order the panel displays.
  //
  // Round 30 Phase 2: a corrected reason is a change on its own. Before this
  // the only way to be dirty was to have chosen a level, which is why amending
  // a reason forced the level to be restated.
  return (oppCriteria ?? [])
    .map(c => c.criterion_key)
    .filter(k => oppAssessDraft[k] !== undefined || oppAssessReasonEdited(k))
}

function oppAssessNameFor(key) {
  return (oppCriteria ?? []).find(c => c.criterion_key === key)?.name ?? key
}

// Which dirty criteria still owe a reason. Pre-flight, and deliberately NOT
// the same thing as a partial failure: this refuses the batch before anything
// is written, because a reason is a rule the panel already knows, and firing
// seven requests to have some refused is worse than not firing them.
function oppAssessMissingReasons() {
  return oppAssessDirtyKeys().filter(k => {
    const c = (oppCriteria ?? []).find(x => x.criterion_key === k)
    const chosen = (c?.levels ?? []).find(l => String(l.value) === String(oppAssessDraft[k]))
    const mustGive = !!chosen?.reason_required || oppAssessSeries(k).length > 0
    if (!mustGive) return false
    const text = oppAssessReason[k] !== undefined ? String(oppAssessReason[k]) : oppAssessStoredReason(k)
    if (!text.trim()) return true

    // Round 30 Phase 2, and this is a guard the prefill would otherwise have
    // removed in silence. The check used to be "is the box non-empty", which
    // was correct for every caller it had, because the box started empty on
    // every revision. Prefilling makes that test pass by construction.
    //
    // So a CHANGE OF LEVEL on an already-assessed criterion now requires the
    // reason to differ from the one already recorded. Carrying the previous
    // reason forward onto a new level would record a judgement justified by
    // the reasoning for a different judgement, which is the one thing the
    // reason requirement exists to prevent. Correcting a reason on its own is
    // untouched: there is no new level to justify.
    const levelChanged = oppAssessDraft[k] !== undefined
      && String(oppAssessDraft[k]) !== String(oppAssessCurrent(k)?.value ?? '')
    return levelChanged && !oppAssessReasonEdited(k)
  })
}

// The mirror of the above, reachable only now that a reason can be typed
// against a criterion carrying no assessment at all: there is no level to
// record it against, and the endpoint would answer 400 seven times over.
// Refused before anything is written, like the missing reasons.
function oppAssessMissingLevels() {
  return oppAssessDirtyKeys().filter(k => oppAssessEffectiveLevel(k) === undefined)
}

// The bar is mutated in place, never re-rendered from a template that would
// replace the pane, because the pane holds a reason textarea the person may be
// typing into.
function renderOppAssessSaveBar() {
  const bar = document.getElementById('opp-assess-savebar')
  if (!bar) return
  const dirty = oppAssessDirtyKeys()
  // ASSESSMENT PANE FIXES F1: SHOWN ON ITS OWN WHILE FROZEN. A frozen pane has
  // no drafts, so a bar shown only for drafts could never carry the line that
  // says why nothing here can be edited. The banner saying it sits at the top
  // of the record, measured 694px above the viewport at the pane, so the bar
  // is the only place the reason is on screen beside the controls.
  const frozen = !!oppOpenRequest
  bar.classList.toggle('hidden', dirty.length === 0 && !frozen)
  const frozenLine = document.getElementById('opp-assess-savebar-frozen')
  if (frozenLine) {
    frozenLine.textContent = frozen
      ? `Frozen: a move to ${oppOpenRequest.to_stage ?? 'the next stage'} is awaiting approval. Withdraw the request to edit it.`
      : ''
    frozenLine.classList.toggle('hidden', !frozen)
  }
  // Save is refused while frozen, so it is disabled. Cancel is NOT a write: it
  // only clears drafts held in this page's memory. Ruled at the Phase 2
  // sign-off: while frozen it stays live exactly when there is a draft to
  // clear, so a draft made before the freeze is not stranded until the
  // request is decided.
  const save = document.getElementById('opp-assess-savebar-record')
  if (save) save.disabled = frozen
  const cancel = document.getElementById('opp-assess-savebar-cancel')
  if (cancel) cancel.disabled = frozen && dirty.length === 0
  const count = document.getElementById('opp-assess-savebar-count')
  if (count) {
    count.textContent = dirty.length === 0 ? '' : dirty.length === 1
      // NOT ONE OF THE FOUR THE RULING NAMED, and changed anyway. It sits
      // directly beside the button, so leaving it would have put "ready to
      // record" next to a control saying Save - the panel contradicting
      // itself because of what this change did to its neighbour. Build
      // discipline 10's limit: a defect the change makes visible is part of
      // the change.
      ? '1 assessment ready to save'
      : `${dirty.length} assessments ready to save`
  }
}

// ── THE "NOT SAVED" REPORT OUTLIVES THE RELOAD ITS OWN SAVES CAUSE ─────────
//
// ASSESSMENT PANE FIXES F2, and a defect that change created rather than one it
// walked past. Measured: the bar read "Saved 1 of 2. Not saved: Champion
// identified (Organisational), reason required." and 2.2s later was EMPTY.
// The saves that did land advance the record, the pulse sees the new revision
// and reloads it, and mountOppAssessmentLenses rebuilds the bar from nothing.
//
// That reload is older than F2, and it blanks "Saved 1 of 1." the same way on
// 1b1c221. What F2 changed is which messages it reaches: a missing reason used
// to refuse the whole batch, write nothing, and so keep its message. Saving the
// other drafts is now what wipes the sentence naming the one left behind.
//
// So the report lives exactly as long as the drafts it names: kept per record,
// put back when the bar is rebuilt, and dropped once none of its keys is still
// pending, on Cancel, on the next save, or on a different record.
//
// ── WIDENED TO SUCCESS. AFTER-SAVE STATE B, ruled by John 2026-11-15 ──────
//
// "Saved 1 of 1." was on screen for 3.4s and then wiped by the same reload,
// so a person who looked away missed what had happened. The report now carries
// success too, and its lifetime is the ruled one for both: dropped at the next
// draft change, Cancel, the next save, or leaving the record (an arrival). The
// next save needs no drop of its own: see the note at the top of the save.
let oppAssessSaveReport = null

// One drop, so every condition takes the message off the screen as well as out
// of memory. A report forgotten while its sentence stayed on the bar would be
// put back by nothing and contradicted by nothing.
function dropOppAssessSaveReport() {
  const r = oppAssessSaveReport
  if (!r) return
  oppAssessSaveReport = null
  const fb = document.getElementById('opp-assess-savebar-feedback')
  if (fb) { fb.textContent = ''; fb.className = 'opp-assess-savebar-feedback' }
  for (const k of Object.keys(r.rows)) {
    const cell = document.getElementById(`opp-assess-feedback-${k}`)
    if (cell) { cell.textContent = ''; cell.className = 'opp-assess-feedback' }
  }
}

function restoreOppAssessSaveReport() {
  const r = oppAssessSaveReport
  if (!r) return
  if (r.recordId !== currentOppDetailId) { oppAssessSaveReport = null; return }
  const pending = oppAssessDirtyKeys().filter(k => k in r.rows)
  const fb = document.getElementById('opp-assess-savebar-feedback')
  if (fb) { fb.textContent = r.text; fb.className = `opp-assess-savebar-feedback ${r.cls}` }
  for (const k of pending) {
    const cell = document.getElementById(`opp-assess-feedback-${k}`)
    if (cell) { cell.textContent = r.rows[k]; cell.className = 'opp-assess-feedback msg-error' }
  }
}

window.cancelAllOppAssess = function () {
  dropOppAssessSaveReport()
  for (const k of oppAssessDirtyKeys()) {
    delete oppAssessDraft[k]
    delete oppAssessReason[k]
    delete oppAssessAnswer[k]
  }
  // Synchronous, so this one was never at risk, but it resolves the node the
  // same way rather than leaving two habits in one file.
  const fb = document.getElementById('opp-assess-savebar-feedback')
  if (fb) { fb.textContent = ''; fb.className = 'opp-assess-savebar-feedback' }
  rerenderOppAssessLens()
}

// THE BATCH. Round 11A is the precedent and it is exact: .find() where
// .filter() was meant, so scoring five things and pressing Save once kept one
// and lost four, silently. The loop below runs over the WHOLE dirty array and
// its result is reported per key.
//
// SEQUENTIAL, NOT Promise.all. Every score appends a record revision through
// append_record_revision, which serialises writers for one record on an
// advisory lock, so parallel requests would queue there anyway. Sequential
// buys deterministic attribution: the nth failure belongs to the nth
// criterion, with no ambiguity about which request the server refused.
//
// A PARTIAL SAVE IS WORSE THAN A FAILED ONE. A criterion that failed stays
// dirty with its reason intact so it can be retried, the ones that succeeded
// are cleared, and the bar reports the failures by name rather than reporting
// success for the batch.
window.saveAllOppAssess = async function () {
  // Round 28 Phase 7: RESOLVED AT WRITE TIME, never captured once.
  //
  // This held `const fb = getElementById(...)` across the whole batch, and a
  // record load that overlapped the save replaced the bar underneath it:
  // mountOppAssessmentLenses rebuilds the bar because createSubTabs rewrites
  // the mount, so the node captured at the start was detached by the end.
  // Measured rather than reasoned about, by wrapping the handler and comparing
  // node identity across the call: sameNode false, beforeStillConnected false,
  // and the captured node holding "Saved 1 of 1." while the live one was
  // empty. The writes had all succeeded; only the confirmation was posted to a
  // node nobody could see.
  //
  // A held DOM node is a second reference to something the app rebuilds, which
  // is the same shape as a declared dirty flag beside a derived one. Hold the
  // id, resolve the node.
  const setFb = (text, cls) => {
    const fb = document.getElementById('opp-assess-savebar-feedback')
    if (fb) { fb.textContent = text; fb.className = `opp-assess-savebar-feedback ${cls}` }
  }
  const keys = oppAssessDirtyKeys()
  if (!keys.length) return
  // NO DROP HERE, and that is measured rather than forgotten. "Dropped at the
  // next save" was built as a drop at this line and calibrated SILENT: removing
  // it changed nothing observable. Every save either follows a draft change,
  // which has already dropped the report, or ends by writing a new report over
  // the old one, so a drop here could never be the thing that removed it.
  // Removed as redundant on John's ruling, 2026-11-15 (AFTER-SAVE STATE J7).

  // Round 30 Phase 2: a reason typed against a criterion that has never been
  // assessed has no level to be recorded against. Refused here, before
  // anything is written, for the same reason the missing reasons are: firing
  // seven requests to have some answered 400 is worse than not firing them.
  const noLevel = oppAssessMissingLevels()
  if (noLevel.length) {
    setFb(`Choose a level for ${noLevel.map(oppAssessNameFor).join(', ')} before recording a reason. Nothing was recorded.`, 'msg-error')
    return
  }

  // ── PER DRAFT, NOT PER BATCH. ASSESSMENT PANE FIXES F2 ───────────────────
  //
  // This used to refuse the WHOLE batch when any one draft owed a reason, so
  // one unfinished criterion held every finished one hostage. A missing reason
  // is a fact about that draft alone, so that draft is skipped and KEPT as a
  // draft, with its row saying why, and the others save. No request is sent for
  // a skipped draft: the panel already knows the rule, so firing it to be
  // refused would only add a round trip.
  //
  // The level gate above stays a batch refusal, as ruled at the Phase 1
  // sign-off: it is not this brief's subject.
  const missing = new Set(oppAssessMissingReasons())


  const btn = document.getElementById('opp-assess-savebar-record')
  if (btn) btn.disabled = true
  // ── PERF ROUND STEP 0: ONE VOCABULARY FOR ONE ACT ──────────────────────
  // The estate says Save everywhere a write lands. This panel said Record,
  // Recording and Recorded, and the key contacts card said the same until
  // walk 11 D1. Two words for one act teach somebody they are two acts.
  setFb(`Saving ${keys.length}...`, '')

  const failed = []
  let saved = 0
  for (const key of keys) {
    if (missing.has(key)) {
      failed.push({ key, skipped: true,
        error: 'A reason is required, and it must say something the recorded one does not.' })
      continue
    }
    const a = oppAssessAnswer[key] ?? {}
    const sendAnswer = key === OPP_VALUE_CAPTURE_KEY && String(a.amount ?? '').trim() !== ''
    // Round 30 Phase 2: the field always holds text now, so an unedited reason
    // reads from the record rather than from the draft map, and a criterion
    // dirty only because its reason changed records the level the record
    // already carries instead of Number(undefined).
    const reason = String(oppAssessReason[key] ?? oppAssessStoredReason(key)).trim()
    const result = await api('POST', `/api/opportunities/${currentOppDetailId}/scores`, {
      criterion: key, score: Number(oppAssessEffectiveLevel(key)),
      ...(reason ? { reason } : {}),
      ...(sendAnswer ? { answer: { amount: Number(a.amount), currency: a.currency ?? 'SGD' } } : {}),
    })
    if (result.ok) {
      saved++
      delete oppAssessDraft[key]
      delete oppAssessReason[key]
      delete oppAssessAnswer[key]
    } else {
      // Left dirty ON PURPOSE, with the typed reason intact. Every refusal
      // this endpoint gives is correctable, and discarding the draft would
      // make the person retype to find that out.
      failed.push({ key, error: result.data?.error ?? 'unknown error' })
    }
  }

  // The server owns the series, so the panel re-reads it rather than guessing.
  const fresh = await api('GET', `/api/opportunities/${currentOppDetailId}`)
  if (fresh.ok) currentOppPayload = fresh.data.payload ?? {}
  rerenderOppAssessLens()
  // Through the same one value the bar reads, so a request raised while the
  // batch ran does not leave Save enabled on a frozen pane.
  if (btn) btn.disabled = !!oppOpenRequest

  if (!failed.length) {
    setFb(`Saved ${saved} of ${keys.length}.`, 'msg-ok')
    oppAssessSaveReport = { recordId: currentOppDetailId, text: `Saved ${saved} of ${keys.length}.`, cls: 'msg-ok', rows: {} }
  } else {
    // ONE "Not saved:" list, semicolon-separated, ruled at the Phase 1 sign-off.
    // A skipped draft names its reason in the list; a server refusal names its
    // row, whose cell below carries the server's own message.
    const named = (k) => {
      const c = (oppCriteria ?? []).find(x => x.criterion_key === k)
      const lens = (oppLenses ?? []).find(l => l.id === c?.lens_id)?.name
      return lens ? `${oppAssessNameFor(k)} (${lens})` : oppAssessNameFor(k)
    }
    const text = `Saved ${saved} of ${keys.length}. Not saved: ${failed.map(f => f.skipped ? `${named(f.key)}, reason required` : named(f.key)).join('; ')}.`
    setFb(text, 'msg-error')
    oppAssessSaveReport = { recordId: currentOppDetailId, text, cls: 'msg-error', rows: Object.fromEntries(failed.map(f => [f.key, f.error])) }
    for (const f of failed) {
      const cell = document.getElementById(`opp-assess-feedback-${f.key}`)
      if (cell) { cell.textContent = f.error; cell.className = 'opp-assess-feedback msg-error' }
    }
  }
}

window.commitOppAssess = async function (key) {
  const value = Number(oppAssessDraft[key])
  const reason = String(oppAssessReason[key] ?? '').trim()
  const fb = document.getElementById(`opp-assess-feedback-${key}`)
  // The answer travels only for the criterion that carries one, and only when
  // an amount was actually typed: a blank input is not an answer of zero.
  const a = oppAssessAnswer[key] ?? {}
  const sendAnswer = key === OPP_VALUE_CAPTURE_KEY && String(a.amount ?? '').trim() !== ''
  const result = await api('POST', `/api/opportunities/${currentOppDetailId}/scores`, {
    criterion: key, score: value,
    ...(reason ? { reason } : {}),
    ...(sendAnswer ? { answer: { amount: Number(a.amount), currency: a.currency ?? 'SGD' } } : {}),
  })
  if (!result.ok) {
    // The control is left exactly as it was, with the typed reason intact: the
    // refusals this endpoint gives are all correctable, and discarding the
    // draft would make the user retype to find that out.
    if (fb) { fb.textContent = result.data?.error ?? 'Could not record the assessment.'; fb.className = 'opp-assess-feedback msg-error' }
    return
  }
  delete oppAssessDraft[key]
  delete oppAssessReason[key]
  delete oppAssessAnswer[key]
  // The server owns the series, so the panel re-reads it rather than guessing.
  const fresh = await api('GET', `/api/opportunities/${currentOppDetailId}`)
  if (fresh.ok) currentOppPayload = fresh.data.payload ?? {}
  rerenderOppAssessLens()
}

function rerenderOppAssessLens() {
  const key = oppAssessCurrentLens
  const pane = key && document.getElementById(`opp-assessment-mount-pane-${key}`)
  const lens = (oppLenses ?? []).find(l => oppLensKey(l.name) === key)
  if (pane && lens) renderOppAssessLens(pane, lens.id)
  // ONE entry point, so the bar cannot fall out of step with the panel. Round
  // 28 Phase 5.
  renderOppAssessSaveBar()
}

let oppAssessCurrentLens = null
// Which record oppAssessCurrentLens belongs to, so a lens is only ever
// restored onto the record it was chosen on.
let oppAssessLensRecordId = null
let currentOppPayload = {}

async function mountOppAssessmentLenses({ arrival = true } = {}) {
  const mount = document.getElementById('opp-assessment-mount')
  if (!mount) return
  // AFTER-SAVE STATE B: the lens the person had open on THIS record, read
  // before createSubTabs runs, because its construction selects the first lens
  // and onSelect overwrites oppAssessCurrentLens with it.
  const lensToKeep = (!arrival && oppAssessLensRecordId === currentOppDetailId) ? oppAssessCurrentLens : null
  const lenses = await ensureOppLenses()
  if (!lenses?.length) {
    // Distinct from an empty LENS. This is the vocabulary itself being absent
    // or unreadable, a configuration fault rather than an empty section, so it
    // does not borrow the empty-lens wording.
    mount.innerHTML = '<p class="empty-state">The assessment lenses are not configured.</p>'
    return
  }

  await ensureOppCriteria()

  // onSelect FIRES ON CONSTRUCTION. createSubTabs ends with
  // strip.select(tabs[0].key), so this callback runs once for Commercial
  // before any user has chosen anything. Round 25 Phase 5 read that from the
  // definition rather than meeting it as a symptom: a consumer treating
  // onSelect as "the user chose" and fetching here would fire a request at
  // mount and look like a race. It is used only to record which pane is open
  // and to render from data already in hand.
  const built = window.createSubTabs({
    mount,
    label: 'Assessment lenses',
    tabs: lenses.map(l => ({ key: oppLensKey(l.name), label: l.name })),
    onSelect: key => {
      oppAssessCurrentLens = key
      const lens = lenses.find(l => oppLensKey(l.name) === key)
      const pane = document.getElementById(`opp-assessment-mount-pane-${key}`)
      if (pane && lens) renderOppAssessLens(pane, lens.id)
    },
  })
  if (!built) return

  // Round 28 Phase 5: the shared save bar, mounted OUTSIDE the lens panes.
  //
  // Drafts are keyed by criterion across every lens, so a person who assesses
  // two Commercial criteria and then opens Technical still has two pending.
  // A bar inside a pane would disappear with the pane and take the count with
  // it. Mounted here it also survives renderOppAssessLens, which rewrites only
  // a pane's innerHTML.
  //
  // Built once per record load, and then MUTATED rather than rebuilt, so it
  // never destroys a reason textarea mid-sentence.
  let bar = document.getElementById('opp-assess-savebar')
  if (!bar) {
    bar = document.createElement('div')
    bar.id = 'opp-assess-savebar'
    bar.className = 'opp-assess-savebar hidden'
    bar.innerHTML = `
      <span id="opp-assess-savebar-count" class="opp-assess-savebar-count"></span>
      <button type="button" class="btn-primary" id="opp-assess-savebar-record"
              onclick="saveAllOppAssess()">Save</button>
      <button type="button" class="btn-ghost" id="opp-assess-savebar-cancel"
              onclick="cancelAllOppAssess()">Cancel</button>
      <span id="opp-assess-savebar-frozen" class="opp-assess-savebar-frozen hidden" role="status"></span>
      <span id="opp-assess-savebar-feedback" class="opp-assess-savebar-feedback"></span>`
    mount.appendChild(bar)
  }

  // Every pane is rendered up front, not only the open one. Every lens over
  // criteria already in memory is cheap, and it means switching a sub-tab
  // never shows an empty pane that fills a moment later.
  for (const l of lenses) {
    const pane = built.panes[oppLensKey(l.name)]
    if (pane) renderOppAssessLens(pane, l.id)
  }
  // Back to the lens the person was on. A lens that no longer exists (the
  // vocabulary changed) leaves the first one selected, as ruled.
  if (lensToKeep && built.panes[lensToKeep]) built.strip.select(lensToKeep)
  oppAssessLensRecordId = currentOppDetailId
  renderOppAssessSaveBar()
  restoreOppAssessSaveReport()
}

// oppLandOnTabAfterLoad, Round 22 Phase 2, widened in Phase 3. The
// Opportunity twin of tbLandOnStageAfterLoad, ported rather than invented.
//
// Phase 3: this holds a TAB KEY, not a stage name, which is the one place it
// deliberately diverges from Test Bed's twin. Losing a deal has to land on
// Reference, and Reference is not a stage, so a variable holding a stage name
// could not carry it. Converting at the two points that set it keeps ONE
// value type and ONE place that decides the tab, which is the whole reason
// option A was chosen over a second switch call after the reload. Adding a
// separate path for the lose case would have undone that in the next phase.
//
// The problem it solves is that an advance is the one case where the SYSTEM
// should move the tab and the user has not asked it to. oppUserPickedTab
// cannot express that: it is armed by any tab click, and the user reaches the
// advance control by clicking a stage tab, so by the time they advance the
// guard is always set and the only switch in renderOppDetail is suppressed.
// The strip is rebuilt with every panel hidden and nothing selects one, so
// the record moves and the screen goes blank.
//
// A one-shot intent is the answer instead of touching the guard. Set at the
// transition, read and cleared once on the next render, and it OUTRANKS the
// guard rather than clearing it. That is what makes the Round 21 Phase 1 race
// unaffected by construction: the guard's own value is never written here.
//
// Measured before building. Three consecutive advances in one session left
// zero panels visible and no active tab at all, stable across ten samples
// over five seconds, so it was a settled empty screen and not a slow render.
// The business hit this four times in two and a half minutes on 2026-08-22.
let oppLandOnTabAfterLoad = null

// Round 41 W-A: the one writer outside the assessment panel, published so
// requestTransition can set it without reaching into module scope. Named rather
// than assigned inline, so `git grep landOppOnStage` finds every caller of a
// behaviour the business has now reversed once.
window.landOppOnStage = function (stage) {
  if (stage) oppLandOnTabAfterLoad = oppStageTabKey(stage)
}

// Round 26 Phase 3: ONE currency list.
//
// These ten codes were written twice as static <option> markup, on
// deal-bidCurrency and deal-proposalCurrency. The assessment panel needs the
// same ten, and adding a third copy is a third thing to keep in step, so the
// two static lists are gone and all three selects are filled from here.
//
// Safe to generate: opportunity-deal.js only reads and writes `.value`, and it
// defaults explicitly to 'USD' rather than relying on option order.
const CURRENCY_CODES = ['USD', 'GBP', 'EUR', 'AED', 'SAR', 'SGD', 'AUD', 'CAD', 'JPY', 'INR']

function fillCurrencySelect(el) {
  if (!el || el.options.length) return
  // ── AN EMPTY OPTION, FIRST. Round 41 item 3 ──────────────────────────────
  //
  // Without one, a select whose record holds no currency lands on the first
  // code in the list, and the next save writes that code. The screen would be
  // choosing a currency because a control has to show something, which is the
  // fallback-in-the-read shape Architecture 11 forbids.
  //
  // A real option rather than a placeholder attribute, so "no currency chosen"
  // is a state the control can hold and report, the same reason "Select
  // milestone" is an option.
  el.innerHTML = '<option value="">Not recorded</option>'
    + CURRENCY_CODES.map(c => `<option value="${c}">${c}</option>`).join('')
}

// ── WALK 8 ITEM 2: THIS FILL IS RETIRED WITH ITS MARKUP ─────────────────
//
// It filled `deal-bidCurrency` and `deal-proposalCurrency` at
// DOMContentLoaded, and those ids lived inside `#deal-form-vanilla`, which
// rendered nothing and is now removed. THE IDS WERE DUPLICATED - React's deal
// panel declares the same two - and `getElementById` returns the FIRST in
// document order, which was the vanilla. So this filled the dead selects on
// every page load and never touched the ones on screen.
//
// THE LIVE READER IS REACT'S OWN: `frontend-react/src/deal/currencies.ts`
// holds `CURRENCY_CODES` and builds the options, including the same empty
// "Not recorded" first option and for the same reason. The screen has never
// depended on this call.
//
// `fillCurrencySelect` itself is KEPT: it guards with `if (!el || ...)` and
// is still the vanilla's own helper elsewhere.

// Round 26 Phase 3: the one criterion that captures a value beside its score.
//
// A LITERAL, deliberately. The business chose Budget confirmed alone precisely
// to learn whether a value belongs beside a score before committing to a
// shape, and a per-criterion type declaration is the shape that decision was
// meant to defer. Naming the criterion here makes the narrowness visible; when
// types are decided this constant is what they replace.
const OPP_VALUE_CAPTURE_KEY = 'assessCommBudgetConfirmed'

// OPP_HOVER_DEFINITIONS_KEY stood here and was retired in Round 32 Phase 2,
// when the level definitions generalised to all seven criteria.
//
// It is worth recording what it bought, because it looked redundant the whole
// time it existed. It held the same string as OPP_VALUE_CAPTURE_KEY, one line
// below it, for two unrelated reasons: Budget confirmed is the criterion that
// captures a money figure, and it was also the one chosen to prototype the
// hover on. Round 31 Phase 7 separated the value's gate from it precisely so
// this retirement would not drag the value along, and the value stays on
// OPP_VALUE_CAPTURE_KEY, which is now the only one of the two left.
//
// Two constants holding one string for two reasons is what made one of them
// removable without reading every call site.

const OPP_EXIT_CRITERION_KEYS = new Set([
  'exitQualBudget', 'exitQualTimeline', 'exitQualCommitment',
  'exitSolTechnicalSolution', 'exitSolBuyersKnown', 'exitSolKeyStakeholders', 'exitSolTermsReviewed',
  // exitPropPricingApproved REMOVED, Round 38 (20260829000006). It was a
  // self-administered tick labelled "Pricing approved" on the transition the
  // business calls Proposal Submitted, referencing no approval, beside a
  // Commercial approval_obtained rule that does the real check. Leaving the key
  // here after deleting the rule would keep a tickable control that gates
  // nothing, which is worse than either.
  'exitPropContractTerms', 'exitPropImplSchedule', 'exitPropDocumentation',
  'exitEvalClarificationsResponded', 'exitEvalRevisedPricing', 'exitEvalTechnicalClarifications',
  'exitNegScopeAgreed', 'exitNegPricingAgreed', 'exitNegLegalResolved',
  'exitNegCommercialsApproved', 'exitNegContractExecuted',
])

// The tick list, following the Test Bed panel that is already built and in
// use. The busiest Opportunity transition carries 5 criteria and 3
// approvals; Test Bed's Qualification exit already renders 9 criteria, 2
// approvals and 3 further requirements on one panel, so the pattern carries
// this count with room to spare. Measured in Phase 6 rather than assumed.
// Round 27 Phase 1: `recordStage` is new, and it is read in exactly ONE
// place, the review branch below. Nothing else this function decides looks
// at it: not the load-token drop, not the error or empty branches, not the
// generic `tickable` test, not the computed rows, and not the `outstanding`
// count. An unreached review row still counts as outstanding, deliberately,
// because the criterion IS outstanding for that transition; the count
// describes the gate, and this parameter describes only whether a person
// can act on the row from where the record currently stands.
//
// Defaulted to the global rather than left undefined. A future call site
// that forgets to pass it gets the right answer instead of `undefined`,
// which would make every row fail open and quietly restore the defect.
// ── Round 32 Phase 2: the lens rollups ────────────────────────────────────
//
// STAGE SCOPED, not lens wide, settled with the business in Phase 0.
//
// Criterion visibility marks the stages a criterion can be ANSWERED at, and
// Commercial holds one criterion at Qualification and seven at Proposal. Read
// lens wide, the rollup would ask a record at Qualification to satisfy six
// criteria that Qualification does not render, and no action taken at that
// stage could change the answer. That is unactionable rather than strict.
//
// The consequence is real and is handled below: the same lens can be satisfied
// at one stage and not at the next, on the same record at the same moment.
//
// THREE STATES AT THE RULE, not two with a rendering rule over them. `every()`
// on an empty array returns true, so a lens with nothing configured computes
// SATISFIED, on no evidence, and when this was written most lenses were empty
// until Round C. Returning early on an empty set is what makes "satisfied" and
// "nothing to satisfy" different values rather than the same value rendered
// twice. Third instance of that trap in this project, and the first designed
// in rather than inherited.
//
// DEAL RADAR Phase 2: the counting lives in src/lib/lens-rollup.js
// (lensRollupAt), so the radar and these rows read one computation. This is
// its asOf-null caller, and it keeps the three states and the return shape it
// always had. Whether a level counts as met is still DATA on the level (R-DD4).
function oppLensRollup(lens, stage, criteria) {
  const { met, total } = window.tmsLensRollupAt(lens.id, criteria, currentOppPayload, stage, null)
  if (!total) return { name: lens.name, state: 'none', met: 0, total: 0 }
  return { name: lens.name, state: met === total ? 'satisfied' : 'unsatisfied', met, total }
}

// A FRACTION, NOT A TICK, and the two constraints resolve to the same answer.
//
// Every other row in this card is a tick box against a label, and the rollups
// are a display while the rest of the card gates. A rollup rendered as a tick
// row would be claiming to be a requirement. So: no box, a name and a count.
//
// The same choice solves the problem the business raised about advancing a
// stage. Commercial is 1 of 1 at Qualification and 7 criteria at Proposal, so
// a satisfied lens becomes unsatisfied on advancing, correctly, and A TICK
// DISAPPEARING SAYS NOTHING ABOUT WHY. "1 of 1" becoming "6 of 7" says exactly
// what happened: the stage brought six more criteria into view. The count is
// not decoration on the state, it is what makes the state legible.
//
// "None at this stage" rather than "0 of 0", because a zero fraction reads as
// a measurement of nothing rather than as nothing to measure.
// ── DEAL RADAR: WHEN THE RECORD LAST CHANGED STAGE (R-RAD4) ──────────────
//
// Two sources, ruled at the Phase 1 sign-off, because moves are recorded in
// two places and no record carries both: the older transition route writes an
// audit_log row, and the approval workflow records the move only on its
// request. The audit half is the ONE added read, GET /records/:id/history; the
// request half is the list loadOppOpenRequest already fetched. The rule that
// picks between them is src/lib/radar.js's lastStageChangeAt.
//
// Answers { ok, at }. `ok: false` means a source could not be read, which is
// NOT "never moved": the radar then draws no overlay and says why in its
// label, rather than presenting a failed read as a record that never moved.
// A failure is not cached, so the next render asks again.
let oppStageChange = null
function ensureOppStageChange(recordId) {
  if (oppStageChange?.recordId === recordId) return oppStageChange.promise
  const promise = api('GET', `/api/records/${recordId}/history`).then((h) => {
    if (!h.ok || !Array.isArray(oppAllRequests)) {
      if (oppStageChange?.promise === promise) oppStageChange = null
      return { ok: false, at: null }
    }
    return { ok: true, at: window.tmsRadar.lastStageChangeAt(h.data?.entries ?? [], oppAllRequests) }
  })
  oppStageChange = { recordId, promise }
  return promise
}

// ── DEAL RADAR: THE LENS ROLL-UPS AS A SPIDER (R-RAD1 to R-RAD10) ────────
//
// Display only. Every value is lensRollupAt's, every position is radarPoints',
// and this function only turns them into markup. Option A of record: the
// radar centred above the unchanged rows, its legend between them.
//
// Colours are CLASSES, never attributes, so they come from the tokens in
// style.css and a theme change reaches them.
function renderOppRadarHtml(stage, criteria, lenses, stageChange) {
  const R = window.tmsRadar
  // R-RAD7: fewer than three axes is not a shape, so the rows stand alone.
  if ((lenses ?? []).length < 3) return ''
  const G = R.RADAR
  const n = lenses.length
  const f2 = (v) => v.toFixed(2)
  const pts = (ps) => ps.map((p) => `${f2(p.x)},${f2(p.y)}`).join(' ')
  const frac = (r) => (r.total ? r.met / r.total : 0)
  const now = lenses.map((l) => window.tmsLensRollupAt(l.id, criteria, currentOppPayload, stage, null))
  // R-RAD4: today's criteria at this stage, scored only on entries at or
  // before the last stage change. Absent when there has been none.
  const asOf = stageChange?.ok ? stageChange.at : null
  const then = asOf
    ? lenses.map((l) => window.tmsLensRollupAt(l.id, criteria, currentOppPayload, stage, asOf))
    : null
  const low = now.map((r) => R.isLowCoverage(r))
  const outer = R.radarPoints(Array(n).fill(1))
  const short = lenses.map((l) => R.lensShortLabel(l.name))

  const rings = [1, 0.5].map((k) =>
    `<polygon class="opp-radar-ring" points="${pts(R.radarPoints(Array(n).fill(k)))}"/>`).join('')
  const spokes = outer.map((p, i) =>
    `<line class="opp-radar-spoke${low[i] ? ' opp-radar-spoke--low' : ''}" data-lens="${escHtml(lenses[i].name)}" x1="${G.cx}" y1="${G.cy}" x2="${f2(p.x)}" y2="${f2(p.y)}"/>`).join('')
  const overlay = then
    ? `<polygon class="opp-radar-then" points="${pts(R.radarPoints(then.map(frac)))}"/>`
    : ''
  const shape = `<polygon class="opp-radar-now" points="${pts(R.radarPoints(now.map(frac)))}"/>`
  const labels = short.map((s, i) => {
    const at = R.radarLabelAt(i, n)
    return `<text class="opp-radar-label${low[i] ? ' opp-radar-label--low' : ''}" x="${f2(at.x)}" y="${f2(at.y)}" text-anchor="${at.anchor}">${escHtml(s)}</text>`
  }).join('')

  // R-RAD10: what a sighted reader gets from the shape, said in words.
  const said = (rs) => lenses.map((l, i) => (rs[i].total
    ? `${l.name} ${rs[i].met} of ${rs[i].total}`
    : `${l.name} none at this stage`)).join(', ')
  const lowNames = lenses.filter((_, i) => low[i]).map((l) => l.name)
  const aria = [
    `Assessment by lens at ${stage}: ${said(now)}.`,
    lowNames.length ? `Fewer than half scored: ${lowNames.join(', ')}.` : '',
    then ? `At the last stage change: ${said(then)}.`
      : (stageChange?.ok ? 'No stage change yet.' : 'The last stage change could not be read.'),
  ].filter(Boolean).join(' ')

  // R-RAD8: a key only for what is on screen. "Now" is always drawn, even at
  // the centre; "Last stage" whenever an overlay is, degenerate included
  // (Phase 1 sign-off); "Under half scored" only beside a dashed axis.
  const keys = [
    '<span class="opp-radar-key opp-radar-key--now"><span class="opp-radar-swatch"></span>Now</span>',
    then ? '<span class="opp-radar-key opp-radar-key--then"><span class="opp-radar-swatch"></span>Last stage</span>' : '',
    lowNames.length ? '<span class="opp-radar-key opp-radar-key--low"><span class="opp-radar-swatch"></span>Under half scored</span>' : '',
  ].join('')

  const overlayState = then ? 'present' : (stageChange?.ok ? 'absent' : 'unavailable')
  return `<svg class="opp-radar" width="280" height="210" viewBox="0 0 ${G.width} ${G.height}" role="img" aria-label="${escHtml(aria)}" data-stage="${escHtml(stage)}" data-overlay="${overlayState}"${asOf ? ` data-as-of="${escHtml(asOf)}"` : ''}>
      <g>${rings}</g><g>${spokes}</g>${overlay}${shape}<g>${labels}</g>
    </svg>
    <div class="opp-radar-legend">${keys}</div>`
}

function renderOppLensRollupsHtml(stage, criteria, lenses, stageChange) {
  if (!criteria || !lenses) {
    // SAID, not omitted. An empty block and a block that failed to load are
    // the same 60px of heading, which is the ambiguity Round 31 Phase 1 found
    // on the Assessments placeholder.
    return `<div class="opp-lens-rollups"><p class="opp-lens-rollups-h">Assessment by lens</p>
      <p class="opp-lens-rollup-fail">Could not load the assessment.</p></div>`
  }
  const rows = (lenses ?? []).map(l => {
    const r = oppLensRollup(l, stage, criteria)
    const value = r.state === 'none' ? 'None at this stage' : `${r.met} of ${r.total}`
    return `<div class="opp-lens-rollup" data-lens="${escHtml(l.name)}" data-state="${r.state}" data-met="${r.met}" data-total="${r.total}">
      <span class="opp-lens-rollup-n">${escHtml(l.name)}</span><span class="opp-lens-rollup-v">${escHtml(value)}</span>
    </div>`
  }).join('')
  // R-RAD9: the rows are unchanged; the radar is inserted above them.
  return `<div class="opp-lens-rollups"><p class="opp-lens-rollups-h">Assessment by lens</p>${renderOppRadarHtml(stage, criteria, lenses, stageChange)}${rows}</div>`
}

async function renderOppExitCriteria(containerId, recordId, fromStage, toStage, isStillCurrent = () => true, recordStage = currentOppStage) {
  const el = document.getElementById(containerId)
  if (!el) return
  // ASKED FOR HERE, NOT INHERITED. Phase 0 measured both of these already
  // populated by the time any stage panel renders, because
  // mountOppAssessmentLenses runs from renderOppDetail rather than from the
  // Assessment tab. That is true for every caller that exists and is exactly
  // Architecture rule 8: the day the Assessment panel is mounted lazily per
  // tab, the rollups would read "None at this stage" for every lens and
  // nothing would fail. Both helpers cache, so asking costs nothing when the
  // answer is already there.
  //
  // Started before the await, not after, so the three requests overlap.
  const criteriaPromise = ensureOppCriteria()
  const lensesPromise = ensureOppLenses()
  const stageChangePromise = ensureOppStageChange(recordId)
  const result = await api('GET', `/api/records/${recordId}/exit-criteria?stage=${encodeURIComponent(fromStage)}`)
  // Dropped rather than painted if a newer load has started. Without this a
  // slower response for an earlier tab lands last and shows that stage's
  // criteria under this one's heading.
  if (!isStillCurrent()) return
  if (!result.ok) {
    el.innerHTML = '<p class="empty-state">Unable to load exit criteria.</p>'
    return
  }
  // ── APPROVAL TRACKS ARE NOT EXIT CRITERIA. Round 41 walk item E ─────────
  //
  // The walk found three rows reading "Requires an approved decision on the open
  // transition request", rendered as exit-criteria checkboxes beside the
  // Approvals panel showing the same three tracks. Two surfaces for one fact,
  // and the criteria one is a checkbox nobody can tick: an approval is earned in
  // the Approvals panel and this list is what a person completes themselves.
  //
  // Ruled by the business: approval-track requirements live only in the
  // Approvals panel. Filtered HERE rather than in the route, because the route's
  // requirement list is the gate's own answer and three callers read it - the
  // transition endpoint's blocking list among them, where an approval
  // requirement absolutely belongs. This is a rendering decision about one
  // panel, so it is made in that panel.
  const all = result.data?.requirements ?? []
  const requirements = all.filter((r) => r.requirement_type !== 'approval_obtained')
  if (!requirements.length) {
    el.innerHTML = all.length
      // Not "none configured" when three were filtered out: that sentence would
      // be false, and Architecture 9's fourth variant is what a false sentence
      // in an empty state becomes.
      ? `<p class="muted" style="font-size:14px">Nothing to complete here. Moving to ${escHtml(toStage)} needs approvals, which are in the Approvals panel.</p>`
      : `<p class="muted" style="font-size:14px">No exit criteria configured for ${escHtml(toStage)}.</p>`
    return
  }

  const rows = requirements.map(r => {
    // Round 26 Phase 2: assessmentReviewed is tickable but NOT through the
    // generic path. That path PATCHes a single ISO timestamp and toggles; this
    // key holds an append-only series of {at, by, stage}, because one timestamp
    // cannot say which stages have been reviewed and the four rules each name
    // their own stage through entry_stage_at_or_after.
    //
    // It is also one-way. A met row is not clickable, because "I read the
    // assessment at this stage" is an event and un-saying it is not a thing a
    // person does.
    const isReview = r.requirement_type === 'payload_field_required' && r.field === 'assessmentReviewed'
    if (isReview) {
      const box = r.met
        ? '<span class="tb-crit-box tb-crit-box--met">&#10003;</span>'
        : '<span class="tb-crit-box"></span>'
      // Round 27 Phase 1. The row rendered on stages the record has not
      // reached, and clicking it there wrote a real entry dated at the
      // record's OWN stage, so it changed nothing on screen and left the
      // person believing they had reviewed a stage they had not. Ninth
      // instance of Architecture rule 8: a path correct for every caller it
      // had, and wrong the moment a panel could be open for a stage the
      // record is not in.
      //
      // Borrows Test Bed's approval treatment (buildStageTrackListHtml):
      // visible, no clickable class so no pointer cursor, no onclick, and a
      // meta line saying why. Not hidden. A criterion that vanishes on some
      // tabs reads as a configuration gap rather than as a sequence.
      const ahead = !r.met && oppStageIsAhead(currentOppStages, fromStage, recordStage)
      const cls = r.met
        ? 'tb-crit-row'
        : (ahead ? 'tb-crit-row opp-crit-row--unreached' : 'tb-crit-row tb-crit-row--tickable')
      const click = (r.met || ahead)
        ? ''
        : ` onclick="recordOppAssessmentReview('${escHtml(recordId)}', '${escHtml(fromStage)}')"`
      const title = r.met
        ? 'Reviewed at this stage'
        : (ahead ? 'Not yet at this stage' : 'Confirm you have read the assessment')
      // The meta line needs a second line, and .tb-crit-row is a flex row
      // with no meta slot. The text and the meta are stacked inside one
      // child so the row itself is untouched: .tb-crit-row is shared with
      // Test Bed's own criteria panel and nothing here may reach it.
      const text = ahead
        ? `<span class="opp-crit-stack"><span class="tb-crit-text">${escHtml(r.label ?? 'Assessment reviewed')}</span><span class="sa-approval-meta">Not yet at this stage</span></span>`
        : `<span class="tb-crit-text">${escHtml(r.label ?? 'Assessment reviewed')}</span>`
      return `<div class="${cls}" data-field="${escHtml(r.field)}" data-stage="${escHtml(fromStage)}" data-met="${r.met ? 'true' : 'false'}" data-unreached="${ahead ? 'true' : 'false'}"${click} title="${title}">
        ${box}${text}
      </div>`
    }
    const tickable = r.requirement_type === 'payload_field_required'
      && OPP_EXIT_CRITERION_KEYS.has(r.field)
      && !!r.label
    const mark = r.met
      ? '<span class="tb-crit-box tb-crit-box--met">&#10003;</span>'
      : '<span class="tb-crit-box"></span>'
    if (tickable) {
      // The STAGE travels with the row. Phase 1's handler read the record's
      // own stage, which was right when the panel only ever existed on one
      // screen and is wrong now that a panel can be open for a stage the
      // record is not in.
      return `<div class="tb-crit-row tb-crit-row--tickable" data-field="${escHtml(r.field)}" data-stage="${escHtml(fromStage)}" data-met="${r.met ? 'true' : 'false'}" onclick="toggleOppExitCriterion('${escHtml(recordId)}', '${escHtml(fromStage)}', '${escHtml(r.field)}', ${r.met ? 'true' : 'false'})" title="${r.met ? 'Tick to clear' : 'Tick to confirm'}">
        ${mark}<span class="tb-crit-text">${escHtml(r.label)}</span>
      </div>`
    }
    // Approvals are earned elsewhere and computed here, so they are
    // read-only rows. Presenting one as a tick box would invite a click
    // that cannot do anything.
    // data-stage on the computed rows too. It feeds no handler, but six
    // stage panels now sit in the DOM at once and a row that does not say
    // which panel it belongs to is a row a probe can misattribute.
    return `<div class="tb-crit-row tb-crit-row--computed" data-field="${escHtml(r.field ?? '')}" data-stage="${escHtml(fromStage)}" data-met="${r.met ? 'true' : 'false'}">
      ${mark}<span class="tb-crit-text">${escHtml(r.message)}</span>
    </div>`
  }).join('')

  const outstanding = requirements.filter(r => !r.met).length
  // ── "READY TO MOVE" MUST NOT LIE NOW THAT APPROVALS ARE FILTERED OUT ────
  //
  // Item E removes the approval rows from this list, so `outstanding === 0`
  // stopped meaning "the gate is open" and started meaning "the part of the gate
  // this panel shows is done". The old sentence would have said "ready to move"
  // over three unmet approvals.
  //
  // Architecture 9's fourth variant caught in the act rather than a round later:
  // the sentence was true when written and this change is what falsifies it. It
  // is corrected in the same edit that causes it, which is rule 10's limit.
  const unmetApprovals = all.filter((r) => r.requirement_type === 'approval_obtained' && !r.met).length
  const summary = outstanding === 0
    ? (unmetApprovals === 0
      ? `<p class="sub" style="margin-bottom:10px">All criteria met - ready to move to ${escHtml(toStage)}.</p>`
      // W-I: ", in the Approvals panel" dropped. The panel is beside this one
      // and named; pointing at it from here was the sentence telling somebody
      // where to look at the moment they can already see it.
      : `<p class="sub" style="margin-bottom:10px">All criteria met. ${unmetApprovals} approval${unmetApprovals === 1 ? '' : 's'} still outstanding.</p>`)
    : `<p class="sub" style="margin-bottom:10px">${outstanding} of ${requirements.length} outstanding to move to ${escHtml(toStage)}:</p>`
  const [criteria, lenses, stageChange] = await Promise.all([criteriaPromise, lensesPromise, stageChangePromise])
  // RE-CHECKED AFTER THE SECOND AWAIT. The guard above covered the only await
  // this function had; parallelising gave it two, and the same slow-response
  // fault Round 31 hit on renderTbStageExitCriteria applies to the later one.
  if (!isStillCurrent()) return
  el.innerHTML = summary + rows + renderOppLensRollupsHtml(fromStage, criteria, lenses, stageChange)
  const fb = document.createElement('div')
  fb.className = 'tb-doc-feedback opp-crit-feedback'
  el.appendChild(fb)
}

// Reflects a SERVER-CONFIRMED tick on the row that was clicked, before the
// panel re-renders. Without it the row sits unchanged for the length of the
// round trip and a second click lands on stale `met` state.
function applyConfirmedOppTick(recordId, stageName, field, met) {
  const row = document.querySelector(
    `.tb-crit-row--tickable[data-field="${CSS.escape(field)}"][data-stage="${CSS.escape(stageName)}"]`)
  if (!row) return
  const box = row.querySelector('.tb-crit-box')
  if (box) {
    box.className = met ? 'tb-crit-box tb-crit-box--met' : 'tb-crit-box'
    box.innerHTML = met ? '&#10003;' : ''
  }
  row.dataset.met = met ? 'true' : 'false'
  row.setAttribute('title', met ? 'Tick to clear' : 'Tick to confirm')
  row.setAttribute('onclick', `toggleOppExitCriterion('${recordId}', '${stageName}', '${field}', ${met ? 'true' : 'false'})`)
}

// Ticking writes an ISO timestamp, clearing writes null, which is the same
// shape Test Bed uses: the gate asks only whether the field is set, and a
// timestamp answers that while also recording when it was confirmed.
// Round 21 Phase 1. THE BLOCKING DEFECT, and it was one line.
//
// This previously ended with `await loadOpportunityDetail(recordId)`, which
// re-renders the entire record page. The page's default active tab is
// Reference, so every tick threw the user back to Reference and the next
// tick cost re-clicking the tab and scrolling down again. Measured in Phase
// 0 across three consecutive ticks: the tab read `reference` after every
// one, and the criteria panel was out of the viewport after every one.
//
// The panel was never on the Reference page, which was the reported
// diagnosis. It sat inside #opp-tab-approvals, a tab Phase 5 has since
// removed entirely. The location was never the
// problem; reloading the page after a write was.
//
// Test Bed has done this correctly since Round 9: re-render the panel, not
// the page, and capture the stage at click time so a tab switch mid-flight
// cannot paint the wrong stage's answer.
// Round 26 Phase 2. Serialised through the same queue the criterion ticks use,
// so a review and a tick cannot land two overlapping revisions on one record.
//
// One way: there is no clear. "I read the assessment at this stage" is an
// event, and the row stops being clickable once met.
window.recordOppAssessmentReview = (recordId, stageName) => {
  // Round 27 Phase 1. Defence in depth, not the correction. The correction
  // is that the row no longer emits an onclick on a stage ahead of the
  // record, and the server needs no change either: the endpoint takes no
  // stage, always writes at `record.status`, and a repeat is a 200 no-op,
  // so there is no request it could refuse. This exists because the handler
  // is on `window` and had no guard of ANY kind, which made a stale row, a
  // console call or a future call site enough to write an entry the person
  // would then believe belonged to the stage they were looking at.
  if (oppStageIsAhead(currentOppStages, stageName, currentOppStage)) return oppCriterionQueue
  const run = async () => {
    const key = oppStageTabKey(stageName)
    const fb = document.getElementById(`opp-stage-criteria-${key}`)?.querySelector('.opp-crit-feedback')
    if (fb) { fb.textContent = ''; fb.className = 'tb-doc-feedback opp-crit-feedback' }

    const result = await api('POST', `/api/opportunities/${recordId}/assessment-reviewed`)
    if (!result.ok) {
      const el = document.getElementById(`opp-stage-criteria-${key}`)?.querySelector('.opp-crit-feedback')
      if (el) {
        el.textContent = `Could not record the review: ${result.data?.error ?? 'unknown error'}`
        el.className = 'tb-doc-feedback opp-crit-feedback err'
      }
      return
    }
    // Re-rendered from the server rather than marked optimistically. Whether
    // the row is met depends on entry_stage_at_or_after, which is the
    // evaluator's judgement and not something this side should predict.
    if (currentOppDetailId === recordId && document.getElementById(`opp-stage-criteria-${key}`)) {
      const token = ++oppStageTabLoadToken
      await renderOppExitCriteria(`opp-stage-criteria-${key}`, recordId, stageName,
        nextStageAfter(currentOppStages, stageName), () => token === oppStageTabLoadToken,
        currentOppStage)
    }
  }
  oppCriterionQueue = oppCriterionQueue.then(run, run)
  return oppCriterionQueue
}

window.toggleOppExitCriterion = (recordId, stageName, field, isMet) => {
  if (!OPP_EXIT_CRITERION_KEYS.has(field)) return oppCriterionQueue
  const run = async () => {
    // Round 21 Phase 3: the stage now arrives as an ARGUMENT rather than
    // being read from currentOppStage.
    //
    // Phase 1 captured the record's own stage at click time, which was
    // correct while the panel existed on exactly one screen. A stage tab can
    // now be open for a stage the record is not in, and Test Bed permits
    // ticking there, so the record's status is no longer the stage the click
    // belongs to. Reading it would have re-rendered the wrong panel and left
    // the clicked one showing a stale tick.
    //
    // Still captured at click time in the sense that matters: it is bound
    // into the row's own onclick when the row is rendered, so it cannot
    // drift while the write is in flight.
    const stageAtClick = stageName
    const key = oppStageTabKey(stageAtClick)
    const panel = document.getElementById(`opp-stage-criteria-${key}`)
    const fb = panel?.querySelector('.opp-crit-feedback')
    if (fb) { fb.textContent = ''; fb.className = 'tb-doc-feedback opp-crit-feedback' }

    const result = await window.oppPatch(recordId, {
      payload: { [field]: isMet ? null : new Date().toISOString() },
    })

    if (!result.ok) {
      // The control is left exactly as it was. A failed write must not look
      // like a success, which is why nothing optimistic happens before this.
      const el = document.getElementById(`opp-stage-criteria-${key}`)?.querySelector('.opp-crit-feedback')
      if (el) {
        el.textContent = `Could not update: ${result.data?.error ?? 'unknown error'}`
        el.className = 'tb-doc-feedback opp-crit-feedback err'
      }
      return
    }

    // Still the same record, and that stage's panel is still on the page.
    if (currentOppDetailId === recordId && document.getElementById(`opp-stage-criteria-${key}`)) {
      applyConfirmedOppTick(recordId, stageAtClick, field, !isMet)
      const token = ++oppStageTabLoadToken
      await renderOppExitCriteria(`opp-stage-criteria-${key}`, recordId, stageAtClick,
        nextStageAfter(currentOppStages, stageAtClick), () => token === oppStageTabLoadToken,
        currentOppStage)
    }
  }
  oppCriterionQueue = oppCriterionQueue.then(run, run)
  return oppCriterionQueue
}

// Round 22 Phase 2: this was a fork and is now a lookup, because after this
// phase both record types do the SAME two things on a successful transition -
// record where to land, then reload. It was only ever a fork because Test Bed
// had a landing intent and Opportunity had none.
//
// That asymmetry is the seventh instance of the built-for-the-screen-that-
// existed finding, and the second one that was live rather than latent:
// Opportunity took the branch that did less, every time, in production.
// Adding a second branch beside the first would have widened the fork rather
// than closed it.
//
// The discriminator was called `sectionId` and looked like an element id. It
// never was one. It was compared once and never looked up, and no element
// with id 'tb-transition-section' exists anywhere in the app, as the Test Bed
// call site's own comment already said. Renamed to what it actually is.
const TRANSITION_LANDING = {
  test_bed: {
    land: stage => { tbLandOnStageAfterLoad = stage },
    reload: id => loadTestBedDetailOrSayWhyNot(id),
  },
  opportunity: {
    // Converted to a tab key here, at the one point a transition sets it.
    land: stage => { oppLandOnTabAfterLoad = oppStageTabKey(stage) },
    reload: id => loadOpportunityDetail(id),
  },
}

window.attemptTransition = async (id, toStage, feedbackId, recordKind, currentStage) => {
  const feedback = document.getElementById(feedbackId)
  if (feedback) feedback.innerHTML = ''

  const result = await api('POST', `/api/records/${id}/transition`, { to_stage: toStage })

  if (result.ok) {
    const target = TRANSITION_LANDING[recordKind]
    // An unrecognised kind is a programming error, not a runtime condition.
    // The old `else` treated every value that was not the Test Bed's as an
    // Opportunity, so a third record type would have silently reloaded the
    // wrong detail view and looked like it worked. Saying so beats guessing.
    if (!target) {
      console.error(`attemptTransition: unknown record kind "${recordKind}"`)
      return
    }
    target.land(toStage)
    await target.reload(id)
    return
  }

  if (!feedback) return

  if (result.status === 422 && result.data.blocking?.length) {
    const items = result.data.blocking.map(b => `<li>${escHtml(b.message)}</li>`).join('')
    feedback.innerHTML = `<p class="msg-error">Transition blocked.</p><ul class="blocking-list">${items}</ul>`
    return
  }

  feedback.innerHTML = `<p class="msg-error">${escHtml(result.data.error ?? 'Transition failed.')}</p>`
}

// ── Leads (legacy, read-only) ───────────────────────────────────────────────
// The 9 pre-existing record_type='lead' rows, frozen since 2026-08-12 -
// POST /leads and both /leads/:id/convert* endpoints are retired (see
// src/routes/leads.js). Unrelated to the live Leads/Contacts views below,
// which are Contact records - this is a different record_type entirely,
// reached only via the "Legacy leads" link.
let legacyLeadsCache = []
let expandedLegacyLeadId = null

async function loadLegacyLeads() {
  const result = await api('GET', '/api/leads')
  if (!result.ok) {
    document.getElementById('legacy-leads-rows').innerHTML =
      '<p class="empty-state">Failed to load leads.</p>'
    return
  }
  legacyLeadsCache = result.data
  renderLegacyLeadsList()
}

// Read-only history view - frozen, nothing here writes anywhere. Fields
// shown are exactly what's in these 9 records' payloads (checked against
// the real data: contact_name, company_name, source, notes - nothing
// else was ever stored on a Lead), not a guessed-at field set.
function renderLegacyLeadsList() {
  const container = document.getElementById('legacy-leads-rows')
  if (!legacyLeadsCache.length) {
    container.innerHTML = '<p class="empty-state">No leads.</p>'
    return
  }

  container.innerHTML = legacyLeadsCache.map(l => {
    const p = l.payload ?? {}
    const isExpanded = expandedLegacyLeadId === l.id
    return `
    <div class="record-card">
      <div class="record-card-main">
        <div class="record-card-title-row">
          <span class="record-card-title">${escHtml(p.contact_name ?? '--')}</span>
          <span class="tag">${escHtml(l.status)}</span>
        </div>
        <div class="record-card-meta">${escHtml(p.company_name ?? '--')} · ${escHtml(p.source ?? '--')}</div>
      </div>
      <div class="record-card-side">
        <span class="record-card-stat">${daysAgo(l.created_at)} ago</span>
        <button class="btn-text" onclick="toggleLegacyLeadExpand('${l.id}')">${isExpanded ? 'Close' : 'View'}</button>
      </div>
    </div>
    ${isExpanded ? renderLegacyLeadHistoryPanel(l) : ''}
    `
  }).join('')
}

function renderLegacyLeadHistoryPanel(l) {
  const p = l.payload ?? {}
  return `
  <div class="contact-manage-panel">
    <div class="lead-history-grid">
      <span class="cm-label">Contact</span><span>${escHtml(p.contact_name ?? '--')}</span>
      <span class="cm-label">Company</span><span>${escHtml(p.company_name ?? '--')}</span>
      <span class="cm-label">Source</span><span>${escHtml(p.source ?? '--')}</span>
      <span class="cm-label">Status</span><span>${escHtml(l.status)}</span>
      <span class="cm-label">Created</span><span>${formatDate(l.created_at)}</span>
    </div>
    <div>
      <span class="cm-label">Notes</span>
      <div class="lead-history-notes">${escHtml(p.notes) || '--'}</div>
    </div>
  </div>`
}

window.toggleLegacyLeadExpand = (id) => {
  expandedLegacyLeadId = expandedLegacyLeadId === id ? null : id
  renderLegacyLeadsList()
}

// ── Leads (live) / Contacts ─────────────────────────────────────────────────
// Two filtered views over the same Contact record type, not two separate
// things (2026-08-13 restructure). Leads = status Unqualified or Nurture
// (relabelled from Parked, R1 2026-09-11);
// Contacts = status Qualified, the graduated roster. One shared fetch
// (loadContactsData), one shared cache (contactsCache), one generic row
// renderer (renderContactGrid) called once per view with a different
// status predicate - a status change (Qualify/Park/Unqualify) moves a
// record from one grid to the other on the very next render, since both
// come from the same underlying data.
//
// Qualify/Park/Unqualified are direct row actions (renderContactRowActions
// below), not the old 3-chip Manage picker - that picker is gone. Qualify
// attempts the transition immediately; Park always routes to the Contact
// detail page (contact-detail.js), since it now needs a mandatory reason,
// too much for an inline row form. "Manage" survives only for + Create
// (Qualified only) and Delete.
let contactsCache = []
let accountsCache = []
let industriesCache = []
let leadsMineOnly = false
let contactsMineOnly = false

document.getElementById('live-leads-mine-toggle').addEventListener('click', () => {
  leadsMineOnly = !leadsMineOnly
  document.getElementById('live-leads-mine-toggle').textContent = `Mine: ${leadsMineOnly ? 'On' : 'Off'}`
  renderBothContactGrids()
})
document.getElementById('contacts-mine-toggle').addEventListener('click', () => {
  contactsMineOnly = !contactsMineOnly
  document.getElementById('contacts-mine-toggle').textContent = `Mine: ${contactsMineOnly ? 'On' : 'Off'}`
  renderBothContactGrids()
})

// Accounts/industries are re-fetched on every load, not cached across
// calls - a Contact saved via "+ New account" needs the new account to
// show up in the very next render, and this list is small enough in this
// dev-stage app that the extra round trip isn't worth a staleness bug.
//
// contactsLoadToken guards against a real race found during jsdom
// verification: every stage change reloads afterward, so a slow initial
// load and a fast transition-triggered reload can be in flight together,
// and without this guard whichever resolves last wins - a slower, older
// response can silently overwrite newer data
// on screen. Each call captures its own token; only the most recently
// started call is allowed to apply its result.
let contactsLoadToken = 0

/**
 * @param {boolean} [force] - true after a WRITE. The shared cache serves
 *   inside its stale window, so a save followed by an unforced reload would
 *   repaint the value the save replaced. Freshness is therefore a property of
 *   the write rather than of the stale window's length.
 */
async function loadContactsData(force) {
  const myToken = ++contactsLoadToken
  // ── PERF ROUND: ONE FETCH, THROUGH THE SHARED CACHE ────────────────────
  //
  // THE TOKEN ABOVE WAS NEVER THE PROBLEM AND IS NOT THE FIX. It drops a
  // stale RENDER, which is correct and stays. It does not drop a stale
  // REQUEST, so boot paid for four full lists and threw three away:
  // `showApp` calls `navigate` four times - twice from Supabase's auth
  // `_notifyAllSubscribers` and twice from `init` - and `navigate` calls this
  // for both the leads and contacts views. Measured by reading the initiator
  // stack of every request, not inferred.
  //
  // `window.tmsContacts` is the React bundle's query cache, which
  // deduplicates in flight and serves inside its stale window. The bundle
  // loads BEFORE this file, so it is there; the fallback is kept anyway,
  // because a seam that has to exist is a seam that fails silently when it
  // does not.
  const contactsCall = window.tmsContacts
    ? window.tmsContacts({ force: !!force })
    : api('GET', '/api/contacts')
  const [result, accResult, indResult] = await Promise.all([
    contactsCall,
    api('GET', '/api/accounts'),
    api('GET', '/api/industries'),
  ])
  if (myToken !== contactsLoadToken) return // a newer load has since started; drop this stale one

  if (accResult.ok) accountsCache = accResult.data
  if (indResult.ok) industriesCache = indResult.data

  if (!result.ok) {
    document.getElementById('live-leads-rows').innerHTML =
      '<p class="empty-state">Failed to load leads.</p>'
    document.getElementById('contacts-rows').innerHTML =
      '<p class="empty-state">Failed to load contacts.</p>'
    return
  }
  contactsCache = result.data
  renderBothContactGrids()
}

function renderBothContactGrids() {
  renderLeadsCards()
  renderContactGrid('contacts-rows', c => c.status === 'Qualified', contactsMineOnly, 'No contacts yet.')
}

// ── Accounts (Round 5 Phase 10, 2026-08-17) ─────────────────────────────
// Genuinely new module - no list/detail screen existed before this,
// Account was only ever reachable through pickers (Round 4's own
// investigation). List view reuses accountsCache but always refetches
// fresh on load (same "small enough in this dev-stage app, staleness
// risk isn't worth caching" reasoning loadContactsData's own comment
// above already gives for the exact same table).
async function loadAccountsList() {
  const result = await api('GET', '/api/accounts')
  if (!result.ok) {
    document.getElementById('accounts-rows').innerHTML = '<p class="empty-state">Failed to load accounts.</p>'
    return
  }
  accountsCache = result.data
  renderAccountsList(accountsCache)
}

function renderAccountsList(accounts) {
  const el = document.getElementById('accounts-rows')
  if (!accounts.length) {
    el.innerHTML = '<p class="empty-state">No accounts yet.</p>'
    return
  }
  // Parent Account name resolution: a plain client-side lookup against
  // this same already-fetched list - every Parent Account is itself a
  // real Account, so it's always present in the same array, no second
  // fetch needed.
  const byId = {}
  for (const a of accounts) byId[a.id] = a
  const sorted = [...accounts].sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
  el.innerHTML = sorted.map(a => {
    const p = a.payload ?? {}
    const parentName = a.parent_account_id ? (byId[a.parent_account_id]?.payload?.name ?? '--') : '--'
    return `
    <div class="record-grid-row" onclick="navigate('account-detail', '${a.id}')">
      <div class="rg-name">
        <div class="rg-title">${escHtml(p.name ?? '--')}</div>
        <div class="rg-meta">${escHtml(a.reference_code || 'Not yet generated')}</div>
      </div>
      <span class="rg-combined">${escHtml(parentName)}</span>
      <span class="rg-combined">${formatDate(a.created_at)}</span>
    </div>`
  }).join('')
}

// "+ New Account" - a minimal, single-field prompt (see index.html's own
// comment on #new-account-modal for why this stays lightweight rather
// than duplicating the full Account Details field set again) - creates
// via the same real POST /api/accounts Round 4 already built and proved,
// then navigates straight to the new Account's own detail page to fill
// in everything else via click-to-edit.
function openNewAccountModal() {
  document.getElementById('new-account-name').value = ''
  document.getElementById('new-account-error').classList.add('hidden')
  document.getElementById('new-account-modal').classList.remove('hidden')
  document.getElementById('new-account-name').focus()
}
function closeNewAccountModal() {
  document.getElementById('new-account-modal').classList.add('hidden')
}
async function saveNewAccount() {
  const name = document.getElementById('new-account-name').value.trim()
  const errEl = document.getElementById('new-account-error')
  errEl.classList.add('hidden')
  if (!name) {
    errEl.textContent = 'Account Name is required.'
    errEl.classList.remove('hidden')
    return
  }
  const result = await api('POST', '/api/accounts', { name })
  if (!result.ok) {
    errEl.textContent = result.data?.error ?? 'Failed to create Account.'
    errEl.classList.remove('hidden')
    return
  }
  closeNewAccountModal()
  navigate('account-detail', result.data.id)
}
document.getElementById('btn-new-account').addEventListener('click', openNewAccountModal)
document.getElementById('new-account-cancel').addEventListener('click', closeNewAccountModal)
document.getElementById('new-account-modal').addEventListener('click', (e) => {
  if (e.target.id === 'new-account-modal') closeNewAccountModal()
})
document.getElementById('new-account-save').addEventListener('click', saveNewAccount)
document.getElementById('btn-back-account-detail').addEventListener('click', () => navigate('accounts'))

// Shared core of the Add Note mechanism (2026-08-14): just the write,
// into the same real notes array every note-producing action already
// uses (field-edit saves, Park, and now this). Deliberately not the
// whole mechanism end to end - the list card (many rows, needs to find
// its own input via the clicked button, refreshes via loadContactsData)
// and the detail page's onCdAddNoteClick (one singleton input by id,
// refreshes via loadContactDetail) run in genuinely different DOM
// contexts and need different refresh targets, so each keeps its own
// thin wrapper around this one real write.
//
// Round 38: THE THIRD ARGUMENT IS THE RECORD THE NOTES WERE READ FROM, not the
// notes. A note is added by prepending to the whole array and writing the whole
// array back, which is a read-modify-write performed in the browser: two people
// adding a note at the same moment both prepend to the array they read, and the
// second write keeps only its own note. The revision the array was read at is
// what makes that refusable, so it travels WITH the array rather than as a
// fourth positional argument a caller can quietly omit.
async function addContactNote(contactId, text, source) {
  const note = {
    text,
    at: new Date().toISOString(),
    by: currentSession?.user?.email ?? '',
  }
  return api('PATCH', `/api/contacts/${contactId}`, {
    payload: { notes: [note, ...(source?.notes ?? [])] },
    expected_revision: source?.expectedRevision ?? null,
  })
}

// Leads: the prototype's real card layout (Terminus_Ops_dc.html:414-472,
// the meta line built the same way at its leadRows mapping, line 10664:
// [jobRole, industry, country].filter(Boolean).join(' · ')), split out
// of renderContactGrid (2026-08-14) so Contacts' own grid layout and
// actions below stay completely unchanged - this is Leads-only.
//
// No Qualify/Park/Manage cluster here anymore (2026-08-14, confirmed):
// those are detail-page-only actions now, this list is for tracking and
// note-taking. The whole card navigates to the detail page on click;
// the notes block (.record-card-divider) stops that click from bubbling
// via its own stopPropagation, so typing a note or clicking Add Note
// never navigates away - tested explicitly via a real click+type+Add
// Note sequence, then a separate click elsewhere on the same card.
//
// notes.slice(0, 2) is correct without a reverse: every note-writing
// path (saveCdFields, onCdAddNoteClick, Park) unshifts the newest note
// to the front, so payload.notes is already newest-first - same
// assumption renderCdNotes already makes on the detail page.
//
// Add Note is the same click-to-edit-in-place mechanism as the detail
// page (2026-08-14, reversed the earlier decision to keep this list's
// mechanism separate - confirmed deliberate now, not an oversight),
// positioned above the two rendered notes rather than beside a "Notes
// History" label this card doesn't have: idle/open-empty-disabled/
// open-dirty-green, same three states, same .ref-field-edit/.dirty
// green underline, same .ref-field-discard. No global open-state
// variable like the detail page's cdNoteOpen - this list renders many
// cards at once, so state is read directly off each card's own DOM
// (wrap.classList.contains('hidden')) rather than tracked separately
// per card. No explicit reset-on-render function needed either
// (unlike the detail page's resetCdNoteInput): renderLeadsCards()
// already rebuilds every card's HTML from scratch on every call, so
// idle is just what a fresh render produces.
// ── P4: THE LEADS CARDS ARE REACT NOW ────────────────────────────────────
//
// The redesign needs notes with an expand control and an inline follow-up
// task, and BOTH ALREADY EXIST as React components used by the Lead detail
// screen. Rebuilding either here in vanilla would be two implementations of
// one behaviour - and the notes model in particular has been ruled on twice in
// this round already.
//
// So this delegates. The shell keeps the page-head, the Mine toggle and the
// New lead button; React owns only `#live-leads-rows`.
//
// The vanilla body below is left in place, unreachable, for ONE round: it is
// the revert path, and the whole card markup would otherwise have to be
// reconstructed from git to restore it. It is dead code with a date on it, and
// it is named in the P4 report so it is removed rather than forgotten.
function renderLeadsCards() {
  // NOT window.renderLeadsCards: this very function IS that property, because
  // a top-level declaration in a classic script defines one and app.js loads
  // after the bundle. Calling it would be calling itself.
  if (typeof window.mountLeadsList === 'function') { window.mountLeadsList(); return }
  return renderLeadsCardsVanilla()
}

function renderLeadsCardsVanilla() {
  const container = document.getElementById('live-leads-rows')
  const rows = filterMine(contactsCache.filter(c => c.status !== 'Qualified'), leadsMineOnly)
  if (!rows.length) {
    container.innerHTML = `<p class="empty-state">${leadsMineOnly ? 'None owned by you.' : 'No leads.'}</p>`
    return
  }

  container.innerHTML = rows.map(c => {
    const p = c.payload ?? {}
    const account = accountsCache.find(a => a.id === c.parent_record_id)
    const companyDisplay = account?.payload?.name ?? p.company ?? '--'
    const industry = industriesCache.find(i => i.id === c.industry_id)
    const line2 = [companyDisplay, ...[p.jobRole, industry?.name, p.country].filter(Boolean)].join(' · ')
    const line3 = `${p.email ?? '--'} · source ${p.source ?? '--'} · created ${formatDate(c.created_at)}`
    const notes = (p.notes ?? []).slice(0, 2)

    return `
    <div class="record-card record-card-tall is-clickable" onclick="navigate('contact-detail', '${c.id}')">
      <div class="record-card-main">
        <div class="record-card-title-row">
          <span class="record-card-title">${escHtml(p.name ?? '--')}</span>
          <span class="tag">${escHtml(c.status)}</span>
        </div>
        <div class="record-card-meta">${escHtml(line2)}</div>
        <div class="record-card-meta-faint">${escHtml(line3)}</div>
        <div class="ref-notes-text" style="margin-top:10px">${escHtml(p.summary) || 'No summary captured yet.'}</div>

        <div class="record-card-divider" onclick="event.stopPropagation()">
          <button class="btn-sm lead-add-note-btn" onclick="onLeadAddNoteClick(this, '${c.id}')">Add Note</button>
          <div class="ref-field-edit hidden lead-note-input-wrap" style="margin-top:10px">
            <input type="text" class="lead-note-input" placeholder="Record an interaction or update">
            <span class="ref-field-discard" onclick="discardLeadNote(this)">&times;</span>
          </div>
          ${notes.length ? notes.map(n => `
            <div class="ref-notes-row" style="margin-top:10px">
              <span class="ref-notes-when">${formatDateTime(n.at)}</span><span class="ref-notes-author">${escHtml(n.by ?? '--')}</span><span class="ref-notes-text">${escHtml(n.text)}</span>
            </div>`).join('') : '<p class="empty-state" style="margin-top:10px">No notes yet.</p>'}
        </div>
      </div>
    </div>`
  }).join('')
}

window.onLeadAddNoteClick = async function (btn, contactId) {
  const card = btn.closest('.record-card')
  const wrap = card.querySelector('.lead-note-input-wrap')
  const input = card.querySelector('.lead-note-input')

  if (wrap.classList.contains('hidden')) {
    wrap.classList.remove('hidden')
    input.focus()
    btn.disabled = true
    return
  }

  const text = input.value.trim()
  if (!text) return

  const contact = contactsCache.find(c => c.id === contactId)
  const result = await addContactNote(contactId, text, {
    notes: contact?.payload?.notes,
    expectedRevision: contact?.latest_revision_number ?? null,
  })
  if (!result.ok) {
    // A stale write means somebody else wrote to this Contact between this card
    // being rendered and Add Note being clicked. Reloading makes their change
    // visible and re-renders this card against a current revision, so clicking
    // Add Note again lands. The typed text is deliberately left in the box.
    //
    // LIMITATION, STATED RATHER THAN HIDDEN: a list card has no notice surface,
    // so this is a silent refusal followed by a visible refresh. Every other
    // failure on this path was already silent before this change; a 409 is the
    // first one where the person needs to know why nothing happened.
    if (result.status === 409) await loadContactsData(true)
    return
  }

  await loadContactsData(true)
}

window.discardLeadNote = function (discardEl) {
  const card = discardEl.closest('.record-card')
  const wrap = card.querySelector('.lead-note-input-wrap')
  const input = card.querySelector('.lead-note-input')
  const btn = card.querySelector('.lead-add-note-btn')
  input.value = ''
  wrap.classList.add('hidden')
  wrap.classList.remove('dirty')
  btn.disabled = false
  btn.classList.remove('btn-primary')
}

// Delegated, not a per-card addEventListener: renderLeadsCards() fully
// regenerates every card's HTML on each render, so any listener
// attached directly to a .lead-note-input would be gone the next time
// that card re-renders. One listener on the static container catches
// every current and future card's input events via bubbling.
document.getElementById('live-leads-rows').addEventListener('input', (e) => {
  if (!e.target.matches('.lead-note-input')) return
  const card = e.target.closest('.record-card')
  const wrap = card.querySelector('.lead-note-input-wrap')
  const btn = card.querySelector('.lead-add-note-btn')
  const text = e.target.value.trim()
  btn.disabled = !text
  btn.classList.toggle('btn-primary', !!text)
  wrap.classList.toggle('dirty', !!text)
})

// Discrepancy from the prototype's Contacts spec, flagged: Job Role has no
// backing field anywhere in the Contact schema built this session -
// rendered as -- rather than inventing one this pass. Company/Account is
// rendered as a single line, not the prototype's two-line company+account
// cell: the prototype assumed two distinct data sources (a free-text
// company plus a linked account), but this Contact model only ever has
// one - the Account, via parent_record_id.
function renderContactGrid(containerId, statusPredicate, mineOnly, emptyLabel) {
  const container = document.getElementById(containerId)
  const rows = filterMine(contactsCache.filter(statusPredicate), mineOnly)
  if (!rows.length) {
    container.innerHTML = `<p class="empty-state">${mineOnly ? 'None owned by you.' : emptyLabel}</p>`
    return
  }

  container.innerHTML = rows.map(c => {
    const p = c.payload ?? {}
    // Once linked, the real Account's name is authoritative and takes
    // over display everywhere - the free-text company (as typed at fast
    // lead entry) is the fallback until then, never the other way round.
    const account = accountsCache.find(a => a.id === c.parent_record_id)
    const companyDisplay = account?.payload?.name ?? p.company ?? '--'
    const industry = industriesCache.find(i => i.id === c.industry_id)
    return `
    <div class="contact-grid-row" style="cursor:pointer" onclick="navigate('contact-detail', '${c.id}')">
      <div class="contact-row-name">
        <div class="rg-title">${escHtml(p.name ?? '--')}</div>
      </div>
      ${renderContactCountCell(c)}
      <span>${escHtml(companyDisplay)}</span>
      <span>${escHtml(industry?.name ?? '--')}</span>
      <span>${escHtml(p.jobRole ?? '--')}</span>
      <span>${escHtml(p.email ?? '--')}</span>
      <span>${escHtml(p.source ?? '--')}</span>
      <div class="contact-row-actions">${renderContactRowActions(c)}</div>
    </div>
    ${contactCreateFeedback[c.id] ? `<div class="contact-create-feedback-row" onclick="event.stopPropagation()">${contactCreateFeedback[c.id]}</div>` : ''}
    `
  }).join('')
}

// Test Bed/Opportunity counts (2026-08-15) - real record_contacts links
// (contact.linked_test_beds/linked_opportunities, populated by GET
// /api/contacts, matched on (record_id, contact_id) regardless of role),
// not derived client-side. Zero counts render as plain, non-clickable
// text - nothing to show. Non-zero counts show an inline hover preview
// (2026-08-16, Phase 5) rather than opening the shared named-record list
// modal on click - the modal is still used elsewhere (the pre-create
// warning, openLinkedRecordsModal) but a full dialog is heavier than this
// list needs for a quick peek.
//
// The popup is always in the DOM (class="hidden" by default) and toggled
// via plain classList, NOT via a JS state variable + renderBothContactGrids()
// re-render - tried that first and found a real bug: replacing the
// hovered element's own DOM node mid-hover (which innerHTML-based
// re-rendering always does) confuses the browser's mouseenter/mouseleave
// tracking, since those events are edge-triggered against element
// identity. Verified via Puppeteer with instrumented handlers: mouseenter
// fired twice in a loop and mouseleave never fired at all, leaving the
// popup stuck open. Toggling a class on a stable, never-replaced node
// avoids the problem entirely. The wrapper (contact-count-hover)
// contains both the label and the popup, so moving from one into the
// other never counts as leaving.
function renderContactCountCell(c) {
  const tb = c.linked_test_beds ?? []
  const opp = c.linked_opportunities ?? []
  const tbLabel = `${tb.length} Test Bed${tb.length === 1 ? '' : 's'}`
  const oppLabel = `${opp.length} Opportunit${opp.length === 1 ? 'y' : 'ies'}`
  const tbSpan = tb.length ? renderContactCountHover('test_bed', tb, tbLabel) : `<span class="count-zero">${tbLabel}</span>`
  const oppSpan = opp.length ? renderContactCountHover('opportunity', opp, oppLabel) : `<span class="count-zero">${oppLabel}</span>`
  return `<div class="contact-count-cell">${tbSpan}${oppSpan}</div>`
}

function renderContactCountHover(type, records, label) {
  return `
  <span class="contact-count-hover" onmouseenter="event.stopPropagation();this.querySelector('.contact-count-popup').classList.remove('hidden')" onmouseleave="event.stopPropagation();this.querySelector('.contact-count-popup').classList.add('hidden')">
    <span class="count-link">${label}</span>
    ${renderContactCountPopup(records, type)}
  </span>`
}

function renderContactCountPopup(records, type) {
  const view = type === 'test_bed' ? 'test-bed-detail' : 'opportunity-detail'
  const items = records.map(r => `
    <div class="linked-record-row" onclick="event.stopPropagation();navigate('${view}', '${r.id}')">
      <span>${escHtml(r.name || 'Untitled')}</span>
    </div>`).join('')
  return `<div class="contact-count-popup hidden">${items}</div>`
}

// Qualify/Park/Unqualified moved to the detail page only (2026-08-14) -
// this list is for tracking and note-taking now, not stage actions.
// renderContactRowActions is Contacts-only (Leads has its own
// renderLeadsCards above), so c.status is always 'Qualified' here - the
// old isQualified branch this used to guard + Create with is dead in
// this caller and was removed (2026-08-16, Phase 5) along with it.
//
// + Create is now a hover-triggered dropdown, matching the prototype's
// own Contacts row exactly (Terminus Ops.dc.html:303-311), not the old
// click-triggered "Manage" popup. Same always-in-DOM-toggle-a-class
// approach as the count preview above, for the same reason (see the
// comment there) - a state variable + full re-render on hover replaces
// the hovered node itself and breaks mouseleave. The wrapper
// (contact-create-hover) contains both the trigger label and the
// dropdown, so moving from one into the other never counts as leaving.
// Delete stays a plain click, same as the prototype's separate ✕.
let contactCreateFeedback = {} // contactId -> feedback HTML | null

function renderContactRowActions(c) {
  // A5: CREATE OPENS ON CLICK, not on hover.
  //
  // Ruled: the list and the detail screen open it the same way, and click is
  // the more robust of the two - a hover menu is unreachable on a touch screen
  // and closes the moment the pointer strays. The detail screen has opened on
  // click since the contact-mode round; this brings the list to it.
  //
  // `.contact-create-hover` KEEPS ITS NAME and its rule: it is the positioned
  // anchor the absolute dropdown hangs from, which is a layout job and has
  // nothing to do with hovering. Renaming it would edit the stylesheet for no
  // behaviour.
  //
  // Every handler stops propagation, because the row itself navigates.
  return `
  <span class="contact-create-hover">
    <button type="button" class="contact-create-trigger" aria-haspopup="menu" aria-expanded="false"
      onclick="event.stopPropagation();toggleContactCreateMenu(this)">+ Create</button>
    <div class="contact-create-dropdown hidden" role="menu" onclick="event.stopPropagation()">
      <button type="button" role="menuitem" class="contact-create-item" onclick="event.stopPropagation();closeContactCreateMenus();onContactCreateClick('${c.id}', 'test-bed')">Test Bed</button>
      <button type="button" role="menuitem" class="contact-create-item" onclick="event.stopPropagation();closeContactCreateMenus();onContactCreateClick('${c.id}', 'opportunity')">Opportunity</button>
    </div>
  </span>
  <button class="btn-text" onclick="event.stopPropagation();deleteContact('${c.id}')">✕</button>
  `
}

/**
 * A5: close every open LIST-ROW menu, so two can never be open at once.
 *
 * SCOPED TO `.contact-create-hover`, WHICH IS THIS FILE'S OWN ANCHOR, and that
 * scope is the whole point rather than tidiness.
 *
 * The first version queried `.contact-create-dropdown` DOCUMENT-WIDE. The
 * contact DETAIL screen's Create menu is React's, and it wears that same class
 * because it wears the estate's declared treatment for this control - which is
 * correct, and is what Verification 7 asks for. So this function reached into
 * a React-owned subtree, added `hidden` to a menu React had just opened and
 * forced its trigger's `aria-expanded` back to false.
 *
 * The detail screen's Create then did NOTHING on click while the list's went
 * on working, which is exactly how it was reported. React had opened the menu;
 * this had closed it in the same tick, and React does not re-render because its
 * own state still says open.
 *
 * VANILLA DOES NOT REACH INTO REACT'S DOM. The detail menu is anchored in
 * `.cd-create-anchor` and owns its own outside-click and Escape handling.
 */
window.closeContactCreateMenus = () => {
  document.querySelectorAll('.contact-create-hover .contact-create-dropdown').forEach((d) => {
    d.classList.add('hidden')
    const t = d.parentElement && d.parentElement.querySelector('.contact-create-trigger')
    if (t) t.setAttribute('aria-expanded', 'false')
  })
}

window.toggleContactCreateMenu = (trigger) => {
  const drop = trigger.parentElement.querySelector('.contact-create-dropdown')
  const wasOpen = !drop.classList.contains('hidden')
  closeContactCreateMenus()
  if (!wasOpen) {
    drop.classList.remove('hidden')
    trigger.setAttribute('aria-expanded', 'true')
  }
}

// A5: a menu that only closes by choosing is one left open behind whatever
// happens next. ONE listener for the whole list rather than one per row.
document.addEventListener('click', (e) => {
  if (!e.target.closest || !e.target.closest('.contact-create-hover')) closeContactCreateMenus()
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeContactCreateMenus()
})

window.onContactCreateClick = (id, type) => {
  createFromContact(id, type)
}

// Pre-create warning - narrowed (2026-08-16, applied symmetrically to
// both Test Bed and Opportunity per Phase 1's own "applies symmetrically
// to both initialLead and customerLead" precedent) to genuinely check
// the origin-contact field, not any record_contacts link regardless of
// role. The check exists to avoid a duplicate record for the same
// ORIGINATING contact, which is what Client Lead (initialLead) /
// customerLead represent - a Contact who merely holds some buyer role on
// an unrelated record isn't that, and used to trigger this warning
// anyway (the old c.linked_test_beds/linked_opportunities check, still
// used unchanged by the Records column's hover preview below - Phase 5,
// deliberately not touched here, matches on (record_id, contact_id)
// regardless of role by design, a different job than this warning's).
//
// Neither origin-contact field has a record_contacts role of its own to
// filter by - the row written at creation is always role 'commercial
// buyer' regardless (contacts.js's linkContact default), so the only
// reliable signal is a direct match against the record's own
// initialLead/customerLead string against this contact's current name,
// same value it was copied from at creation. Always a fresh fetch, not
// testBedsCache/opportunitiesCache - neither is guaranteed populated
// here, only once its own list has been visited. Fails open (no
// warning) on a fetch error - a courtesy check, not a hard block, so a
// network hiccup shouldn't stop a legitimate create.
window.createFromContact = async (id, type) => {
  const c = contactsCache.find(cc => cc.id === id)
  const recordType = type === 'opportunity' ? 'opportunity' : 'test_bed'
  const contactName = c?.payload?.name ?? ''

  let existing = []
  if (contactName) {
    const path = recordType === 'opportunity' ? '/api/opportunities' : '/api/test-beds'
    const leadKey = recordType === 'opportunity' ? 'customerLead' : 'initialLead'
    const result = await api('GET', path)
    const records = result.ok ? result.data : []
    existing = records
      .filter(r => (r.payload?.[leadKey] ?? '') === contactName)
      .map(r => ({ id: r.id, name: r.payload?.name || r.reference_code || 'Untitled' }))
  }

  if (existing.length) {
    const name = c?.payload?.name || 'This contact'
    openLinkedRecordsModal({
      heading: `${name} already linked to`,
      records: existing,
      type: recordType,
      // Round 3 Phase 2 (2026-08-17): Opportunity only, per that round's
      // brief scope. Round 5 Phase 2 (2026-08-17): Test Bed's own label
      // renamed from 'Add Another' to 'Add New', its own brief's explicit
      // instruction, done alongside the naming-distinguishing fix since
      // 'Add Another' implied "another one just like it," which is
      // exactly the behaviour this phase corrects.
      proceedLabel: recordType === 'opportunity' ? 'Create New Opportunity' : 'Add New',
      // Round 10 Phase 1: for a Test Bed the warning is still the first
      // decision ("you already have one, still want another?"), and the
      // name dialogue is the second. Kept as two steps rather than merged
      // because the warning is shared with Opportunity and folding a Test
      // Bed-only field into it would fork a shared mechanism.
      onProceed: () => startCreateFromContact(id, type),
    })
    return
  }

  startCreateFromContact(id, type)
}

// Round 21 Phase 8: BOTH now go through the name dialogue.
//
// Opportunity used to create directly, and the server filled the name in
// from the Account, so every Opportunity for one Account got the same name.
// The dialogue was already here and already correct for Test Bed; what was
// missing was asking.
//
// The Test Bed path is unchanged in behaviour. The dialogue is parameterised
// by type rather than copied, and its ids, handlers, focus trap and Escape
// owner are the same ones Test Bed has used since Round 10.
async function startCreateFromContact(id, type) {
  await openNewRecordModal(id, type === 'test-bed' ? 'test-bed' : 'opportunity')
}

let ntbContactId = null
let ntbKeydownHandler = null
// Which record type the shared name dialogue is currently creating.
let ntbType = 'test-bed'

// Parameterised by type, Round 21 Phase 8. Test Bed's behaviour is unchanged:
// same element ids, same handlers, same focus trap, same Escape owner, and
// the same suggested-name endpoint. Only the three strings differ.
async function openNewRecordModal(contactId, type) {
  ntbType = type
  const isBed = type === 'test-bed'
  document.getElementById('new-test-bed-heading').textContent = isBed ? 'New Test Bed' : 'New Opportunity'
  document.getElementById('new-test-bed-label').textContent = isBed ? 'Test Bed name' : 'Opportunity name'
  document.getElementById('new-test-bed-save').textContent = isBed ? 'Create Test Bed' : 'Create Opportunity'
  document.getElementById('new-test-bed-sub').textContent = isBed
    ? 'Name this Test Bed. The suggested name is based on the Account, and can be replaced.'
    : 'Name this Opportunity. The suggested name is based on the Account, and should be replaced: '
      + 'an Account usually has more than one Opportunity, and identical names make the pipeline list unreadable.'
  ntbContactId = contactId
  const modal = document.getElementById('new-test-bed-modal')
  const input = document.getElementById('new-test-bed-name')
  const err = document.getElementById('new-test-bed-error')
  err.classList.add('hidden')
  input.value = ''
  input.placeholder = 'Loading suggested name...'
  modal.classList.remove('hidden')

  // The default is the server's, computed by the same function the create
  // endpoint itself uses, so what is offered is by construction what would
  // otherwise have been applied.
  const result = await api('GET', `/api/contacts/${contactId}/test-bed-name-suggestion`)
  if (ntbContactId !== contactId) return // dialogue closed or reopened meanwhile
  if (result.ok) {
    input.value = result.data.suggestedName ?? ''
    input.placeholder = ''
  } else {
    input.placeholder = ''
    err.textContent = result.data?.error ?? 'Could not load a suggested name. Type one to continue.'
    err.classList.remove('hidden')
  }
  input.focus()
  input.select()

  ntbKeydownHandler = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeNewTestBedModal(); return }
    if (e.key === 'Enter' && document.activeElement === input) { e.preventDefault(); saveNewTestBed(); return }
    if (e.key !== 'Tab') return
    const focusable = [...modal.querySelectorAll('input, button')].filter(el => el.offsetParent !== null && !el.disabled)
    if (!focusable.length) return
    const first = focusable[0], last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }
  document.addEventListener('keydown', ntbKeydownHandler)
}

function closeNewTestBedModal() {
  document.getElementById('new-test-bed-modal').classList.add('hidden')
  if (ntbKeydownHandler) { document.removeEventListener('keydown', ntbKeydownHandler); ntbKeydownHandler = null }
  ntbContactId = null
}

async function saveNewTestBed() {
  if (!ntbContactId) return
  const input = document.getElementById('new-test-bed-name')
  const err = document.getElementById('new-test-bed-error')
  const name = input.value.trim()
  if (!name) {
    err.textContent = ntbType === 'test-bed' ? 'Enter a name for this Test Bed.' : 'Enter a name for this Opportunity.'
    err.classList.remove('hidden')
    input.focus()
    return
  }
  const btn = document.getElementById('new-test-bed-save')
  btn.disabled = true
  const original = btn.textContent
  btn.textContent = 'Creating...'
  const contactId = ntbContactId
  const type = ntbType
  try {
    await performCreateFromContact(contactId, type, name)
  } finally {
    btn.disabled = false
    btn.textContent = original
  }
}

document.getElementById('new-test-bed-cancel').addEventListener('click', closeNewTestBedModal)
document.getElementById('new-test-bed-save').addEventListener('click', saveNewTestBed)
document.getElementById('new-test-bed-modal').addEventListener('click', (e) => {
  if (e.target.id === 'new-test-bed-modal') closeNewTestBedModal()
})

// Writes into contactCreateFeedback + a full re-render, not a direct DOM
// write (2026-08-16, Phase 5) - the old feedback div lived inside the
// click-toggled Manage popup, which stayed open until dismissed; the new
// + Create dropdown is hover-only and closes the moment the mouse leaves
// it (already closed by the time this async call resolves), so the
// result needs to persist in state and render as its own row under the
// contact, independent of hover state.
async function performCreateFromContact(id, type, name) {
  const path = type === 'opportunity' ? `/api/contacts/${id}/create-opportunity` : `/api/contacts/${id}/create-test-bed`
  // Always sends a name. The Opportunity route now requires one, and the
  // Test Bed route already did; the old `name ? {name} : undefined` was what
  // let an Opportunity be created with none at all.
  const result = await api('POST', path, { name })

  // A failed create must leave the dialogue OPEN with the reason on it -
  // closing first would strand the user on the list with a message they
  // did not see fail.
  if (!result.ok) {
    const err = document.getElementById('new-test-bed-error')
    if (name && err && !document.getElementById('new-test-bed-modal').classList.contains('hidden')) {
      err.textContent = result.data?.error ?? 'Failed to create Test Bed.'
      err.classList.remove('hidden')
      return
    }
    contactCreateFeedback[id] = `<p class="msg-error">${escHtml(result.data.error ?? 'Failed to create record.')}</p>`
    renderBothContactGrids()
    return
  }
  closeNewTestBedModal()
  contactCreateFeedback[id] = null
  renderBothContactGrids()

  // Round 3 Phase 2 (2026-08-17): Opportunity navigates straight to the new
  // record's detail page rather than leaving the user on the Contacts list
  // with a manual "View it" link. Applies to both the path that goes through
  // the linked-records warning above and the plain first-Opportunity path
  // (they share this one function) - there's no reason the same create action
  // should behave differently depending on whether a warning happened to fire
  // first. Test Bed was untouched, the brief scoped that round to Opportunity
  // only.
  //
  // Round 14 Phase 4 (2026-08-20): Test Bed now does the same, on the same
  // reasoning: the user has just named it and the next thing they do is fill
  // it in. THIS CLOSES A STATED GAP RATHER THAN BUILDING ON A GUESS. Round 14
  // Phase 0 drove the Opportunity path on a clean Contact and confirmed it
  // still lands on view-opportunity-detail, so the precedent being followed
  // was verified rather than assumed. Round 6 Phase 2 once found a brief
  // citing a precedent removed three rounds earlier, which is why that check
  // ran before this line was written.
  //
  // The naming dialogue is already closed above, so nothing is left sitting
  // over the detail screen. The "Created. View it" feedback row is gone: a
  // link to a page you have just been taken to is a control with nothing to
  // do.
  navigate(type === 'opportunity' ? 'opportunity-detail' : 'test-bed-detail', result.data.id)
}

// Not routed through openDiscardConfirm (2026-08-15 check): that dialog's
// heading/button text ("Discard unsaved changes?" / "Keep editing" /
// "Discard") is hardcoded in index.html for the unsaved-edits case it
// was built for (Park, New Lead, contact-detail's guarded actions) and
// has no way to interpolate a record name - reusing it here would either
// misword the prompt or require changing it everywhere else it's used.
// Built as its own dialog instead, same mechanics (focus trap, Escape,
// backdrop-click cancels) as openDiscardConfirm, not duplicated logic
// bolted onto it.
window.deleteContact = (id) => {
  const c = contactsCache.find(cc => cc.id === id)
  const name = c?.payload?.name ?? 'this contact'
  openConfirmDelete(name, async () => {
    const result = await api('DELETE', `/api/contacts/${id}`)
    if (!result.ok) return
    await loadContactsData(true)
  })
}

let confirmDeleteCallback = null
let confirmDeleteKeydownHandler = null

function openConfirmDelete(name, onConfirm) {
  confirmDeleteCallback = onConfirm
  document.getElementById('confirm-delete-name').textContent = name
  document.getElementById('confirm-delete-modal').classList.remove('hidden')
  document.getElementById('confirm-delete-cancel').focus()

  confirmDeleteKeydownHandler = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      closeConfirmDelete()
      return
    }
    if (e.key !== 'Tab') return
    const focusable = [document.getElementById('confirm-delete-cancel'), document.getElementById('confirm-delete-confirm')]
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }
  document.addEventListener('keydown', confirmDeleteKeydownHandler)
}

function closeConfirmDelete() {
  document.getElementById('confirm-delete-modal').classList.add('hidden')
  if (confirmDeleteKeydownHandler) {
    document.removeEventListener('keydown', confirmDeleteKeydownHandler)
    confirmDeleteKeydownHandler = null
  }
  confirmDeleteCallback = null
}

document.getElementById('confirm-delete-cancel').addEventListener('click', closeConfirmDelete)
document.getElementById('confirm-delete-confirm').addEventListener('click', () => {
  const callback = confirmDeleteCallback
  closeConfirmDelete()
  if (callback) callback()
})
document.getElementById('confirm-delete-modal').addEventListener('click', (e) => {
  if (e.target.id === 'confirm-delete-modal') closeConfirmDelete()
})

// ── Linked-records modal (2026-08-15) ────────────────────────────────────
// Shared by the Contacts list's count-click (view mode, just a Close
// button) and the pre-create warning (proceed mode, Cancel/proceed-label
// buttons) - same list-rendering, same focus-trap/Escape/backdrop
// mechanics as confirm-delete/discard-confirm, but its own dialog rather
// than repurposing either, same reasoning as why confirm-delete didn't
// reuse discard-confirm: the wording and button set genuinely differ.
function renderLinkedRecordsList(records, type) {
  if (!records.length) return '<p class="empty-state">None yet.</p>'
  const view = type === 'test_bed' ? 'test-bed-detail' : 'opportunity-detail'
  return records.map(r => `
    <div class="linked-record-row" onclick="closeLinkedRecordsModal();navigate('${view}', '${r.id}')">
      <span>${escHtml(r.name || 'Untitled')}</span>
    </div>`).join('')
}

let linkedRecordsCallback = null
let linkedRecordsKeydownHandler = null

// opts: { heading, records, type, proceedLabel, onProceed }. onProceed
// present -> warning mode (Cancel + proceed button); absent -> view mode
// (just Close).
function openLinkedRecordsModal(opts) {
  linkedRecordsCallback = opts.onProceed ?? null
  document.getElementById('linked-records-heading').textContent = opts.heading
  document.getElementById('linked-records-list').innerHTML = renderLinkedRecordsList(opts.records, opts.type)

  const cancelBtn = document.getElementById('linked-records-cancel')
  const proceedBtn = document.getElementById('linked-records-proceed')
  const closeBtn = document.getElementById('linked-records-close')

  if (opts.onProceed) {
    cancelBtn.classList.remove('hidden')
    proceedBtn.classList.remove('hidden')
    proceedBtn.textContent = opts.proceedLabel ?? 'Proceed anyway'
    closeBtn.classList.add('hidden')
  } else {
    cancelBtn.classList.add('hidden')
    proceedBtn.classList.add('hidden')
    closeBtn.classList.remove('hidden')
  }

  document.getElementById('linked-records-modal').classList.remove('hidden')
  ;(opts.onProceed ? cancelBtn : closeBtn).focus()

  linkedRecordsKeydownHandler = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      closeLinkedRecordsModal()
      return
    }
    if (e.key !== 'Tab') return
    const focusable = [cancelBtn, proceedBtn, closeBtn].filter(el => !el.classList.contains('hidden'))
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }
  document.addEventListener('keydown', linkedRecordsKeydownHandler)
}

function closeLinkedRecordsModal() {
  document.getElementById('linked-records-modal').classList.add('hidden')
  if (linkedRecordsKeydownHandler) {
    document.removeEventListener('keydown', linkedRecordsKeydownHandler)
    linkedRecordsKeydownHandler = null
  }
  linkedRecordsCallback = null
}

document.getElementById('linked-records-cancel').addEventListener('click', closeLinkedRecordsModal)
document.getElementById('linked-records-close').addEventListener('click', closeLinkedRecordsModal)
document.getElementById('linked-records-proceed').addEventListener('click', () => {
  const callback = linkedRecordsCallback
  closeLinkedRecordsModal()
  if (callback) callback()
})
document.getElementById('linked-records-modal').addEventListener('click', (e) => {
  if (e.target.id === 'linked-records-modal') closeLinkedRecordsModal()
})

// ── Shared discard-confirmation dialog ──────────────────────────────────
// One dialog (2026-08-13), used by both New Lead (below) and Park
// (contact-detail.js, loaded after this file, same global scope) for
// Cancel/the close X/Escape while dirty - distinct from backdrop-click's
// own refuse-and-nudge guard (INTERACTION_STANDARDS.md Section 5):
// backdrop-click is accidental, refused outright; these three are
// intentional leave actions, so they get a real choice instead. Defined
// here, not duplicated in contact-detail.js, the strongest guarantee
// both modals can't drift apart on this.
let discardConfirmCallback = null
let discardConfirmKeydownHandler = null

function openDiscardConfirm(onDiscard) {
  discardConfirmCallback = onDiscard
  document.getElementById('discard-confirm-modal').classList.remove('hidden')
  document.getElementById('discard-confirm-keep').focus()

  discardConfirmKeydownHandler = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      closeDiscardConfirm()
      return
    }
    if (e.key !== 'Tab') return
    const focusable = [document.getElementById('discard-confirm-keep'), document.getElementById('discard-confirm-discard')]
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }
  document.addEventListener('keydown', discardConfirmKeydownHandler)
}

function closeDiscardConfirm() {
  document.getElementById('discard-confirm-modal').classList.add('hidden')
  if (discardConfirmKeydownHandler) {
    document.removeEventListener('keydown', discardConfirmKeydownHandler)
    discardConfirmKeydownHandler = null
  }
  discardConfirmCallback = null
}

document.getElementById('discard-confirm-keep').addEventListener('click', closeDiscardConfirm)
document.getElementById('discard-confirm-discard').addEventListener('click', () => {
  const callback = discardConfirmCallback
  closeDiscardConfirm()
  if (callback) callback()
})
// Clicking this dialog's own backdrop maps to Keep editing, same as
// Escape - never a dead click, never Discard from an ambiguous input.
document.getElementById('discard-confirm-modal').addEventListener('click', (e) => {
  if (e.target.id === 'discard-confirm-modal') closeDiscardConfirm()
})

function discardConfirmIsOpen() {
  return !document.getElementById('discard-confirm-modal').classList.contains('hidden')
}

// ── New Lead modal ───────────────────────────────────────────────────────
// Same focus-trap pattern as Park's popup (contact-detail.js:
// cdParkKeydownHandler), plus click-outside-to-close, matching the real
// prototype's backdrop onClick (Terminus Ops.dc.html:4855) - Park
// doesn't have this, confirmed not to retrofit it there in this same
// pass, a separate follow-up. newLeadKeydownHandler is tracked the same
// way, so a handler left attached from a previous open doesn't stack.
let newLeadKeydownHandler = null

// Neither backdrop-click nor Cancel/the close X/Escape may silently
// discard unsaved data (2026-08-13) - a real, contained instance of
// INTERACTION_STANDARDS.md Section 5's deferred unsaved-changes spec,
// same discipline as Park's focus trap being a small slice of Section 4
// rather than the whole system-wide version. Tracked via one delegated
// input/change listener on the panel (catches every text input,
// textarea, and select via bubbling), not per-field. The two guards are
// deliberately different, not the same mechanism reused: backdrop-click
// is an accidental dismissal, refused outright (highlight + warning,
// stays open). Cancel/X/Escape are intentional leave actions, so they
// get a real choice instead, via the shared discard-confirmation dialog
// above - Discard (closes for real) or Keep editing (returns here,
// nothing lost).
// ── R6: THE GRID OWNS THIS, THE SHELL NO LONGER GUESSES ──────────────────
//
// SUPERSEDED, and left visible because a premise failed rather than a
// preference changing:
//
//   document.querySelector('#new-contact-form .modal-panel')
//     .addEventListener('input',  () => { newLeadDirty = true })
//   document.querySelector('#new-contact-form .modal-panel')
//     .addEventListener('change', () => { newLeadDirty = true })
//
// Those two lines inferred "dirty" from any keystroke inside the panel. The
// inference CANNOT SEE A SAVE - which is the defect John reported: save a row,
// the grid empties, "0 ready", and closing still asked to discard. It cannot
// see a PARTIAL save either, where rows the server refused stay behind and the
// grid IS still dirty.
//
// Two readers of one value, and the shell's reader was blind to the event that
// changes it. The grid knows; the grid says so.
//
// A NOTE ON WHY THE ONE-LINE FIX WAS REJECTED. Resetting the flag in the
// existing onDone handler would have closed the screenshot and stayed wrong,
// because onDone fires after a partial save too.
let newLeadDirty = false
window.setNewLeadDirty = (dirty) => { newLeadDirty = !!dirty }

// P5: re-pointed from the retired #btn-save-contact to the grid's own Save.
// The button is React's, so it may not be mounted yet - hence the guard.
function clearNewLeadUnsavedWarning() {
  document.getElementById('nlg-save')?.classList.remove('btn-attention')
  document.getElementById('contact-form-unsaved-warning').classList.add('hidden')
}

// P5: the modal now holds the React batch grid. The shell keeps what a modal
// is - the backdrop, Escape, focus return - and React owns the grid inside it.
// `populateContactFormPickers` and the field focus are gone with the
// single-record form they served.
async function openNewLeadModal() {
  newLeadDirty = false
  document.getElementById('new-contact-form').classList.remove('hidden')
  if (typeof window.mountNewLeadGrid === 'function') window.mountNewLeadGrid()

  newLeadKeydownHandler = (e) => {
    // Inert while the discard-confirmation dialog is stacked on top -
    // its own keydown handler owns Tab/Escape until it closes, or a
    // single Escape press could fire both handlers in the same tick.
    if (discardConfirmIsOpen()) return
    if (e.key === 'Escape') {
      e.preventDefault()
      requestCloseNewLeadModal()
      return
    }
    if (e.key !== 'Tab') return
    const focusable = [...document.querySelectorAll('#new-contact-form .modal-panel input, #new-contact-form .modal-panel select, #new-contact-form .modal-panel textarea, #new-contact-form .modal-panel button')]
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }
  document.addEventListener('keydown', newLeadKeydownHandler)
}

// Cancel/the close X/Escape all route through here: a real choice when
// dirty (the shared discard-confirmation dialog), immediate close when
// clean, unchanged from before.
function requestCloseNewLeadModal() {
  if (newLeadDirty) {
    openDiscardConfirm(closeNewLeadModal)
    return
  }
  closeNewLeadModal()
}

function closeNewLeadModal() {
  document.getElementById('new-contact-form').classList.add('hidden')
  if (newLeadKeydownHandler) {
    document.removeEventListener('keydown', newLeadKeydownHandler)
    newLeadKeydownHandler = null
  }
  document.getElementById('btn-new-contact').focus()
}

document.getElementById('btn-new-contact').addEventListener('click', openNewLeadModal)
// P5: the grid creates leads and asks the shell to refresh the list. The shell
// owns loadContactsData, so the shell is what re-reads - the grid does not
// reach into a cache it does not own.
// AFTER A CREATE, so it forces: the row it exists to show is one the shared
// cache has never seen.
window.renderLeadsCardsAfterCreate = () => { loadContactsData(true) }
// P5: the country/region autofill and the Cancel button went with the
// single-record form. `regionForCountry` still has live callers on the Lead
// Detail address block, so the helper stays and only this call site goes.
document.getElementById('btn-close-new-contact').addEventListener('click', requestCloseNewLeadModal)
document.getElementById('btn-close-new-contact').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); requestCloseNewLeadModal() }
})
document.getElementById('new-contact-form').addEventListener('click', (e) => {
  if (e.target.id !== 'new-contact-form') return
  if (newLeadDirty) {
    // P5: re-pointed to the grid's own Save. The recorded distinction is
    // unchanged - backdrop-click is an accidental dismissal and is refused
    // outright; Escape and the X get a real choice.
    document.getElementById('nlg-save')?.classList.add('btn-attention')
    document.getElementById('contact-form-unsaved-warning').classList.remove('hidden')
    // Guarantees Save + the warning are actually visible, not just
    // "shown" somewhere off-screen if the user was scrolled elsewhere
    // in the panel when they clicked outside.
    document.querySelector('#new-contact-form .new-lead-foot')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    return
  }
  closeNewLeadModal()
})

// P5 (2026-09-11): populateContactFormPickers, saveContact and
// clearContactForm are DELETED with the single-record New Lead form they
// served. Each was defined once and called once, and both call sites went
// with the form, so they were left defined-and-never-called - the
// #deal-form-vanilla shape, where a retired surface that still parses
// absorbs an edit silently and source verification passes while the screen
// does not move. The React batch grid posts to POST /api/contacts itself.
//
// `regionForCountry` is NOT deleted: it has live callers on the Lead Detail
// address block. Only this form's call site went.

// ── Test Beds ─────────────────────────────────────────────────────────────────
// No standalone creation form (removed Milestone 4) - account_id is a hard
// precondition (Milestone 3) with no Account picker built here; creation
// only happens from a Qualified Contact via createFromContact().
let testBedsCache = []
let testBedsMineOnly = false
let tbSortKey = 'created_at'
let tbSortDir = 'desc'
let tbStagesCache = [] // [{stage_name, sort_order, phase}], set once per loadTestBeds()

// Round 9 Phase 6.3: the DETAIL view's own stage list. tbStagesCache is
// populated by loadTestBeds(), the LIST view, so it is empty whenever a
// Test Bed is opened without passing through the list - a direct link, or
// the "View it" button after creating one. Reading it from the stage-tab
// loader made the terminal-stage check silently inert on exactly those
// paths. renderTestBedDetail already fetches the stages it needs for the
// chevron strip and the Next Stage button; this holds on to that result
// instead of fetching a third time.
async function loadTestBeds() {
  const [result] = await Promise.all([
    api('GET', '/api/test-beds'),
    industriesCache.length ? Promise.resolve() : api('GET', '/api/industries').then(r => { if (r.ok) industriesCache = r.data }),
  ])
  tbStagesCache = await fetchStages('test_bed')

  if (!result.ok) {
    document.getElementById('testbeds-tbody').innerHTML =
      `<tr><td colspan="10" class="empty-state">Failed to load test beds.</td></tr>`
    return
  }
  testBedsCache = result.data
  renderTestBedMatrices(filterMine(testBedsCache, testBedsMineOnly))
  renderTestBedsTable(filterMine(testBedsCache, testBedsMineOnly))
}

document.getElementById('testbeds-mine-toggle').addEventListener('click', () => {
  testBedsMineOnly = !testBedsMineOnly
  document.getElementById('testbeds-mine-toggle').textContent = `Mine: ${testBedsMineOnly ? 'On' : 'Off'}`
  renderTestBedMatrices(filterMine(testBedsCache, testBedsMineOnly))
  renderTestBedsTable(filterMine(testBedsCache, testBedsMineOnly))
})

// Same 5-region set as test-bed-detail.js's own REGION_OPTIONS
// (duplicated rather than cross-file referenced, same convention that
// file already uses for contact-detail.js's region list - see its own
// comment there).
const TB_MATRIX_REGIONS = ['Americas', 'Europe & UK', 'Middle East', 'APAC', 'Africa']

// Filter applied to the list below by clicking the matrices (2026-08-16,
// same day, added after Phase 6's first pass): { status?, industry_name?,
// region?, label }. A row label click filters by that row's own
// dimension only; a region header click filters by region only; a cell
// number click combines both (the row's dimension AND that column's
// region) - the combined case is the one the required test evidence
// exercises. Independent of testBedsMineOnly - both apply together in
// renderTestBedsTable.
let tbFilter = null

function applyTbFilter(beds) {
  if (!tbFilter) return beds
  return beds.filter(b => {
    if (tbFilter.status != null && (b.status ?? '') !== tbFilter.status) return false
    if (tbFilter.industry_name != null && (b.industry_name ?? '') !== tbFilter.industry_name) return false
    if (tbFilter.region != null && (b.payload?.region ?? '') !== tbFilter.region) return false
    return true
  })
}

window.setTbFilter = function (filter) {
  tbFilter = filter
  renderTestBedsTable(filterMine(testBedsCache, testBedsMineOnly))
  document.getElementById('tb-filter-bar')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}
window.clearTbFilter = function () {
  tbFilter = null
  renderTestBedsTable(filterMine(testBedsCache, testBedsMineOnly))
}

// Two summary matrices (2026-08-16, Phase 6), matching the prototype's
// own Test Beds list panels exactly (Terminus Ops.dc.html:603-269 area,
// "Test beds by status, by region" / "Test beds by industry, by
// region"). Hover-to-preview on cells (see the Phase 5 count-hover
// comment for why popup visibility is a classList toggle on an
// always-in-DOM node, never a JS state variable + re-render - the same
// mouseenter/mouseleave bug applies here). Click-to-filter on row
// labels, region headers, and individual cells filters the list below
// via tbFilter above - added same-day after the first Phase 6 pass, at
// explicit request, going beyond the prototype's own row/region-only
// click (which never combines both dimensions) since the required test
// evidence specifically needs a single cell's exact combination.
function renderTestBedMatrices(beds) {
  const container = document.getElementById('tb-matrices')
  if (!container) return

  const stageRows = tbStagesCache.length
    ? tbStagesCache.slice().sort((a, b) => a.sort_order - b.sort_order).map(s => ({ key: s.stage_name, label: s.stage_name }))
    : [...new Set(beds.map(b => b.status).filter(Boolean))].sort().map(s => ({ key: s, label: s }))

  const industryRows = industriesCache.slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(i => ({ key: i.name, label: i.name }))
    .filter(row => beds.some(b => (b.industry_name ?? '') === row.key))

  container.innerHTML = `
    <div class="pg-card">
      <div class="pg-card-title">Test beds by stage, by region</div>
      ${renderTbMatrix(beds, stageRows, b => b.status ?? '', 'status')}
    </div>
    <div class="pg-card">
      <div class="pg-card-title">Test beds by industry, by region</div>
      ${renderTbMatrix(beds, industryRows, b => b.industry_name ?? '', 'industry_name')}
    </div>
  `
}

function renderTbMatrix(beds, rowDefs, rowKeyFn, dimensionKey) {
  if (!rowDefs.length) return '<p class="empty-state">No test beds yet.</p>'

  // onclick attributes below are single-quote-delimited so a direct
  // JSON.stringify(...) interpolation (double-quoted JS string values)
  // never collides with the attribute delimiter - same convention
  // contact-detail.js's linkCdAccount call already uses. Filter objects
  // carry the raw, unescaped label text; escaping happens once, only
  // when the filter bar actually renders it as HTML (renderTestBedsTable
  // below) - escaping here too would double-escape it there.
  const header = `
  <div class="tb-matrix-row tb-matrix-head">
    <div></div>
    ${TB_MATRIX_REGIONS.map(r => `
      <div class="tb-matrix-region-head" title="${escHtml(r)}" onclick='setTbFilter(${JSON.stringify({ region: r, label: `Region: ${r}` })})'>${escHtml(r)}</div>`).join('')}
    <div class="tb-matrix-tot-head">Tot</div>
  </div>`

  const rows = rowDefs.map(rowDef => {
    const rowMatches = beds.filter(b => rowKeyFn(b) === rowDef.key)
    const rowFilter = { [dimensionKey]: rowDef.key, label: rowDef.label }
    const cells = TB_MATRIX_REGIONS.map(region => {
      const matches = rowMatches.filter(b => (b.payload?.region ?? '') === region)
      const cellFilter = { [dimensionKey]: rowDef.key, region, label: `${rowDef.label} · Region: ${region}` }
      return renderTbMatrixCell(matches, false, cellFilter)
    }).join('')
    return `
    <div class="tb-matrix-row">
      <div class="tb-matrix-row-label" title="${escHtml(rowDef.label)}" onclick='setTbFilter(${JSON.stringify(rowFilter)})'>${escHtml(rowDef.label)}</div>
      ${cells}
      ${renderTbMatrixCell(rowMatches, true, rowFilter)}
    </div>`
  }).join('')

  return `<div class="tb-matrix">${header}${rows}</div>`
}

function renderTbMatrixCell(matches, isTotal, filter) {
  const cls = isTotal ? 'tb-matrix-tot' : 'tb-matrix-cell'
  if (!matches.length) return `<div class="${cls} tb-matrix-cell-zero">0</div>`
  // Handlers sit on the wrapper (contains both the number and the
  // popup), not the number span alone - same fix as Phase 5's count
  // hover, for the same reason: attaching to the inner element only
  // fires mouseleave the instant the pointer moves down into the popup,
  // since the popup is a sibling, not a descendant, of the number span.
  // Total column's popup anchors right instead of centered (same
  // distinction the prototype itself makes, :211 vs :198) - it's the
  // rightmost track, so a centered popup would overflow the card.
  const popupCls = isTotal ? 'tb-matrix-popup tb-matrix-popup-right' : 'tb-matrix-popup'
  return `
  <span class="tb-matrix-hover" onmouseenter="event.stopPropagation();this.querySelector('.tb-matrix-popup').classList.remove('hidden')" onmouseleave="event.stopPropagation();this.querySelector('.tb-matrix-popup').classList.add('hidden')">
    <span class="${cls}" onclick='event.stopPropagation();setTbFilter(${JSON.stringify(filter)})'>${matches.length}</span>
    <div class="${popupCls} hidden">
      ${matches.map(b => `
        <div class="linked-record-row" onclick="event.stopPropagation();navigate('test-bed-detail', '${b.id}')">
          <span>${escHtml(b.payload?.name || b.reference_code || 'Untitled')}</span>
        </div>`).join('')}
    </div>
  </span>`
}

document.querySelectorAll('#view-test-beds th[data-tb-sort]').forEach(th => {
  th.addEventListener('click', () => {
    const key = th.dataset.tbSort
    if (tbSortKey === key) {
      tbSortDir = tbSortDir === 'asc' ? 'desc' : 'asc'
    } else {
      tbSortKey = key
      tbSortDir = 'asc'
    }
    renderTestBedsTable(filterMine(testBedsCache, testBedsMineOnly))
  })
})

function tbSortValue(b, key) {
  const p = b.payload ?? {}
  switch (key) {
    case 'reference_code': return (b.reference_code ?? '').toLowerCase()
    case 'name': return (p.name ?? '').toLowerCase()
    case 'account_name': return (b.account_name ?? '').toLowerCase()
    case 'city': return (p.city ?? '').toLowerCase()
    case 'region': return (p.region ?? '').toLowerCase()
    case 'status': return (b.status ?? '').toLowerCase()
    case 'terminus_lead': return (p.terminusLead ?? '').toLowerCase()
    case 'client_lead': return (p.initialLead ?? '').toLowerCase()
    case 'indicative_cost': return Number(p.indicativeCost ?? 0)
    case 'created_at': return b.created_at
    default: return ''
  }
}

function renderTestBedsTable(unfilteredBeds) {
  document.querySelectorAll('#view-test-beds th[data-tb-sort]').forEach(th => {
    th.classList.toggle('sort-active', th.dataset.tbSort === tbSortKey)
    const base = th.textContent.replace(/ [▲▼]$/, '')
    th.textContent = th.dataset.tbSort === tbSortKey ? `${base} ${tbSortDir === 'asc' ? '▲' : '▼'}` : base
  })

  const filterBar = document.getElementById('tb-filter-bar')
  if (tbFilter) {
    const beds = applyTbFilter(unfilteredBeds)
    filterBar.innerHTML = `
      <span>Showing ${beds.length} test bed${beds.length === 1 ? '' : 's'} matching <strong>${escHtml(tbFilter.label)}</strong></span>
      <button class="btn-text" onclick="clearTbFilter()">Clear filter</button>
    `
    filterBar.classList.remove('hidden')
  } else {
    filterBar.innerHTML = ''
    filterBar.classList.add('hidden')
  }

  const beds = applyTbFilter(unfilteredBeds)
  const tbody = document.getElementById('testbeds-tbody')
  if (!beds.length) {
    const message = tbFilter
      ? 'No test beds match this filter.'
      : (testBedsMineOnly ? 'No test beds owned by you.' : 'No test beds yet.')
    tbody.innerHTML = `<tr><td colspan="10" class="empty-state">${message}</td></tr>`
    return
  }

  const sorted = [...beds].sort((a, b) => {
    const av = tbSortValue(a, tbSortKey)
    const bv = tbSortValue(b, tbSortKey)
    const cmp = av < bv ? -1 : av > bv ? 1 : 0
    return tbSortDir === 'asc' ? cmp : -cmp
  })

  // Field set is Phase 6's (2026-08-16): Reference, Test Bed Name,
  // Company, City, Region, Stage, Terminus Lead, Client Lead, Estimated
  // Cost, Created. Company is the linked Account's name (b.account_name,
  // same source the old "Account" column used, just relabeled). Client
  // Lead is Test Bed's own initialLead field (the origin-contact field
  // carried from Phase 1) - the brief's list-column name for it, same
  // field the detail page still calls "Initial Lead". Estimated Cost is
  // indicativeCost, same source and format the old "Indicative Cost"
  // column used. City is a real writable Site Details field (2026-08-16
  // correction - a derive-from-Site-Address heuristic was tried first and
  // found unreliable for non-UK address formats, removed entirely rather
  // than kept as a fallback) - existing Test Beds show an honest blank
  // until someone fills it in, never guessed.
  tbody.innerHTML = sorted.map(b => {
    const p = b.payload ?? {}
    return `
    <tr onclick="navigate('test-bed-detail', '${b.id}')">
      <td class="col-mono">${escHtml(b.reference_code ?? '--')}</td>
      <td class="col-name">${escHtml(p.name ?? '--')}</td>
      <td>${escHtml(b.account_name ?? '--')}</td>
      <td>${escHtml(p.city ?? '--')}</td>
      <td>${escHtml(p.region ?? '--')}</td>
      <td class="col-stage">${escHtml(b.status)}</td>
      <td>${escHtml(p.terminusLead ?? '--')}</td>
      <td>${escHtml(p.initialLead ?? '--')}</td>
      <td class="col-mono">${formatCost(p.indicativeCost)}</td>
      <td class="col-mono">${formatDate(b.created_at)}</td>
    </tr>`
  }).join('')
}

// ── Test Bed detail ───────────────────────────────────────────────────────────
let testBedConvertWired = false
let oppsCache = []
let oppsMineOnly = false

async function loadOpportunities() {
  const result = await api('GET', '/api/opportunities')
  if (!result.ok) {
    document.getElementById('opps-rows').innerHTML =
      '<tr><td colspan="9"><p class="empty-state">Failed to load opportunities.</p></td></tr>'
    return
  }
  oppsCache = result.data
  renderOpps()
}

function renderOpps() {
  const opps = filterMine(oppsCache, oppsMineOnly)
  renderOppList(opps)
  renderOppCards(opps)
}

document.getElementById('opps-mine-toggle').addEventListener('click', () => {
  oppsMineOnly = !oppsMineOnly
  document.getElementById('opps-mine-toggle').textContent = `Mine: ${oppsMineOnly ? 'On' : 'Off'}`
  renderOpps()
})

// ── THE OPPORTUNITY TABLE. Internal review item 3 ─────────────────────────
//
// EIGHT COLUMNS, EACH SORTABLE, defined once. The accessor and the cell come
// from the same entry, so a column cannot sort on one value and display
// another - which is the failure a parallel "sort keys" list invites, and is
// Verification 20 in miniature.
//
// The two derived figures arrive computed from the server, the same ones the
// record banner shows. The browser formats and sorts; it does not calculate.
//
// "OPPORTUNITY OWNER" is the ruled label for what the payload still calls
// `lead`. Architecture 6: a display rename stays a display rename, so the key,
// the column and every write path are untouched.
const OPP_COLUMNS = [
  // ── R2c: THE REFERENCE CODE, FIRST COLUMN ────────────────────────────────
  //
  // Matching the Test Bed list's treatment: `col-mono` and `--` when absent.
  // Measured before building: all 36 opportunities in the list response carry
  // `reference_code`, so no route change is needed and the `--` branch is for
  // a record whose code has not been generated rather than for the common case.
  //
  // `cls` is new on a column definition and is why this is a data change rather
  // than markup surgery: the Test Bed table puts col-mono on the CELL, and the
  // two lists should not differ in treatment because they differ in renderer.
  { key: 'reference', label: 'Reference', align: 'left', cls: 'col-mono',
    value: (o) => o.reference_code ?? null,
    cell: (o) => o.reference_code
      ? escHtml(o.reference_code) : '<span class="ot-absent">--</span>' },
  // T1: the Account is its own column, not a sub-line under the name. It is a
  // thing you sort and scan by, which a caption under another column is not.
  //
  // `account_name` comes from the ACCOUNT, resolved server-side, never from
  // `payload.company_name` - that is the Opportunity's own copy and can differ
  // from the account it is linked to. A list column disagreeing with the record
  // it opens is Verification 20 on screen.
  { key: 'name', label: 'Opportunity name', align: 'left',
    value: (o) => o.payload?.name ?? null,
    cell: (o) => `<div class="ot-title">${escHtml(o.payload?.name ?? '--')}</div>` },
  { key: 'account', label: 'Account', align: 'left',
    value: (o) => o.account_name ?? null,
    cell: (o) => o.account_name
      ? escHtml(o.account_name) : '<span class="ot-absent">--</span>' },
  { key: 'owner', label: 'Opportunity owner', align: 'left',
    value: (o) => o.payload?.lead ?? null,
    cell: (o) => escHtml(o.payload?.lead ?? '--') },
  { key: 'tcv', label: 'TCV', align: 'right', numeric: true,
    value: (o) => o.total_contract_value ?? null,
    cell: (o) => oppMoney(o.total_contract_value) ?? '<span class="ot-absent">--</span>' },
  { key: 'probability', label: 'Probability', align: 'right', numeric: true,
    value: (o) => oppProbability(o),
    cell: (o) => { const v = oppProbability(o)
      return Number.isFinite(v) ? `${v}%` : '<span class="ot-absent">--</span>' } },
  { key: 'weighted', label: 'Weighted value', align: 'right', numeric: true,
    value: (o) => o.weighted_value ?? null,
    cell: (o) => oppMoney(o.weighted_value) ?? '<span class="ot-absent">--</span>' },
  { key: 'stage', label: 'Stage', align: 'left',
    value: (o) => o.status ?? null,
    cell: (o) => `<span class="tag">${escHtml(o.status ?? '--')}</span>` },
  // The two date labels are the ones opportunity-dates.js already publishes, so
  // the table and the record cannot call the same field different things.
  { key: 'estClose', label: 'Est. close date', align: 'left',
    value: (o) => o.opportunity_details?.forecast_close_date ?? null,
    cell: (o) => o.opportunity_details?.forecast_close_date
      ? formatDate(o.opportunity_details.forecast_close_date) : '<span class="ot-absent">--</span>' },
  { key: 'actualClose', label: 'Actual close date', align: 'left',
    value: (o) => o.payload?.actualClose ?? null,
    cell: (o) => o.payload?.actualClose
      ? formatDate(o.payload.actualClose) : '<span class="ot-absent">--</span>' },
]

// One precedence for probability, matching the server's when it computes the
// weighted value. Two precedences would put a percentage beside a weighted
// figure that disagrees with it.
function oppProbability(o) {
  const det = o.opportunity_details ?? {}
  const v = det.probability_override_pct ?? det.probability_pct
  return Number.isFinite(v) ? v : null
}

let oppSort = { key: 'name', dir: 'asc' }

function sortOpps(opps) {
  const col = OPP_COLUMNS.find((c) => c.key === oppSort.key) ?? OPP_COLUMNS[0]
  const dir = oppSort.dir === 'desc' ? -1 : 1
  return [...opps].sort((a, b) => {
    const x = col.value(a), y = col.value(b)
    // ABSENT SORTS LAST IN BOTH DIRECTIONS. Reversing the order must not
    // promote a column of blanks to the top, which is what a plain comparison
    // does to nulls and is read as "these are the biggest".
    const xn = x === null || x === undefined || x === ''
    const yn = y === null || y === undefined || y === ''
    if (xn && yn) return 0
    if (xn) return 1
    if (yn) return -1
    if (col.numeric) return (Number(x) - Number(y)) * dir
    return String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' }) * dir
  })
}

window.sortOppsBy = function (key) {
  // A second click on the same column reverses it; a first click on a new one
  // starts ascending, which is what every table people have used does.
  oppSort = oppSort.key === key
    ? { key, dir: oppSort.dir === 'asc' ? 'desc' : 'asc' }
    : { key, dir: 'asc' }
  renderOpps()
}

function renderOppTableHead() {
  const head = document.getElementById('opp-table-head')
  if (!head) return
  head.innerHTML = OPP_COLUMNS.map((c) => {
    const active = oppSort.key === c.key
    // The arrow is on the sorted column only. An arrow on every header says
    // nothing about which one is in force.
    const arrow = active ? (oppSort.dir === 'asc' ? '&#9650;' : '&#9660;') : ''
    return `<th class="ot-th ot-${c.align}${active ? ' is-sorted' : ''}"
      aria-sort="${active ? (oppSort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}">
      <button type="button" class="ot-sort" onclick="sortOppsBy('${c.key}')">
        <span>${escHtml(c.label)}</span><span class="ot-arrow">${arrow}</span>
      </button></th>`
  }).join('')
}

function renderOppList(opps) {
  renderOppTableHead()
  const container = document.getElementById('opps-rows')
  if (!container) return
  if (!opps.length) {
    container.innerHTML = `<tr><td colspan="${OPP_COLUMNS.length}"><p class="empty-state">${
      oppsMineOnly ? 'No opportunities owned by you.' : 'No opportunities yet.'}</p></td></tr>`
    return
  }

  container.innerHTML = sortOpps(opps).map((o) => `
    <tr class="ot-row" onclick="navigate('opportunity-detail', '${o.id}')">
      ${OPP_COLUMNS.map((c) => `<td class="ot-${c.align}${c.cls ? ' ' + c.cls : ''}">${c.cell(o)}</td>`).join('')}
    </tr>`).join('')
}

// ── THE HEADLINE STRIP. Internal review item 1 ────────────────────────────
//
// Every figure arrives computed from the server, including the two derived
// ones, because the LIST shows the same numbers and Verification 20 is explicit
// that a second reader drifts. The browser formats; it does not calculate.
//
// A MISSING FIGURE SAYS SO. Architecture 11's shape: a blank reads as "not
// loaded" and a zero reads as a value somebody entered, and neither is true of
// a deal nobody has priced. Proposal Version is the ruled instance - "none"
// rather than blank when nothing has been issued.
function oppHeadlineFigure(label, value, opts = {}) {
  const missing = value === null || value === undefined || value === ''
  return `<div class="ohl-figure${opts.wide ? ' ohl-wide' : ''}"${opts.key ? ` data-ohl="${escHtml(opts.key)}"` : ''}>
    <span class="ohl-label">${escHtml(label)}</span>
    <span class="ohl-value${missing ? ' ohl-missing' : ''}">${escHtml(missing ? (opts.absent ?? 'not recorded') : String(value))}</span>
  </div>`
}

function oppMoney(n) {
  if (!Number.isFinite(n)) return null
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
}

function renderOppHeadline(opp) {
  const el = document.getElementById('opp-headline')
  if (!el) return
  const det = opp.opportunity_details ?? {}
  const p = opp.payload ?? {}
  // The override wins where one is set, which is the same precedence the server
  // uses to compute the weighted value. Two precedences would be two answers.
  const prob = det.probability_override_pct ?? det.probability_pct ?? null
  el.innerHTML = [
    oppHeadlineFigure('Total contract value', oppMoney(opp.total_contract_value)),
    oppHeadlineFigure('Probability', Number.isFinite(prob) ? `${prob}%` : null),
    oppHeadlineFigure('Weighted amount', oppMoney(opp.weighted_value)),
    oppHeadlineFigure('Est. close date',
      det.forecast_close_date ? formatDate(det.forecast_close_date) : null),
    oppHeadlineFigure('Age', opp.created_at ? daysAgo(opp.created_at) : null),
    // RULED: "none", not blank, when nothing has been issued. A blank here
    // would read as a figure that failed to load rather than as a deal with no
    // issued proposal.
    /* ── R-L4a: THE FIELD NOW NAMES AN APPROVED VERSION ────────────────────
       John's ruling 2026-09-29, and it CLOSES a tension this site had been
       carrying on the record since 2026-09-27.

       P5 renamed "Proposal version" to "Approved version" and deliberately kept
       the figure - `issued_major`, the highest major whose status is `issued`.
       The note left here said, in terms, that the field counted versions that
       were ISSUED while its new name said APPROVED, that those are different
       events, and that the difference was being recorded rather than resolved.

       MEASURED AT THIS ROUND'S PHASE 0, and the tension was real: `issued_major`
       is written by PROMOTION and no approval track enters it. So the field
       could say "Approved version V2.0" of a version waiting on all three
       tracks, or refused on one. A green display is a positive claim, and that
       one was false.

       It now reads `approved_version`, computed server-side by
       `approvedVersionOf` from the evaluator the GATE itself calls, so the
       headline and the gate cannot disagree about what approved means. A
       promoted-but-unsigned version is not named here at all; the Approvals
       panel is where that state belongs.

       R-AV: the SERVER sends the composed label, carrying the version's stored
       minor. This site used to build `V${major}`, which had no minor to print
       and would have had to derive ".0" - a second reader of the numbering
       rule, right today and silently wrong the day that rule moved. */
    oppHeadlineFigure('Approved version', opp.approved_version ?? null, { absent: 'None' }),
    /* ── P6: THE RECORD'S OWN PRICING STATE, BESIDE THE APPROVED ONE ───────
       Computed by `workingVersionOf` on the server, from the same
       `pricingChanged` the approval gate reads, so the banner cannot disagree
       with the gate about whether this record has moved. The browser formats
       and decides nothing, which is this strip's own rule.

       "none" for the same reason its neighbour says it: a record with no
       version at all is a fact, and a blank would read as a failure to load. */
    // W-LC1, John's walk 2026-09-30: "None", matching the Approved Version
    // field beside it. The two read the same kind of absence and were saying it
    // two ways, which reads as two different states rather than one.
    oppHeadlineFigure('Working version', opp.working_version ?? null, { absent: 'None' }),
    // TIDY_1 HD (John 2026-11-26): the eighth figure, "Term pricing" or
    // "Custom", composed by the server through pricingLabelOf. The grid is
    // four by two by default and one row only where its container query says
    // all eight fit (style.css), so this cell never sits alone on a row.
    oppHeadlineFigure('Pricing', opp.pricing_label ?? null, { key: 'pricing' }),
  ].join('')
  // THE PRICING CELL SHOWS AN ACCEPTED METHOD WRITE OVER THE LOAD (John's
  // ruling on the switch finding, 2026-11-27): the bundle holds the value the
  // record's own write returned, and paints it here so a reload landing after
  // the write cannot flip the cell back. One source, the bundle's.
  window.paintHeldPricingMethod?.(opp.id)
  // FROZEN_FIGURES R-FF4: on a Closed Won record the contract value is the
  // WON version's, and this says whose figures they are (or, with no won
  // version, the ruled sentence that they are today's). The server writes it
  // (wonHeadline); this only prints it, BELOW the grid rather than in it, and
  // clears it on every other stage so one record's note cannot outlive it.
  const note = document.getElementById('opp-headline-note')
  if (note) {
    note.textContent = opp.headline_note ?? ''
    note.hidden = !opp.headline_note
  }
}

function renderOppCards(opps) {
  const grid = document.getElementById('opp-grid')
  if (!opps.length) {
    grid.innerHTML = `<p class="empty-state">${oppsMineOnly ? 'No opportunities owned by you.' : 'No opportunities yet.'}</p>`
    return
  }

  grid.innerHTML = opps.map(o => {
    const p = o.payload ?? {}
    const det = o.opportunity_details ?? {}
    const prob = det.probability_pct != null ? `${det.probability_pct}%` : '--'
    return `
    <div class="card" onclick="navigate('opportunity-detail', '${o.id}')">
      <span class="card-name">${escHtml(p.name ?? '--')}</span>
      <div class="card-row">
        <span class="tag">${escHtml(o.status)}</span>
        <span class="card-meta">${prob}</span>
      </div>
      <div class="card-row">
        <span class="card-meta">${escHtml(p.company_name ?? '--')}</span>
        <span class="card-meta">${daysAgo(o.created_at)}</span>
      </div>
    </div>`
  }).join('')
}

document.getElementById('opp-btn-list').addEventListener('click', () => {
  document.getElementById('opp-list').classList.remove('hidden')
  document.getElementById('opp-grid').classList.add('hidden')
  document.getElementById('opp-btn-list').classList.add('active')
  document.getElementById('opp-btn-grid').classList.remove('active')
})
document.getElementById('opp-btn-grid').addEventListener('click', () => {
  document.getElementById('opp-list').classList.add('hidden')
  document.getElementById('opp-grid').classList.remove('hidden')
  document.getElementById('opp-btn-grid').classList.add('active')
  document.getElementById('opp-btn-list').classList.remove('active')
})

// ── Opportunity detail ────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────
// The Opportunity's revision, held ONCE for the whole detail page
// ─────────────────────────────────────────────────────────────
//
// Round 38. Three modules write to one Opportunity record: this file (exit
// criterion ticks), opportunity-reference.js (the Reference tab's fields) and
// opportunity-deal.js (Commercials). Each held its own copy of the revision it
// had loaded, and two of them refreshed that copy only after their OWN save. A
// tick from this file therefore left the Commercials tab holding a number the
// record had already left, and the next save from Commercials would have been
// refused as stale when nothing was wrong.
//
// One holder rather than three, and it is not a weakening: loadOpportunityDetail
// performs ONE GET and renderOppDetail hands the same `opp` object to all three,
// so the three copies were always the same number written down three times.
// Measured before relying on it, not assumed.
let oppLoadedRevision = null

// ─────────────────────────────────────────────────────────────
// F4: THE SCREEN STAYS CURRENT IN A TWO-SESSION WORKFLOW
// ─────────────────────────────────────────────────────────────
//
// W-B ruled a Refresh control rather than a poll, and that ruling is superseded
// rather than reversed on taste. Its reasoning is left visible in
// DESIGN_PRINCIPLES.md: it was answering "how does somebody catch up", and a
// control that says what it does beats a timer that hides staleness. The
// REQUIREMENT then changed. F4 measured what the old one cost: after the
// approver's transition executed, the requester sat on the pre-transition stage
// with no signal of any kind reaching their session, and clicking stage tabs
// could not discover it because tab activation re-reads nothing. The
// requirement is now "the screen stays current", and a poll answers that
// directly where a manual control cannot.
//
// WHAT MAKES IT CHEAP IS THE SHAPE, NOT THE INTERVAL. The tick asks
// /records/:id/pulse, which returns a revision number and a stage and nothing
// else. A full re-read and re-render happen ONLY when that revision differs
// from the one on screen, so an unchanged record costs one small request and
// repaints nothing.
// R4/R7: shortened from 7000. The tick is one small request against one record
// and only a CHANGED record costs a re-read, so the interval is what the
// two-session workflow feels rather than what it costs. Ruled 3000-4000.
const OPP_PULSE_INTERVAL_MS = 3500

let oppPulseTimer = null
let oppPulseRecordId = null
let oppPulseInFlight = false
// Counters, so the calibration can assert "issued no polls" and "did not
// repaint" rather than a person watching a network tab. A detector nobody can
// read is an assertion (Verification 9).
window.__oppPulseStats = { polls: 0, rereads: 0, skippedHidden: 0, failures: 0, skippedLoading: 0 }

// ── THE CLOCK, SECOND RESOLUTION ──────────────────────────────────────────
//
// Walk 2026-09-03, the business's instrument for P1. Every screenshot carries
// the time it was taken, so "the approver approved at T and this is T+30" is a
// measurement rather than a recollection.
//
// setInterval at 1000ms drifts and can skip a second under load; the displayed
// value is read from the clock on every tick rather than counted, so a skipped
// tick shows the right time late instead of the wrong time on time. What this
// instrument must never do is disagree with the wall clock it is standing in
// for.
function renderAppClock() {
  const el = document.getElementById('app-clock')
  if (!el) return
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  el.textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
renderAppClock()
setInterval(renderAppClock, 1000)
// Coming back to a backgrounded tab must not show the time it was hidden at:
// browsers throttle timers in background tabs, so the first thing a returning
// person sees would otherwise be a stale clock claiming to be current.
document.addEventListener('visibilitychange', () => { if (!document.hidden) renderAppClock() })
// READ-ONLY SEAMS FOR THE CALIBRATION, named as such. The probe asserts what a
// person experiences - the screen followed the record - and these let it read
// the two values that claim rests on without reaching into module scope or
// scraping the DOM for them. They expose nothing a signed-in user cannot
// already see on the page.
// The freshness the screen was rendered at, held once, beside the revision it
// is the companion of. Verification 20: one holder, not one per reader.
let oppFreshnessAt = null

window.OPP_PULSE_INTERVAL_MS = OPP_PULSE_INTERVAL_MS
window.__oppLoadedRevision = () => oppLoadedRevision
window.__oppCurrentStage = () => currentOppStage
window.__oppFreshnessAt = () => oppFreshnessAt
// A read-only seam for the adoption calibration: it feeds the hook a
// version-shaped response directly, which is the one case that cannot be
// produced through a route now that every route reports correctly.
window.__noteRevisionForTest = (path, data) => noteRevisionFromResponse(path, data)

// ── R1: A MONTH IS A WHOLE NUMBER OF MONTHS ───────────────────────────────
//
// `type="text" inputmode="numeric"` puts a numeric keypad on a phone and
// accepts anything at all on a keyboard: the walk typed characters into the
// milestone Month field and the field took them.
//
// The SERVER already refused them - `isValidNonNegativeInteger` on both
// `milestones` and `contractorMilestones` - so nothing bad was ever stored.
// What was missing is the client saying so at the moment of typing rather than
// at the moment of saving, which is the difference between a constraint and a
// rejection.
//
// DELEGATED, not bound per input. The milestone rows are rebuilt whenever the
// table re-renders, so a listener attached to each input at render time is a
// listener that has to be re-attached correctly every time. One listener on the
// document covers every `.int-only` that exists now or later.
//
// It strips rather than blocks, so a paste of "12 months" becomes 12 instead of
// being silently refused with no explanation.
// ── KEYED ON THE CONTROL TYPE, NOT ON AN OPT-IN CLASS. U1, 2026-09-04 ────
//
// WHY THIS KEPT COMING BACK, measured rather than guessed: index.html carries
// THIRTY-ONE inputs declared `inputmode="numeric"` or `"decimal"`, and NOT ONE
// of them carried `.int-only`. The guard was real, correct and delegated - and
// opt-in, so it covered exactly the two milestone-month fields whose author
// remembered the class. Every other numeric field on the screen accepted "srg".
//
// A per-field constraint is a to-do list that has to be completed again on
// every new field, and it has been reported at least three times because each
// report fixed the fields it named. Keying on inputmode makes the behaviour
// follow the DECLARATION: a field that says it takes numbers gets the guard
// without anybody remembering, including fields that do not exist yet.
//
// `.int-only` is kept as an explicit opt-in for controls that are numeric
// without saying so in markup, and because the milestone rows already use it.
const NUMERIC_INPUT_SELECTOR = 'input[inputmode="numeric"], input[inputmode="decimal"], input.int-only'

document.addEventListener('input', (e) => {
  const el = e.target
  // `matches(...)` rather than `classList.contains('int-only')`: both are real
  // queries, and the hook-liveness test looks for a SELECTOR, which is the form
  // the rest of this file uses anyway.
  if (!(el instanceof HTMLInputElement) || !el.matches(NUMERIC_INPUT_SELECTOR)) return
  // A DECIMAL FIELD KEEPS ITS POINT, and only the first one: a rate is 1.5 and
  // a percentage is 12.5, so stripping to digits would silently turn 1.5 into
  // 15 - a correction far worse than the text it was written to remove.
  const decimal = el.matches('input[inputmode="decimal"]') && !el.matches('.int-only')
  const cleaned = decimal
    ? (() => {
      const digitsAndDots = el.value.replace(/[^0-9.]/g, '')
      const first = digitsAndDots.indexOf('.')
      return first === -1
        ? digitsAndDots
        : digitsAndDots.slice(0, first + 1) + digitsAndDots.slice(first + 1).replace(/\./g, '')
    })()
    : el.value.replace(/[^0-9]/g, '')
  if (cleaned === el.value) return
  // The caret would otherwise jump to the end on every correction.
  const at = el.selectionStart ?? cleaned.length
  const keep = decimal ? /[^0-9.]/g : /[^0-9]/g
  const removedBefore = el.value.slice(0, at).length - el.value.slice(0, at).replace(keep, '').length
  el.value = cleaned
  const to = Math.max(0, at - removedBefore)
  try { el.setSelectionRange(to, to) } catch { /* a detached input has no range */ }
})

// ── WHAT A STALE WRITE SAYS TO A PERSON. T4, 2026-09-02 ───────────────────
//
// The server's own text carries the two revision numbers and stays exactly as
// it is: it is the precise record, and it is what a log or an API consumer
// needs. This is the sentence a PERSON reads, and after the class fix it is
// only ever true of a genuine second editor.
//
// IT USED TO BE SAID FOR THE USER'S OWN EDIT. Issuing a version advanced the
// record and left this screen's held revision behind, so the next save was
// refused with "this record changed since the screen loaded" four seconds after
// the person had changed it themselves. That is fixed at the adoption hook, not
// worded around: the message is now reserved for the case it describes.
//
// AND IT DOES NOT SAY "reload and try again". Reload is what the person must
// do, but "try again" is advice for a transient failure and this is not one -
// their typed work is still on screen and a reload discards it. The sentence
// says what happened, what to do, and that their own entry has to be re-made.
// U9: it no longer demands a manual reload. oppPatch re-reads and retries once,
// so by the time anybody sees this sentence the retry has ALSO been refused -
// which is a real conflict rather than a stale holder. It says what happened and
// that the screen is catching up, because the poll is doing exactly that.
// ── W5's SECOND HALF: THE HONEST VOICE. Ruled by John 2026-09-18 ──────────
//
// The old sentence read "This record was just changed in another session",
// which NAMES A SECOND EDITOR the server never established. What a 409
// establishes is that the screen's revision is behind the record's, and until
// W5's write queue landed the commonest cause was the person's OWN previous
// write - so the message was telling somebody working alone that somebody else
// had been here.
//
// The system knows the screen is behind. It does not know who moved the record,
// and it no longer says.
// ONE STRING LITERAL, not a concatenation: the suite asserts this sentence
// against the SOURCE, and a sentence split across a `+` is not in the source as
// a sentence. The guard would have gone quiet on a wording change rather than
// failing on it.
const STALE_WRITE_MESSAGE = 'This record moved on while you were working. The screen is catching up - your entry is still here; try again in a moment.'

// ── 3.5: THE CONTROL RELOADS THE SURFACE THAT RENDERED IT ────────────────
//
// It called `loadOpportunityDetail` unconditionally, on all three surfaces.
// On a Test Bed that is `GET /api/opportunities/<test bed id>`, which cannot
// succeed, so the one control the message offered worked on one surface of the
// three. Verification 41's shape: a shared renderer with a control wired to
// the surface it was written for.
//
// The KIND comes from the caller, because the surface that rendered the message
// is the thing that knows what it is. An unknown or absent kind keeps the old
// behaviour, so the Opportunity's own callers are unchanged by construction.
const STALE_RELOADERS = {
  opportunity: (id) => loadOpportunityDetail(id),
  test_bed: (id) => navigate('test-bed-detail', id),
  contact: (id) => navigate('contact-detail', id),
}

window.reloadAfterStaleWrite = async function (recordId, kind) {
  const btn = document.querySelector('.stale-reload')
  if (btn) { btn.textContent = 'Reloading...'; btn.disabled = true }
  await (STALE_RELOADERS[kind] ?? STALE_RELOADERS.opportunity)(recordId)
}

// One renderer, so the surfaces that can hit a stale write cannot word it
// differently or offer the control on only one of them.
window.staleWriteHtml = function (recordId, kind) {
  return `${escHtml(STALE_WRITE_MESSAGE)} `
    + `<button class="btn-sm stale-reload" type="button" `
    + `onclick="reloadAfterStaleWrite('${recordId}', '${escHtml(kind ?? 'opportunity')}')">`
    + `Reload this record</button>`
}

function stopOppPulse() {
  if (oppPulseTimer) clearInterval(oppPulseTimer)
  oppPulseTimer = null
  oppPulseRecordId = null
}

function oppPulseShouldRun() {
  // A record is open, it is the one this poll was started for, and its view is
  // actually on screen. Checked every tick rather than only at navigation,
  // because there are several ways to leave a record and a poll that outlives
  // one of them polls a record nobody is looking at.
  if (!oppPulseRecordId || currentOppDetailId !== oppPulseRecordId) return false
  return !document.getElementById('view-opportunity-detail')?.classList.contains('hidden')
}

// ── THE POLL SAYS WHEN IT HAS STOPPED WORKING ────────────────────────────
//
// Walk 2026-09-04, ruled. A failed poll used to `return` and that was the whole
// of it: not counted, not logged, not shown. A screen that has stopped
// following the record looked exactly like a record nobody had touched, which
// is why four investigations into P1 found no mechanism - whatever stops the
// poll, the symptom is silence.
//
// TWO, NOT ONE. A single failure is a blip and surfacing it would train people
// to ignore the message, which is the same fault the queue's dead controls had.
// Two consecutive means the screen is genuinely not following any more.
//
// AND IT DOES NOT AUTO-RETRY OR SUPPRESS. The point is to make silence
// impossible, not to paper over it: the next tick tries again on its own, and
// the person is told meanwhile so they can use the Refresh that already exists.
let oppPulseFailures = 0
let oppPulseFirstFailureAt = null

function renderPulseStall(recordId) {
  const el = document.getElementById('opp-pulse-stall')
  if (!el) return
  if (oppPulseFailures < 2) { el.classList.add('hidden'); el.innerHTML = ''; return }
  // THE TIME IS THE POINT, and it is the same instrument as the clock: "not
  // updating since 14:32:07" is a measurement a screenshot carries, where "not
  // updating" is a feeling.
  el.classList.remove('hidden')
  el.innerHTML = `<div class="pulse-stall">`
    + `<span class="pulse-stall-title">This screen has stopped following the record.</span> `
    + `Not updating since ${escHtml(oppPulseFirstFailureAt ?? 'unknown')}`
    + ` (${oppPulseFailures} checks failed). Anything below may be out of date.`
    + ` <button class="btn-sm" type="button" onclick="reloadAfterStaleWrite('${recordId}')">Refresh now</button>`
    + `</div>`
}

function notePulseFailure(recordId) {
  oppPulseFailures += 1
  if (oppPulseFailures === 1) {
    const d = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    oppPulseFirstFailureAt = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }
  window.__oppPulseStats.failures = oppPulseFailures
  renderPulseStall(recordId)
}

function notePulseSuccess(recordId) {
  if (oppPulseFailures === 0) return
  oppPulseFailures = 0
  oppPulseFirstFailureAt = null
  window.__oppPulseStats.failures = 0
  renderPulseStall(recordId)
}
window.__oppPulseFailures = () => oppPulseFailures

async function oppPulseTick() {
  // THE TIMER IS CLEARED WHEN HIDDEN, and this guard is the second line for the
  // race where the tab is hidden between the timer firing and the fetch.
  if (document.hidden) { window.__oppPulseStats.skippedHidden++; return }
  if (!oppPulseShouldRun()) { stopOppPulse(); return }
  if (oppPulseInFlight) return
  // A: never against a render that has not finished.
  if (oppLoadsInFlight > 0) { window.__oppPulseStats.skippedLoading++; return }
  oppPulseInFlight = true
  try {
    const id = oppPulseRecordId
    // CAPTURED BEFORE THE ROUND TRIP. Belt to the exclusion's braces: whatever
    // any other reader does to the held revision while this request is in
    // flight, the comparison is against what the SCREEN was showing when the
    // poll asked. Same shape as X1's capture-before-rebuild, and it is here for
    // the same reason - the first version of this compared against a value that
    // had already been updated underneath it.
    // ── ONE FACT NOW, AND IT IS THE RECORD'S FRESHNESS ───────────────────
    //
    // This compared the revision and the stage, and that PAIR was a claim about
    // which events matter. It was wrong three times in one feature: a
    // transition writes no revision; the pulse's own response was adopted as
    // one; and an approval, a raise and a withdrawal touch neither.
    //
    // `freshness_at` is maintained by a database trigger on the record and on
    // every satellite table, so it answers "did anything about this record
    // change" without anybody enumerating event types. The stage is still read,
    // for WHICH stage to land on, which is a different question.
    const heldWhenAsked = oppFreshnessAt
    const stageWhenAsked = currentOppStage
    window.__oppPulseStats.polls++
    // A THROW IS A FAILURE TOO. api() converts a network drop into {ok:false},
    // but a bug in this function would throw past the counter and read as
    // silence again, which is the fault being fixed. The catch is below.
    const r = await api('GET', `/api/records/${id}/pulse`)
    // A failed poll no longer says nothing. It still does not paint an error
    // over the work in progress on the FIRST failure - the next tick tries
    // again - but two consecutive say so, because a screen that has stopped
    // following the record must not look like a record nobody has touched.
    if (!r.ok) { notePulseFailure(id); return }
    notePulseSuccess(id)
    // Still the same record after the round trip.
    if (currentOppDetailId !== id) return
    // A: a load that began, or finished, while this request was in flight has
    // already read the record, so this answer is about a screen that is gone.
    if (oppLoadsInFlight > 0 || oppFreshnessAt !== heldWhenAsked) return
    const seen = r.data?.freshness_at
    const stage = r.data?.status
    // A null freshness is NO ANSWER, not "unchanged". Every record was
    // backfilled a row, so a null means the read found nothing, and re-reading
    // on it would repaint on every tick while claiming to be change-driven.
    const freshnessMoved = !!seen && !!heldWhenAsked && seen !== heldWhenAsked
    // The stage is kept in the comparison as a belt to the trigger's braces:
    // it costs nothing, it is already in the response, and it is the one change
    // a person notices instantly if the poll ever misses it.
    const stageMoved = !!stage && stage !== stageWhenAsked
    if (!freshnessMoved && !stageMoved) return

    // ── A CHANGE. Round-trip once, and follow the record ──────────────────
    //
    // The stage is set BEFORE the reload, because loadOpportunityDetail reads
    // oppLandOnTabAfterLoad and that intent OUTRANKS the X1 selection restore.
    // X1 is right for an ordinary re-render and wrong for one that crossed a
    // stage change, and this is the distinction it had no way to make.
    //
    // Any change of stage lands, not only a forward one: a record that moved
    // BACK has still moved, and leaving somebody on a stage the record has left
    // is the defect either way.
    window.__oppPulseStats.rereads++
    await oppRereadFollowingStage(id, r.data?.status)
  } catch (err) {
    // Counted, not swallowed. Without this a throw inside the tick is the exact
    // silence this whole surface exists to remove.
    notePulseFailure(oppPulseRecordId)
  } finally {
    oppPulseInFlight = false
  }
}

function startOppPulse(recordId) {
  stopOppPulse()
  oppPulseRecordId = recordId
  // A stall belongs to the record it was measured on. Carrying it to the next
  // one would put a false claim on a screen that is following perfectly.
  oppPulseFailures = 0
  oppPulseFirstFailureAt = null
  window.__oppPulseStats.failures = 0
  renderPulseStall(recordId)
  if (document.hidden) return
  oppPulseTimer = setInterval(oppPulseTick, OPP_PULSE_INTERVAL_MS)
}

// PAUSE AND RESUME. The pause is free because the resume ticks IMMEDIATELY:
// coming back to the tab is the moment somebody most needs the screen to be
// true, and waiting a whole interval for it would be the staleness this
// removes, arriving at the worst point.
function oppPulseResume() {
  if (!oppPulseShouldRun() || document.hidden) return
  if (!oppPulseTimer) oppPulseTimer = setInterval(oppPulseTick, OPP_PULSE_INTERVAL_MS)
  oppPulseTick()
}
function oppPulsePause() {
  if (oppPulseTimer) clearInterval(oppPulseTimer)
  oppPulseTimer = null
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) oppPulsePause(); else oppPulseResume()
})
window.addEventListener('focus', oppPulseResume)
window.addEventListener('blur', oppPulsePause)

// ── ADOPT AND WARN, NEVER SILENT-ADOPT. Round 41, X3, ruled ──────────────
//
// A read that finds the record has MOVED updates the holder, so the next write
// is not refused against a number 18 revisions old. But adopting silently is
// the worse half: the inputs on screen are still the ones loaded at the old
// revision, and a version taken then would record a revision the screen was
// never showing.
//
// So the holder moves AND the screen says so. Same shape as the approval page's
// "the record has since moved, reload before deciding", and the same reasoning:
// a number with no claim about currency is one somebody assumes is current.
//
// FORWARD ONLY. A lower number is a response that raced a newer one, not the
// record going backwards, and adopting it would re-introduce the staleness this
// exists to remove.
window.setOppLoadedRevision = function (n, { source = 'load' } = {}) {
  const next = Number.isInteger(n) ? n : null
  const moved = source === 'read' && Number.isInteger(oppLoadedRevision)
    && Number.isInteger(next) && next > oppLoadedRevision
  if (source === 'read' && Number.isInteger(oppLoadedRevision) && Number.isInteger(next) && next < oppLoadedRevision) {
    return
  }
  oppLoadedRevision = next
  if (moved) renderOppMovedNotice(next)
}

// The notice, and it is deliberately NOT a modal. Nothing is blocked: the
// person may still read the record, and the only act it affects is taking a
// version, which the server refuses on its own. This says why before they hit
// that refusal rather than after.
function renderOppMovedNotice(rev) {
  const el = document.getElementById('opp-moved-banner')
  if (!el) return
  el.innerHTML = `
    <div class="freeze-banner">
      <p class="label" style="margin-bottom:6px">This record has moved on</p>
      <p style="font-size:14px;margin:0">Somebody else has saved changes since this screen loaded.
      It is now at revision ${escHtml(String(rev))}. Reload before taking a version, or the version
      would record a price this screen is not showing.</p>
    </div>`
}

// Read by the version writer, which is not a PATCH and so cannot go through
// oppPatch, but must name the same revision every save on this page names.
window.getOppLoadedRevision = function () {
  return oppLoadedRevision
}

// Every PATCH of an Opportunity payload goes through here, for the same reason
// tbPatch exists on Test Bed: sending the revision and re-reading it from the
// response are two halves of one rule, and a call site doing only the first
// would refuse its own second save.
// ── U9: A SELF-HEALING REFUSAL RECOVERS ITSELF ───────────────────────────
//
// Ruled 2026-09-04. The revision holder is SOUND and a 409 here is a genuine
// second editor - measured with two tabs, and the un-tick path produces the
// identical refusal, which is U10's root as well.
//
// What was wrong is what happened next. The poll re-reads within a poll
// interval, so the condition clears on its own within seconds, and the message
// told the person to "reload before saving" - demanding a manual recovery for
// something already recovering. The walk's own note was "had to go back,
// restore, then come back - not sure why", which is what a dead end produces.
//
// SO IT RE-READS AND RETRIES ONCE, rather than waiting for the poll. The retry
// carries only the fields THIS patch names, so a concurrent change to a
// different field survives it - a PATCH merges. A concurrent change to the SAME
// field is overwritten, which is what a deliberate second act means and is the
// behaviour the person is asking for by clicking again.
//
// ONE retry, never a loop: two editors racing must not become two clients
// racing, and a second failure is a real conflict that deserves the sentence.
// ── EVERY REFUSED WRITE ON THIS SCREEN SAYS SO ───────────────────────────
//
// Fix 3, 2026-09-04. Recorded on the watch list at the previous walk's close as
// "the unrecoverable refusal has not been proven to surface a message", and it
// bit within a day: a reject on an already-decided request was correctly
// refused with 403, nothing appeared, and a correct refusal was read as
// corrupted state across three screens.
//
// A CLASS, not a handler. Each caller having its own feedback element is the
// opt-in pattern that left the criteria panel silent - the same shape as the
// numeric guard that covered two fields out of thirty-one. Every write on this
// screen goes through oppPatch, so this is the one place that covers them all,
// including callers that do not exist yet.
//
// It says the SERVER'S OWN SENTENCE. The route already words its refusals for a
// person, and paraphrasing here would be a second reader of the same event.
function showOppWriteRefusal(message) {
  const el = document.getElementById('opp-write-refused')
  if (!el) return
  if (!message) { el.classList.add('hidden'); el.innerHTML = ''; return }
  el.classList.remove('hidden')
  el.innerHTML = `<div class="write-refused">`
    + `<p class="label" style="margin-bottom:6px">That change was not saved</p>`
    + `<p style="font-size:14px;margin:0">${escHtml(message)}</p></div>`
}
window.showOppWriteRefusal = showOppWriteRefusal

window.oppPatch = async function (recordId, body) {
  const send = () => api('PATCH', `/api/opportunities/${recordId}`,
    { ...body, expected_revision: oppLoadedRevision })
  const adopt = (r) => {
    if (r.ok && Number.isInteger(r.data?.revision_number)) oppLoadedRevision = r.data.revision_number
  }
  let result = await send()
  adopt(result)
  if (result.ok) { showOppWriteRefusal(null); return result }
  if (result.status !== 409) {
    // Not a stale holder: a real refusal - permission, a closed request, a
    // validation the client did not catch. Nothing here can recover it, so the
    // person is told rather than left to infer it from a screen that did not
    // change.
    showOppWriteRefusal(result.data?.error ?? 'The change could not be saved.')
    return result
  }

  // Catch the holder up from the record itself, which is the same fact the poll
  // would have brought a few seconds later.
  const fresh = await api('GET', `/api/opportunities/${recordId}`)
  if (!fresh.ok || !Number.isInteger(fresh.data?.latest_revision_number)) return result
  oppLoadedRevision = fresh.data.latest_revision_number
  const retried = await send()
  adopt(retried)
  showOppWriteRefusal(retried.ok ? null
    : (retried.data?.error ?? 'The change could not be saved.'))
  // The retry's own answer is what the caller sees. If it succeeded the person
  // never learns there was a race, which is the point: nothing was lost and
  // nothing needs doing.
  return retried
}

// ── THE PULSE WAITS FOR ITS RECORD'S LOAD. AFTER-SAVE STATE A ─────────────
//
// Measured in 1 of 6 in-page reopens right after an outside change: TWO loads,
// the second from oppPulseTick 2.3s into the first. The pulse compares against
// oppFreshnessAt, which only the END of a render writes, so for the whole of a
// load it still holds the previous visit's value and an older change reads as
// news. The second load then nulled oppOpenRequest while the first was
// mounting: the brief window of live controls on a frozen record.
//
// A COUNT, NOT A FLAG, and released in `finally`, so a load that FAILS - a 500,
// a dropped connection, a throw while rendering - releases it as surely as one
// that finishes. A flag left set by a failed load would stop the pulse for
// good, which is the silence the pulse's own stall message exists to prevent.
let oppLoadsInFlight = 0
window.__oppLoadsInFlight = () => oppLoadsInFlight

async function loadOpportunityDetail(id) {
  oppLoadsInFlight++
  try {
    await loadOpportunityDetailNow(id)
  } finally {
    oppLoadsInFlight--
  }
}

async function loadOpportunityDetailNow(id) {
  // The decision floor is cleared on every load, so a refusal from one record
  // cannot follow the reader to the next. decideRequest writes its message
  // AFTER awaiting this, so the clear never eats the message it is about to
  // put there.
  const decisionFloor = document.getElementById('opp-decision-feedback')
  if (decisionFloor) decisionFloor.innerHTML = ''
  const result = await api('GET', `/api/opportunities/${id}`)
  if (!result.ok) {
    // ref-display-name (Round 3 Phase 3, 2026-08-17) - renamed from
    // detail-name when the header's Name became click-to-edit, now owned
    // by opportunity-reference.js's renderReferenceTab for the real render
    // path; this not-found path never reaches that, so it's set directly
    // here, same as before.
    window.detailLoaded('opportunity-detail')
    document.getElementById('ref-display-name').textContent = 'Not found'
    return
  }
  await renderOppDetail(result.data)
  window.detailLoaded('opportunity-detail')
}

async function renderOppDetail(opp) {
  const p = opp.payload ?? {}
  const det = opp.opportunity_details ?? {}
  // Decided once, before anything is rebuilt, and consumed: the first render
  // after a navigation is the arrival and every later one is a reload.
  const arrival = oppArrivalPending || opp.id !== oppRenderedRecordId
  oppArrivalPending = false
  oppRenderedRecordId = opp.id

  // Leaving the record drops the save message; a reload of it does not.
  if (arrival) oppAssessSaveReport = null

  // Set here, before any tab renders, so all three writers share one number.
  // source 'load': a full record render is the screen catching up, not the
  // record moving under it, so it must not raise the moved notice against
  // itself. The notice is cleared here for the same reason.
  window.setOppLoadedRevision(opp.latest_revision_number, { source: 'load' })
  const movedEl = document.getElementById('opp-moved-banner')
  if (movedEl) movedEl.innerHTML = ''
  // Loaded ONCE per record load, and read by every control whose enabled state
  // depends on it. A control that fetched its own copy would be the second
  // reader Verification 20 is about.
  //
  // DEAL RADAR: the stage-change instant is forgotten here, per load, so a
  // record that has just moved is never drawn against its previous move.
  oppStageChange = null
  await loadOppOpenRequest(opp.id)
  // THE FREEZE, ON THE WHOLE VIEW, FROM ONE VALUE. Not eleven controls each
  // testing for themselves: that is the second-reader shape, and a control that
  // forgot to ask would be an editable field on a frozen record.
  //
  // The banner is exempted in CSS rather than by markup, because the controls
  // that end the freeze live inside it.
  document.getElementById('view-opportunity-detail')?.classList.toggle('is-frozen', !!oppOpenRequest)
  renderOppFreezeBanner(opp.id)
  renderOppRejectedBanner()
  showOppWriteRefusal(null)

  // ── NOT YOURS, ON THE WHOLE VIEW, FROM ONE VALUE. Round 41 W1 ───────────
  //
  // Ownership is known HERE, at load, from the record the GET already returned.
  // It was known before this change too, and nothing on the screen used it: a
  // non-owner could select seven assessment scores and type seven reasons, and
  // find out per row, at Record, seven times, after the work.
  //
  // Deliberately the same mechanism as the freeze one line above rather than a
  // parallel one. One value, one class on the view, CSS does the rest. Eleven
  // controls each testing for themselves is the second-reader shape, and the
  // control that forgot to ask is the editable field on a record you do not own.
  //
  // NOT A SECURITY BOUNDARY, and the comment on filterMine says the same thing
  // about the Mine toggle. RLS is the boundary and it held: every one of those
  // seven refusals came from the database. This stops a person doing work the
  // database will refuse; it does not stop anybody who means to.
  //
  // `owner_id` is on the record. currentSession is the same object filterMine
  // reads for the Mine toggle, so there is one answer to "who am I" on this
  // client rather than two.
  // ── RECONCILED TO THE DOOR'S DERIVATION. Round 8 Phase 1 ──────────────
  //
  // This sweep used to derive `notMine` itself and the door read the class it
  // wrote. Now it REPORTS the owner and asks the same shared function the door
  // asks, so the sweep and the door cannot disagree - and the class it still
  // toggles is presentation only.
  window.setViewOwner('opportunity-detail', opp.owner_id ?? null)
  const notMine = !window.canEditFields()
  document.getElementById('view-opportunity-detail')?.classList.toggle('is-not-mine', notMine)
  renderOppReadOnlyBanner(notMine)
  renderOppPricingApprovalBanner(opp.id)

  // ── THE RECORD'S TITLE. R2, the Opportunity round, 2026-09-19 ───────────
  //
  // THE SUPERSEDED COMMENT IS KEPT BELOW BECAUSE IT IS THE WHOLE DIAGNOSIS.
  // It read:
  //
  //   ref-display-name is set below by opportunity-reference.js's
  //   renderReferenceTab - it's now the click-to-edit header field, owned
  //   there like every other field, not set redundantly here too.
  //
  // Every clause was true when written and the FILE IT NAMES NO LONGER
  // EXISTS. `frontend/opportunity-reference.js` was deleted when the Reference
  // tab moved to React, and the React replacement mounts into `#ref-root`,
  // INSIDE the tab. This heading sits in `.detail-head`, outside it, so
  // nothing has written it since.
  //
  // MEASURED on four of four records: empty heading, record named in the
  // database, and the only live writer left was the `'Not found'` error path
  // a few lines above. A comment deferring to a deleted file is the reason it
  // went unnoticed for a migration: it reads exactly like a correct division
  // of labour.
  //
  // Written HERE now, from the same payload the sub-line reads, because the
  // vanilla owns this region. The Reference tab still owns EDITING the name;
  // this is a display, and the two are one value read twice for two jobs.
  document.getElementById('ref-display-name').textContent = p.name ?? '--'
  document.getElementById('detail-company').textContent = p.company_name ?? ''
  // ── FOUR WRITES REMOVED WITH THEIR MARKUP, hygiene round 2026-09-21 ────
  //
  // `detail-probability`, `detail-close-date`, `detail-testbed-cost` and
  // `detail-age` lived inside the `#ref-vanilla` block, which rendered
  // NOTHING and has now been deleted. These four lines wrote figures nobody
  // could see, and once the markup went they threw on the first null and
  // left the whole view stuck at `is-loading`.
  //
  // THE LIVE READERS ARE IN `#opp-headline`, which is where these figures
  // actually appear: `oppHeadlineFigure('Probability', ...)` and
  // `('Age', ...)` a few hundred lines above. Two writers of one value, and
  // only one of them was ever on screen.
  //
  // Verification 43's clause, arriving from the other direction: when a
  // retirement removes markup, find what WROTE it.

  // Show origin tag if converted from a Test Bed
  const originTag = document.getElementById('detail-origin-tag')
  if (det.converted_from_test_bed_id) {
    originTag.innerHTML = `<span class="tag" style="cursor:pointer" onclick="navigate('test-bed-detail', '${det.converted_from_test_bed_id}')">From Test Bed</span>`
  } else {
    originTag.innerHTML = ''
  }

  const stages = await fetchStages('opportunity')
  renderChevronStrip('opp-chevron-strip', opp.status, stages)
  // Round 29 Phase 5. Wired on EVERY record load, before the wiring guard
  // inside, for the reason Round 18 Phase 1 recorded on Test Bed: the wrapper
  // is static markup, so its dataset.wired survives every navigation, and a
  // listener that closed over the record id would keep the FIRST record's id
  // for the whole page session. Opportunity's strip is static markup too, so
  // it has the identical exposure rather than a different lifecycle. The fix
  // is the same one, which is now the same code.
  wireChevronHover({ wrapId: 'opp-chevron-wrap', popupId: 'opp-chevron-popup', recordId: opp.id })

  await loadTerminusStaffIfNeeded()

  // opportunity-deal.js (ES module, loaded after this script) owns the
  // Commercials tab — deal-calculator.js live preview + save/submit.
  window.initOpportunityDealPanel?.(opp)

  // TERM_QUOTES V1, V2: the React Term quote tab, and the pricing method
  // selector at the head of the Commercials tab. Both are the bundle's.
  window.initOpportunityTermQuote?.(opp)
  window.initOpportunityPricingMethod?.(opp)

  // The React ReferenceHost owns the Reference tab: click-to-edit fields, the
  // key contacts, and now the record band it portals into `#opp-band-root`
  // above the tab row. The file this comment used to name,
  // `opportunity-reference.js`, was retired with the migration.
  window.initOpportunityReferencePanel?.(opp)

  // The stage tabs are generated per record, from that record's own stage
  // list, BEFORE the default-to-Reference below. Generating them after would
  // mean the strip briefly shows the previous record's stages.
  // Round 21 Phase 9: assigned HERE, not in renderTransitionSection.
  //
  // Phase 3 set these inside that function, which was correct while it ran on
  // every render. Phase 5 removed its last caller together with the Stage and
  // Approvals tab and did not move the assignments, so currentOppDetailId
  // stayed null and the tick handler's guard
  //   currentOppDetailId === recordId
  // was false for every tick. The PATCH still succeeded and the database
  // still updated; only the panel never re-rendered, so a tick looked like it
  // had done nothing.
  //
  // Nothing between Phase 5 and Phase 9 ticked a criterion through the
  // browser, which is why four phases passed over a live regression. The full
  // walk is what found it.
  // Round 28 Phase 1. The assessment panel's draft state is module-level and
  // keyed by criterion, so before this it outlived the record it belonged to.
  // Navigating from Opportunity A to Opportunity B rendered B's panel with A's
  // unsaved level pre-selected in the select and A's reason text in the box,
  // with Record live. ONE CLICK WOULD HAVE WRITTEN A'S JUDGEMENT ONTO B, with
  // A's stated reason, and it would read as entirely deliberate in the history.
  //
  // ON A RECORD CHANGE, NOT ON EVERY LOAD, and the distinction is the whole
  // design. loadOpportunityDetail also runs for same-record reloads after a
  // transition or an approval, and clearing there would discard a draft the
  // person is still working on: a new data-loss path opened while closing a
  // bleed. The counterfactual is the giveaway, because "B is clean" passes
  // under the clear-everything version too.
  //
  // ALL FOUR MAPS, not the three the probe happened to name. The class is
  // assessment state keyed by criterion that outlives its record, and
  // oppAssessOpen is in it: leaving that one behind means a fresh record opens
  // with the previous record's anchor blocks already revealed. Build
  // discipline rule 8. oppLenses and oppCriteria are deliberately NOT cleared:
  // they cache configuration, which is record-type scoped and genuinely
  // outlives any one record.
  if (currentOppDetailId !== opp.id) {
    for (const m of [oppAssessDraft, oppAssessReason, oppAssessAnswer, oppAssessOpen]) {
      for (const k of Object.keys(m)) delete m[k]
    }
  }
  currentOppDetailId = opp.id
  currentOppStage = opp.status
  currentOppStages = stages ?? []
  renderOppHeadline(opp)
  // ── LOCKED BEFORE ANY AWAIT. ─────────────────────────────────────────────
  //
  // AFTER the tabs and cards have rendered, or it sweeps a view that is still
  // half empty. The CSS covers whatever appears later regardless, and
  // openRefField's own guard covers the moment somebody tries; this is the
  // third layer and the one with the timing dependency.
  //
  // AND IT RUNS BEFORE THE R8 FETCH BELOW, which is the ordering that matters:
  // putting a network round trip in front of it left another user's record
  // fully interactive for the length of that request. Caught by the read-only
  // probe going red, which is the probe earning its place - the window was
  // real, brief, and invisible to anything else.
  applyReadOnlyControls('view-opportunity-detail', notMine)

  // R8: the gate's own answer for THIS stage, held once so the next-stage
  // control and the approvals panel cannot disagree about whether the pricing
  // version is signed off. Read rather than derived, because deriving it would
  // be a second reader of the rule the route already applies.
  oppIssuedMajor = Number.isInteger(opp.issued_major) ? opp.issued_major : null
  oppStageTracks = null
  try {
    const sa = await api('GET', `/api/records/${opp.id}/stage-approvals`)
    if (sa.ok) {
      oppStageTracks = (sa.data ?? []).find((st) => st.stage_name === opp.status)?.tracks ?? null
    }
  } catch { /* the button falls back to enabled, and the route still refuses */ }
  refreshOppNextStageButton()
  // The version panel's actions depend on oppStageTracks too, and the deal
  // module renders before this resolves. Without this the approval control
  // would be hidden on every load and only reappear on the next render.
  window.oppRefreshVersionActions?.()
  // The rejection banner's review half reads the CURRENT version's state, which
  // the deal module loads after this. Re-rendered here for the same reason the
  // version actions are.
  renderOppRejectedBanner()
  // The next-stage control is re-evaluated above, so a non-owner's copy of it
  // is re-locked here rather than left enabled by that refresh.
  applyReadOnlyControls('view-opportunity-detail', notMine)
  // The baseline the poll compares against, taken from the SAME response that
  // rendered the screen, so the two can never describe different moments.
  oppFreshnessAt = opp.freshness_at ?? null
  // F4: (re)armed on every render, so it always polls the record actually on
  // screen. startOppPulse clears any previous timer first, which is what stops
  // a second record inheriting the first one's poll.
  startOppPulse(opp.id)
  // Round 25 Phase 6: the record's own scores travel in the payload this
  // response already carries, so the panel needs no fetch of its own.
  currentOppPayload = opp.payload ?? {}
  renderOppStageTabs(stages, opp.status)
  // Round 25 Phase 5: mounted here, beside the stage tabs, for the same reason
  // they are. The Assessment tab's contents belong to THIS record, and mounting
  // on record load means the strip is already there when the tab is opened
  // rather than appearing a beat afterwards.
  mountOppAssessmentLenses({ arrival })
  // The record's own stage panel is filled eagerly, so the tab carrying the
  // green dot is never a blank card if the user goes straight to it.
  loadOppStageTab(opp.id, opp.status, opp.status, stages)

  // Round 22 Phase 2: read and cleared here, at the top of the landing
  // decision, mirroring where renderTestBedDetail reads its own.
  //
  // Cleared BEFORE it is acted on, so a one-shot really is one shot: if the
  // switch below throws, the next render starts from no intent rather than
  // landing again on a stage the record has since left.
  const landing = oppLandOnTabAfterLoad
  oppLandOnTabAfterLoad = null

  if (landing) {
    // A transition lands on the stage just entered, and this OUTRANKS the
    // guard rather than clearing it. oppUserPickedTab is not written anywhere
    // in this phase, which is what makes the Round 21 Phase 1 race unaffected
    // by construction: an early click during an in-flight load still sets the
    // guard, and the branch below still honours it, exactly as before.
    //
    // Terminal stages need no special case. Closed Won is an ordinary tab
    // with an ordinary key and a one-card panel, so this addresses it like
    // any other. Round 10 Phase 7 removed Test Bed's equivalent exception for
    // the same reason.
    //
    // focusTab moves focus onto the tab just landed on. Test Bed does not
    // need this: its Next Stage control lives in the tab row and survives the
    // re-render, so focus stays put. Opportunity's advance control lives
    // INSIDE the stage panel, and renderOppStageTabs destroys and rebuilds
    // every panel, so the button the user just clicked no longer exists and
    // focus falls to <body>. Measured, not assumed: document.activeElement
    // read BODY after a real click. Landing focus on the tab puts it where
    // the user now is, and that element exists synchronously at switch time
    // whereas the new advance control does not.
    switchOppTab(landing, { focusTab: true })
  } else if (arrival && !oppUserPickedTab) {
    // Land back on Reference when opening or switching opportunities, the
    // same convention as other modules resetting their sub-view on entry,
    // UNLESS the user already picked a tab while this load was still in
    // flight.
    //
    // AN ARRIVAL ONLY. A reload of the record on screen keeps whatever tab is
    // showing, clicked or landed on (AFTER-SAVE STATE B). Before this, a tab
    // reached without a click went to Reference on the next pulse reload.
    switchOppTab('reference')
  }
}

// ── Documents tab: deliberately just a caption + flat template-link list,
// no status tracking. There is no document-template data source anywhere
// in this app yet (Test Bed's document mechanism is stage_gate_rules +
// document_details, a different, per-stage-requirement thing, not a
// static template library) - so this renders an honest empty state
// rather than fabricated entries.
// ── Stage & Approvals tab ───────────────────────────────────────────────────
// containerId (2026-08-15, Milestone 4): generalized from Opportunity's
// original hardcoded 'opp-stage-approvals-rows' so Test Bed's Approvals
// tab can reuse this instead of forking its own copy (DESIGN_PRINCIPLES.md
// rule 5, "new modules extend, they don't fork") - this is the same real
// mechanism the brief asks Test Bed's Approvals tab to use, not a
// second, parallel implementation of it.
const stageApprovalsContainerByRecord = {}

async function loadStageApprovals(id, containerId = 'opp-stage-approvals-rows', recordType = 'test_bed') {
  stageApprovalsContainerByRecord[id] = containerId
  const container = document.getElementById(containerId)
  // Round 21 Phase 5: the default names Opportunity's all-stages table,
  // which this round replaced with per-stage cards and removed. The default
  // is now unreachable from any live caller, and a caller that fell through
  // to it would have thrown on a null container rather than doing nothing.
  // Test Bed passes its own container and is unaffected.
  if (!container) return
  container.innerHTML = '<p class="empty-state">Loading...</p>'
  const result = await api('GET', `/api/records/${id}/stage-approvals`)
  if (!result.ok) {
    container.innerHTML = '<p class="empty-state">Failed to load stage approvals.</p>'
    return
  }
  renderStageApprovalsRows(id, result.data, containerId, recordType)
}

// Round 5 Phase 7 (2026-08-17): the single-stage row markup extracted
// into its own function, buildStageApprovalRowHtml, so Test Bed's new
// per-stage tabs (loadTbStageDetailTab below) can render exactly one
// stage's row without a second, independently-maintained copy of this
// markup - "reuse the existing Approvals mechanism," not a rebuild of
// it. renderStageApprovalsRows (the all-stages-at-once view, still used
// by Opportunity's own Stage & Approvals tab, untouched by this phase)
// now just maps this same builder over every stage.
//
// Every stage shown, not just the current one, when called from the
// all-stages view. Ring radios are real (stage_gate_rules requirements +
// approvals decisions), but there is no approval-role check anywhere in
// this app to gate WHO specifically may click one - restricted to the
// current stage only, a UX judgment call on real data (record.status),
// not a fabricated permission system.
// The all-stages table's row. Round 41 item A: it takes recordType for the same
// reason buildStageTrackListHtml does, and required for the same reason. This
// one reaches Test Bed today through loadStageApprovals; if a workflow record
// type ever routes here, the control must be inert rather than inherited.
function buildStageApprovalRowHtml(recordId, st, recordType) {
  if (recordType === undefined) {
    throw new Error('buildStageApprovalRowHtml: recordType is required, for the same reason '
      + 'buildStageTrackListHtml requires it.')
  }
  const superseded = window.usesWorkflow(recordType)
  const dotColor = st.state === 'current' ? 'var(--green)' : st.state === 'completed' ? 'var(--muted)' : 'var(--muted-2)'
  const rowOpacity = st.state === 'upcoming' ? '0.55' : '1'

  const criteriaHtml = st.criteria.length
    ? st.criteria.map(c => `<div>- ${escHtml(c)}</div>`).join('')
    : '<span class="sa-empty">--</span>'

  const approversHtml = st.tracks.length
    ? st.tracks.map(t => {
        const clickable = !superseded && st.state === 'current' && !t.approved
        const rowClass = `sa-approval-row${t.approved ? ' approved' : ''}${clickable ? ' clickable' : ''}`
        const onclick = clickable ? `onclick="submitStageApproval('${recordId}','${escHtml(t.track)}')"` : ''
        const meta = t.approved
          ? `Approved ${formatDate(t.decided_at)}`
          : superseded ? 'Decided on the transition request'
          : (st.state === 'current' ? 'Click to approve' : '')
        return `
        <div class="${rowClass}" ${onclick}>
          <span class="ring-radio-ring"><span class="ring-radio-dot"></span></span>
          <div>
            <div class="sa-approval-role">${escHtml(t.track)}</div>
            <div class="sa-approval-meta">${meta}</div>
          </div>
        </div>`
      }).join('')
    : '<span class="sa-empty">No approvals required</span>'

  return `
  <div class="sa-row" style="opacity:${rowOpacity}">
    <div class="sa-stage">
      <span class="sa-dot" style="background:${dotColor}"></span>
      <span class="sa-stage-name">${escHtml(st.stage_name)}</span>
    </div>
    <div class="sa-criteria">${criteriaHtml}</div>
    <div class="sa-approvers">${approversHtml}</div>
  </div>`
}

// Round 9 Phase 6.2: the Test Bed stage tab's own Approvals rendering.
// Deliberately a sibling of buildStageApprovalRowHtml rather than a
// change to it: that function is shared with Opportunity's all-stages
// table, which still needs its Stage and Exit criteria columns, and
// editing it to suit one caller is how two callers drift apart.
// Both still read the same GET /records/:id/stage-approvals data and the
// same clickable rule - a track is only tickable at the record's real
// current stage.
// ── THE PRE-WORKFLOW APPROVE CONTROL, Round 41 item A ─────────────────────
//
// `recordType` is a required parameter now, and it is required rather than
// defaulted deliberately. This control posts to POST /records/:id/approvals,
// which the stage approvals workflow SUPERSEDED for Opportunity, and the third
// walk found it still live: an approve click returned "An approval decision from
// you already exists for this revision and track", which is that route's 23505
// message refusing a duplicate of its own earlier row.
//
// Every row it wrote on an Opportunity satisfied NO gate, because
// approvalSatisfiesRule reads requestApprovals for a workflow record type and
// never reaches the stage or revision branches. And it had no identity check, so
// the record's owner approved their own transitions through it five times.
//
// A DEFAULT WOULD HAVE HIDDEN THE INCOMPLETE CHANGE. Verification 24: with
// `recordType = 'test_bed'` as a default, a caller that forgot to pass it would
// keep the clickable control on an Opportunity and nothing would say so.
function buildStageTrackListHtml(recordId, st, recordType) {
  if (recordType === undefined) {
    throw new Error('buildStageTrackListHtml: recordType is required. It decides whether the '
      + 'pre-workflow approve control may be clicked, and a default would hide a missed call site.')
  }
  if (!st.tracks.length) return '<p class="empty-state">No approvals required for this stage.</p>'
  const superseded = window.usesWorkflow(recordType)
  return st.tracks.map(t => {
    // A VERSION-SCOPED TRACK IS NEVER CLICKABLE HERE. Its sign-off is collected
    // against a version, not by clicking a stage row, and offering the control
    // would send somebody to a route that cannot record what they meant.
    const clickable = !superseded && st.state === 'current' && !t.approved
      && t.scope !== 'version'
    const onclick = clickable ? `onclick="submitStageApproval('${recordId}','${escHtml(t.track)}')"` : ''
    // WHAT IT SAYS INSTEAD OF "Click to approve". Not a blank: a row that reads
    // approved-or-nothing on a record whose approvals live somewhere else is the
    // shape that sent a person clicking in the first place.
    // ── A VERSION-SCOPED TRACK IS A DIFFERENT STATEMENT. Item 4 ──────────
    //
    // From Proposal onward the sign-off is held against an ISSUED MAJOR
    // VERSION, not against this stage and not against a transition request. The
    // row says which version, because "approved" without naming what was
    // approved is the claim this model exists to make precise: issuing a new
    // major supersedes it, and a reader has to be able to see which one is
    // standing.
    //
    // `t.scope` comes from the rule the GATE reads. Inferring it from the stage
    // name here would state the model in a second place.
    const versionScoped = t.scope === 'version'
    const meta = versionScoped
      ? (t.approved
        ? `${t.version_label ?? 'Version'} · approved ${formatDate(t.decided_at)} · at ${escHtml(st.stage_name)}`
        : (t.reason ?? `${t.version_label ?? 'The current version'} is not approved yet`))
      : t.approved
        ? `Approved ${formatDate(t.decided_at)}`
        : superseded ? 'Decided on the transition request'
        : (st.state === 'current' ? 'Click to approve' : 'Not yet at this stage')
    // RULED LABEL from Proposal onward.
    const roleLabel = versionScoped
      ? `${escHtml(t.track)} · Proposal/Pricing approved`
      : escHtml(t.track)
    return `
    <div class="sa-approval-row${t.approved ? ' approved' : ''}${clickable ? ' clickable' : ''}" ${onclick}>
      <span class="ring-radio-ring"><span class="ring-radio-dot"></span></span>
      <div>
        <div class="sa-approval-role">${roleLabel}</div>
        <div class="sa-approval-meta">${escHtml(meta)}</div>
      </div>
    </div>`
  }).join('')
}

function renderStageApprovalsRows(recordId, stages, containerId = 'opp-stage-approvals-rows', recordType = 'test_bed') {
  const container = document.getElementById(containerId)
  if (!container) return
  if (!stages.length) {
    container.innerHTML = '<p class="empty-state">No stages configured for this record type.</p>'
    return
  }

  container.innerHTML = stages.map(st => buildStageApprovalRowHtml(recordId, st, recordType)).join('')
}

// Round 5 Phase 7 (2026-08-17): a real bug caught before it shipped, not
// found live - buildStageApprovalRowHtml's onclick is the one shared
// markup builder for both Opportunity's all-stages view and Test Bed's
// new single-stage view (loadTbStageDetailTab), but the refresh-on-
// success path below only ever knew about the former
// (stageApprovalsContainerByRecord, populated only by loadStageApprovals,
// which Test Bed's own path never calls). Approving from inside a Test
// Bed's stage tab would have looked up an unset containerId, defaulted
// to 'opp-stage-approvals-rows', and silently written the refreshed row
// into whatever Opportunity happened to be showing on screen instead -
// confirmed by tracing the exact default-parameter fallback, not
// guessed. Fixed by checking which view this recordId actually belongs
// to before deciding how to refresh.
// Round 10 Phase 5B (2026-08-19): an approval no longer triggers a full
// stage-tab reload.
//
// It called loadTbStageDetailTab, which re-fetches documents, approvals and
// criteria AND increments tbStageTabLoadToken as its first act - so ticking
// a second approval while the first was still reloading INVALIDATED the
// first, which then returned early and never rendered. That is Round 9
// Phase 8's "each approval triggers its own re-render while the previous
// request is still in flight", and it is why a red criteria row could sit
// beside an enabled Next Stage button.
//
// An approval can change the approvals panel and the exit criteria it may
// now satisfy. It cannot change the stage's DOCUMENTS, so that fetch is
// dropped entirely. And nothing here touches the tab load token, so a
// genuine tab switch in flight is no longer cancelled by an approval, nor
// an approval by another approval.
//
// A failed write returns without altering the row, and says so, rather
// than leaving a control that looks approved when nothing was recorded.
// Reflects one approval the server has already confirmed. Deliberately
// narrow: it marks the single track that was just recorded and touches
// nothing else, so it can never claim a state the response did not carry.
window.submitStageApproval = async (recordId, track) => {
  const result = await api('POST', `/api/records/${recordId}/approvals`, { track, decision: 'approved' })

  // Round 21 Phase 4: this function was written for Test Bed and every
  // branch below tests currentTestBed. Opportunity's all-stages table has
  // called it since Round 9, so an Opportunity approval POSTed successfully
  // and then matched no branch: no refresh, no error, nothing on screen.
  // Architecture rule 8, and the Opportunity stage panels would have
  // inherited it. The Opportunity path is handled first and returns.
  if (recordId === currentOppDetailId) {
    if (!result.ok) {
      const el = document.getElementById(`opp-stage-approvals-${oppStageTabKey(currentOppStageTab ?? '')}`)
      if (el) {
        let fb = el.querySelector('.opp-approval-feedback')
        if (!fb) { fb = document.createElement('div'); fb.className = 'opp-approval-feedback'; el.appendChild(fb) }
        fb.textContent = `Could not record the ${track} approval: ${result.data?.error ?? 'unknown error'}`
        fb.className = 'tb-doc-feedback opp-approval-feedback err'
      }
      return
    }
    const stage = currentOppStageTab
    if (!stage) return
    const token = ++oppStageTabLoadToken
    // Both panels: an approval can satisfy an approval_obtained criterion,
    // so the Exit Criteria card beside it is stale the moment this lands.
    await Promise.all([
      renderOppStageApprovals(recordId, stage, () => token === oppStageTabLoadToken),
      renderOppExitCriteria(`opp-stage-criteria-${oppStageTabKey(stage)}`, recordId, stage,
        nextStageAfter(currentOppStages, stage), () => token === oppStageTabLoadToken,
        currentOppStage),
    ])
    return
  }

  if (!result.ok) {
    const row = document.getElementById('tb-stage-approval-row')
    if (recordId === currentTestBed?.id && row) {
      let fb = document.getElementById('tb-approval-feedback')
      if (!fb) {
        fb = document.createElement('div')
        fb.id = 'tb-approval-feedback'
        row.appendChild(fb)
      }
      fb.textContent = `Could not record the ${track} approval: ${result.data?.error ?? 'unknown error'}`
      fb.className = 'tb-doc-feedback err'
    }
    return
  }
  if (recordId === currentTestBed?.id && currentTbStageTab) {
    const stage = currentTbStageTab
    // Server-confirmed, not optimistic: POST /approvals returns the created
    // row (201) including its real decided_at, so this reflects exactly what
    // was stored rather than what was hoped for. The refresh below still
    // runs; it just no longer gates the tick.
    applyConfirmedApproval(track, result.data?.decided_at)
    await Promise.all([
      renderTbStageApprovals(stage, () => currentTbStageTab === stage),
      renderTbStageExitCriteria(stage, () => currentTbStageTab === stage, recordId),
    ])
    refreshTbNextStageButton()
  } else {
    await loadStageApprovals(recordId, stageApprovalsContainerByRecord[recordId])
  }
}

// ── Click-to-edit: reveal AND open, in one click (Round 10 Phase 0A) ─────────
//
// The defect this closes, measured in Round 10 Phase 0 rather than inferred:
// a closed click-to-edit field is a <div class="ref-field-display"> and its
// control lives in a SIBLING <div class="ref-field-edit hidden">. The open*
// handlers hide the div, unhide the sibling and call focus(). The click that
// reveals the control is therefore consumed by a DIFFERENT element, so it can
// never also open it - after the first click the <select> was revealed,
// focused, and sitting directly under the pointer having received ZERO
// pointer events. A second click was needed to open the list. Reported
// against Commercial Authority; Round 8 Phase 1 could not reproduce it, most
// likely because there is no defect in the dropdown to find.
//
// Eight controls were affected across Test Bed's Reference tab alone (5
// <select>, 2 <input type="date">), and the same four-file pattern exists on
// Opportunity, Contact and Account detail. This is ONE shared helper rather
// than four copies precisely because of the standing rule that a fix built
// for the surfaces that existed at the time is not a fix for the ones added
// after it - that shape has produced a shipped defect three separate times.
//
// showPicker() is the purpose-built API for this and requires transient user
// activation, which is why openFrom must be a genuine gesture and why the
// programmatic restore path deliberately does not pass one - restoring an
// edit after a save must not pop a picker open in the user's face.
//
// Text, number and textarea controls are left alone on purpose: focus alone
// already makes them usable, so one click genuinely works there today and a
// change would be a regression, not a fix.
// ── Shared reason-for-change dialogue (Round 11 Phase 3, 2026-08-19) ─────
//
// Lives in app.js for the same reason window.revealFieldControl does: this
// file loads first, so a helper defined here reaches every detail screen,
// and it is attached to `window` rather than declared as a top-level const
// per the recorded name-collision rule.
//
// WHAT IS SHARED IS THE INTERACTION, NOT THE STORAGE, and that split is the
// whole point of the phase. Round 3 Phase 3 built this behaviour for
// Opportunity's Est. Close Date and proved the load-bearing property
// empirically: cancelling the dialogue does NOT discard an unrelated dirty
// field edited in the same batch. That property is what is worth reusing.
// Where the reason ends up is not: Est. Close Date writes it into
// payload.notes as prose, and a score revision writes it onto the score
// entry itself. Each caller supplies its own onConfirm and this helper never
// touches storage at all.
//
// CANCEL DELIBERATELY DOES NOTHING TO THE CALLER'S STATE. It closes the
// dialogue and returns focus, and that is all. The caller's edit bar is
// still showing exactly what it showed before Save was pressed, so the user
// can correct the value, retry, or discard that one field through its own
// control. Discarding the pending change here would be the destructive
// reading of Cancel and would take unrelated edits with it.
let changeReasonState = null
let changeReasonKeydownHandler = null

// Backdrop-click cancels, wired once and permanently, the same pattern
// discard-confirm-modal and linked-records-modal already use: it only fires
// when the backdrop itself, not a child, is the click target. Escape is NOT
// wired here - it is owned by the per-open handler above, so there is exactly
// one Escape owner rather than two competing ones.
document.getElementById('change-reason-form').addEventListener('click', (e) => {
  if (e.target.id === 'change-reason-form') window.cancelChangeReason()
})

window.requestChangeReason = function (opts) {
  changeReasonState = opts

  document.getElementById('change-reason-heading').textContent = opts.heading
  document.getElementById('change-reason-context-label').textContent = opts.contextLabel
  document.getElementById('change-reason-context-value').textContent = opts.contextValue ?? '--'
  document.getElementById('change-reason-prompt').textContent = opts.promptLabel
  document.getElementById('change-reason-confirm').textContent = opts.confirmLabel
  const input = document.getElementById('change-reason-input')
  input.value = ''

  // Round 21 Phase 7: an optional PICKLIST above the free text.
  //
  // Added to this dialogue rather than built as a second one. It already
  // owns the focus trap, the Escape handling and the stays-open-on-failure
  // behaviour that INTERACTION_STANDARDS.md Section 4 requires, and a second
  // modal would be a second place for those to drift. Callers that pass no
  // choices are byte for byte unaffected: the group stays hidden and the
  // free text stays mandatory.
  //
  // When choices ARE passed the roles swap: the choice is mandatory and the
  // free text becomes optional colour alongside it.
  const choiceGroup = document.getElementById('change-reason-choice-group')
  const choiceSel = document.getElementById('change-reason-choice')
  if (opts.choices?.length) {
    document.getElementById('change-reason-choice-label').textContent = opts.choiceLabel ?? 'Reason'
    choiceSel.innerHTML = '<option value="">--</option>' +
      opts.choices.map(c => `<option value="${escHtml(c.value)}">${escHtml(c.label)}</option>`).join('')
    choiceSel.value = ''
    choiceGroup.classList.remove('hidden')
  } else {
    choiceGroup.classList.add('hidden')
    choiceSel.innerHTML = ''
  }

  // An optional line for an action that cannot be undone. Empty for the two
  // callers that predate it, so nothing appears where nothing appeared.
  const warnEl = document.getElementById('change-reason-warning')
  if (opts.warning) { warnEl.textContent = opts.warning; warnEl.classList.remove('hidden') }
  else { warnEl.textContent = ''; warnEl.classList.add('hidden') }

  document.getElementById('change-reason-error').classList.add('hidden')
  document.getElementById('change-reason-form').classList.remove('hidden')
  if (opts.choices?.length) choiceSel.focus()
  else input.focus()

  // Direct port of Park's own handler, per INTERACTION_STANDARDS.md Section
  // 4: attached on open and removed on close rather than left permanently
  // attached, since this node persists across in-app navigation. Round 3's
  // first version had two overlapping Escape owners, which was a real bug in
  // its own right; one owner, one attach, one detach.
  changeReasonKeydownHandler = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); window.cancelChangeReason(); return }
    if (e.key !== 'Tab') return
    // The picklist joins the trap only while it is showing. Filtered rather
      // than left in as a null, because a null becomes focusable[0] and
      // Shift+Tab would call .focus() on it: a regression for the two
      // callers that pass no choices at all.
      const focusable = [
        document.getElementById('change-reason-choice-group').classList.contains('hidden')
          ? null
          : document.getElementById('change-reason-choice'),
        document.getElementById('change-reason-input'),
        document.getElementById('change-reason-cancel'),
        document.getElementById('change-reason-confirm'),
      ].filter(Boolean)
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }
  document.addEventListener('keydown', changeReasonKeydownHandler)
}

function closeChangeReasonDialog() {
  document.getElementById('change-reason-form').classList.add('hidden')
  if (changeReasonKeydownHandler) {
    document.removeEventListener('keydown', changeReasonKeydownHandler)
    changeReasonKeydownHandler = null
  }
  const returnTo = changeReasonState?.returnFocusTo
  changeReasonState = null
  if (returnTo) document.getElementById(returnTo)?.focus()
}

window.cancelChangeReason = function () {
  const onCancel = changeReasonState?.onCancel
  closeChangeReasonDialog()
  if (onCancel) onCancel()
}

window.confirmChangeReason = async function () {
  const state = changeReasonState
  if (!state) return
  const reason = document.getElementById('change-reason-input').value.trim()
  const errEl = document.getElementById('change-reason-error')
  errEl.classList.add('hidden')

  // With a picklist the CHOICE is what is mandatory and the free text is
  // optional. Without one, the free text is mandatory exactly as before.
  const choice = state.choices?.length
    ? document.getElementById('change-reason-choice').value
    : null

  if (state.choices?.length ? !choice : !reason) {
    errEl.textContent = state.emptyReasonError ?? 'A reason is required.'
    errEl.classList.remove('hidden')
    return
  }

  const result = await state.onConfirm(reason, choice)
  if (!result?.ok) {
    // The dialogue STAYS OPEN on failure, with the typed reason intact.
    // Closing it would discard what the user wrote for a failure that is
    // very likely retryable.
    errEl.textContent = result?.error ?? 'Failed to save.'
    errEl.classList.remove('hidden')
    return
  }
  closeChangeReasonDialog()
  if (state.onDone) await state.onDone()
}

// Round 15 Phase 2: the keyboard path onto a click-to-edit field.
//
// The display element is a button in all but name: tabindex 0, Enter and Space
// activate it. What it did NOT do was take a printable character, so a user
// tabbing through a form and typing lost the character and had to notice the
// field had not opened, press Enter, and type it again.
//
// PRINTABLE IS `key.length === 1` WITH NO Ctrl/Meta/Alt. That is the whole
// test, and it is a test of what the key IS rather than a list of what to
// exclude: Tab, Escape, Home, End, PageUp, F1 and every arrow have multi
// character names, so a deny-list would have to be maintained forever and a
// missed entry would open a field on a navigation key. Opening on Tab would
// make it impossible to move through a form without editing everything on the
// way, which is why this is expressed as an allow-test.
//
// Space stays an ACTIVATION key rather than becoming printable input, even
// though it passes the length test. It is the button convention, it is what
// this element already did, and a leading space is not a first character
// anybody means to type.
window.fieldDisplayKeydown = function (event, open) {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    open()
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (event.key.length !== 1) return
  event.preventDefault()
  open(event.key)
}

window.revealFieldControl = function (input, fromUserGesture, seedChar) {
  if (!input) return
  input.focus()
  // SEEDED HERE rather than in each of the four callers, for the same reason
  // this helper exists at all: Round 10 Phase 0A found the reveal duplicated
  // four ways and collapsed it, and a second thing done four ways would drift
  // the same way the first did.
  //
  // Only a free-text control can take a character. A date input and a select
  // cannot hold an arbitrary first character, and a number input silently
  // discards anything non-numeric, which is the seam Phase 3 sits on: change
  // the type and the accepted characters change with it.
  //
  // TEXTAREA is included deliberately. Summary is a textarea on Test Bed,
  // Opportunity and Contact, and the first version of this test read
  // `tagName === 'INPUT'`, which excluded the single field on each of those
  // screens that a person is most likely to tab to and start typing into.
  //
  // The assignment is checked rather than assumed. A number input given a
  // non-numeric character does not keep the old value and does not keep the
  // character: it goes EMPTY. Seeding "a" onto a duration of 12 therefore
  // blanked the field and dispatched an input event carrying "", which
  // registers an empty draft that Save would then persist. The character is
  // kept only when the control actually took it, and the original value is
  // put back otherwise, with no input event dispatched at all.
  if (seedChar) {
    const takesText = input.tagName === 'TEXTAREA'
      || (input.tagName === 'INPUT' && (input.type === 'text' || input.type === 'number'))
    if (takesText) {
      const original = input.value
      input.value = seedChar
      if (input.value === seedChar) {
        input.dispatchEvent(new Event('input', { bubbles: true }))
        // Number inputs throw on setSelectionRange, so the caret is best-effort.
        try { input.setSelectionRange(input.value.length, input.value.length) } catch { /* not a text-selectable input */ }
      } else {
        input.value = original
      }
    }
  }
  if (!fromUserGesture) return
  const isPopupControl = input.tagName === 'SELECT'
    || (input.tagName === 'INPUT' && input.type === 'date')
  if (!isPopupControl) return
  if (typeof input.showPicker !== 'function') return
  try {
    input.showPicker()
  } catch {
    // NotAllowedError (no user activation) or InvalidStateError (detached).
    // Focus is already set, so the pre-0A behaviour is the floor: the field
    // still opens and is still usable, it just needs the second click again.
    // Never rethrow - a browser without showPicker must not break editing.
  }
}

// Expose navigate globally for inline onclick handlers
window.navigate = navigate
// Leaving the page IS a loss, and nothing in this app warned about one before.
// Reads oppAssessDirtyKeys() for the same reason the navigation guard does.
//
// NEVER FIRES AFTER A SUCCESSFUL SAVE, and not by inferring anything:
// saveAllOppAssess deletes each draft the moment its write is confirmed, so by
// the time any redirect or unload happens the set is already empty. That is
// exactly the mechanism Section 5 prescribes, clear the flag when the save
// succeeds rather than try to tell an app-initiated navigation from a real one
// afterwards, and Phase 5's derived registry gets it for free.
// TQ_RESTORE G1: every registered source, not the assessment drafts alone.
window.addEventListener('beforeunload', e => {
  if (!dirtySourceNames().length) return
  e.preventDefault()
  // Assigning returnValue is what actually triggers the browser's own prompt
  // in Chrome. The string is never displayed; browsers show their own wording.
  e.returnValue = ''
})

// ── THE APPROVER QUEUE. Round 41 ──────────────────────────────────────────
//
// Every open request with what it is WAITING FOR and what the gate says about
// it. The criteria state is the same field the freeze banner reads, from the
// same route, so the queue and the record cannot disagree about whether a
// request was ever evaluated.
//
// NO DECIDE CONTROLS HERE, deliberately. They live on the record, and one
// implementation is the point twice over: a second set would be two readers of
// one request, and an approver deciding from a list is deciding without the
// deal in front of them.
async function loadApprovalsQueue() {
  const el = document.getElementById('approvals-queue')
  if (!el) return
  // W-B: restore the control whatever this load does, including its failure
  // branch, or a refresh that fails leaves a button reading "Refreshing..."
  // for ever - which is the same dead end the K loading flag was about.
  const btn = document.getElementById('approvals-refresh')
  if (btn) { btn.textContent = 'Refresh'; btn.disabled = false }
  el.innerHTML = '<p class="empty-state">Loading…</p>'
  const r = await api('GET', '/api/transition-requests?status=open')
  if (!r.ok) {
    el.innerHTML = '<p class="msg-error">The approval queue could not be loaded.</p>'
    return
  }
  const rows = r.data ?? []
  if (!rows.length) {
    el.innerHTML = '<p class="empty-state">Nothing is waiting on a decision.</p>'
    return
  }

  // NAMES AND reference codes come from the records the requests point at. One
  // fetch, not one per row.
  //
  // /api/opportunities RATHER THAN /api/records, walk 2026-09-03. The records
  // list carried no payload at all - measured, fifteen columns and no name - so
  // the first version of the name-first row read "Unnamed opportunity" on every
  // single line. A fallback that fires for every row is not a fallback, it is
  // the display.
  //
  // GET /api/records WAS RETIRED 2026-09-08 and no longer exists. The
  // comparison is kept because it records WHY this reads the typed list, and
  // that reason outlived the route: a generic list of records cannot carry a
  // name. Nobody should go looking for the alternative.
  const recs = await api('GET', '/api/opportunities')
  const byId = new Map((recs.ok ? recs.data ?? [] : []).map(x => [x.id, x]))

  el.innerHTML = rows.map((req) => {
    const rec = byId.get(req.record_id)
    const decided = new Map((req.decisions ?? []).map(d => [d.track, d]))
    const tracks = (req.required ?? []).map((t) => {
      const d = decided.get(t)
      const state = d ? (d.decision === 'approved' ? 'approved' : 'rejected') : 'waiting'
      return `<span class="queue-track queue-track--${state}">${escHtml(t)} ${state}</span>`
    }).join(' ')
    const met = req.criteria === 'met'
    const criteria = req.kind === 'review'
      ? '<span class="queue-kind">Review only, nothing is blocked</span>'
      : `<span class="${met ? 'queue-ok' : 'queue-warn'}">${met ? 'Exit criteria met' : 'Exit criteria NOT EVALUATED'}</span>`
    return `
      <div class="queue-row">
        <div style="min-width:0">
          <!-- ── THE NAME LEADS, THE REFERENCE FOLLOWS. Walk 2026-09-03 ────
               This row is where an approver decides which deal they are being
               asked about, and it led with "TT-SGP-SMARTC-115". A reference
               code identifies a record to the SYSTEM; a name identifies it to
               the person, and an approval queue is read by people deciding
               whether to sign something.

               The same shape the Accounts grid already uses: rg-title carries
               the name and rg-meta the code. Copied rather than invented, so
               the two lists do not drift apart.

               THE REFERENCE IS NOT DROPPED. It is how a deal is cited in an
               email and searched for here, so it stays one line below rather
               than being traded away for the name. -->
          <div class="queue-title">${escHtml(rec?.payload?.name || 'Unnamed opportunity')}</div>
          <div class="sa-approval-meta">${escHtml(rec?.reference_code ?? req.record_id.slice(0, 8))}
            &middot; ${escHtml(req.from_stage)} &rarr; ${escHtml(req.to_stage)}
            &middot; raised ${formatDate(req.requested_at)}</div>
          <div style="margin-top:8px">${criteria}</div>
          <div style="margin-top:8px">${tracks}</div>
        </div>
        <button class="btn-sm btn-secondary" onclick="navigate('opportunity-detail','${req.record_id}')">Open the record</button>
      </div>`
  }).join('')
}
