import { StrictMode } from 'react'
import { ReferenceHost } from './reference/ReferenceHost'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ShellProvider } from './ShellContext'
import { LeadsList } from './leads/LeadsList'
import { NewLeadGrid } from './leads/NewLeadGrid'
import { shellServices } from './shell-services'
import { fetchContacts } from './data/contacts'
import { ApprovalView } from './ApprovalView'
import { AccountView } from './account/AccountView'
import { ContactView } from './contact/ContactView'
import { TestBedView } from './testbed/TestBedView'
import { DealPanel } from './deal/DealPanel'
import { valuesFromPayload, uiFromPayload } from './deal/payload'
import { saveDeal } from './deal/seam'
import { VersionCardHost } from './versions/VersionCardHost'
import { TermPricingView } from './term-pricing/TermPricingView'
import type { VersionSeam } from './versions/VersionCardHost'
import type { DealFormSeam } from './deal/seam'
import { formatDate as fmtDate, formatTimestamp as fmtTimestamp } from '../../src/lib/format-dates.js'
import { assessSeries, lensRollupAt } from '../../src/lib/lens-rollup.js'
import * as radar from '../../src/lib/radar.js'
import { validateFactoringTermAgainstDuration } from '../../src/lib/system-defaults.js'
import { closedWonPricingRefusal, WON_STAGE } from '../../src/lib/pricing-keys.js'
import { TermQuoteHost } from './term-quote/TermQuoteTab'
import { applyPricingTabs, methodOfRecord } from './term-quote/pricingTabs'
import { paintHeldMethod, reconcileLoad } from './reference/shownMethod'
import { reconcileStatusLoad } from './record/shownStatus'
import type { TermOpp } from './term-quote/TermQuoteTab'

// ── WHAT THIS BUNDLE DOES THIS ROUND, AND NOTHING ELSE ───────────────────
//
// It registers ONE global, `window.loadApprovalPage`, which the vanilla router
// already calls at app.js:186. The vanilla shell stays the shell and the
// router; React owns one container.
//
// The revert is restoring one script tag, and that stays true only while this
// file adds exactly one global and touches nothing else.

const APPROVAL_VIEW = 'opportunity-approval'
const ACCOUNT_VIEW = 'account-detail'
const CONTACT_VIEW = 'contact-detail'
const TESTBED_VIEW = 'test-bed-detail'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Invalidation is the only refresh mechanism this round, so nothing
      // refetches on a window focus underneath somebody mid-decision.
      refetchOnWindowFocus: false,
      retry: false,
    },
  },
})

// ONE ROOT PER CONTAINER, REUSED. createRoot on a container that already has
// one warns and leaks, and the router calls these on every navigation.
const roots = new Map<string, Root>()

interface OppRecord {
  id: string
  /** The stage. FROZEN_FIGURES R-FF4 reads it: a Closed Won deal's pricing is fixed. */
  status?: string
  payload?: Record<string, unknown>
  opportunity_details?: { test_bed_cost?: number }
  /** The revision the load carries: the pricing method's reconcile reads it. */
  latest_revision_number?: number
  /** The record's freshness stamp: the held status (record/shownStatus.ts) is ordered by it. */
  freshness_at?: string | null
}

declare global {
  interface Window {
    /**
     * R7: the ONE date formatter, published for `app.js`.
     *
     * `app.js` is a classic script and cannot import, and index.html loads the
     * bundle BEFORE it - so publishing here is the only way the two trees can
     * share one implementation rather than keeping two that agree today.
     *
     * THIS IS A TRANSPORT, NOT A SECOND IMPLEMENTATION, which is the whole
     * point: Phase 0 found three copies claiming to agree and one already
     * drifted, because the estate's rule was that the seam is for services
     * rather than helpers. That rule produced the defect. A helper that
     * MUST NOT have two versions belongs on the seam.
     */
    tmsFormatDate?: (v: unknown) => string
    tmsFormatTimestamp?: (v: unknown) => string
    /**
     * DEAL RADAR Phase 2: the ONE lens roll-up and the ONE score-entry sort,
     * published for `app.js` on the same argument as `tmsFormatDate`. The
     * existing "Assessment by lens" rows and the radar must read one
     * computation, so `oppLensRollup` and `oppAssessSeries` in `app.js` are
     * callers of these, not copies.
     */
    tmsAssessSeries?: typeof assessSeries
    tmsLensRollupAt?: typeof lensRollupAt
    /**
     * DEAL RADAR Phase 3: the radar's pure rules (geometry, labels, the
     * coverage rule, the stage-change instant), published as ONE namespace
     * rather than six names, so the seam grows by one entry.
     */
    tmsRadar?: typeof radar
    /**
     * PERF ROUND: the ONE contacts fetch, published for `app.js`.
     *
     * Same argument as `tmsFormatDate` above and a stronger one: that is a
     * helper that must not have two implementations, this is a REQUEST that
     * must not be made twice. Phase 0 measured a boot making it five times,
     * four of them from `loadContactsData` because `showApp` calls `navigate`
     * four times.
     *
     * It answers `{ ok, data }` rather than the array, because `app.js` has
     * an error branch that paints "Failed to load leads." and rewriting that
     * branch is not this round's business.
     *
     * `force` invalidates before fetching, for the post-write reloads.
     */
    tmsContacts?: (opts?: { force?: boolean }) => Promise<{ ok: boolean, data: unknown[] | null }>
    loadApprovalPage?: (oppId: string) => void
    /** TERM_PRICING Phase 3: the quote calculator, called by app.js's router. */
    loadTermPricing?: () => void
    loadAccountDetail?: (accountId: string) => void
    loadContactDetail?: (contactId: string) => void
    loadTestBedDetail?: (testBedId: string) => void
    /**
     * P4: the Leads list, mounted into #live-leads-rows.
     *
     * NOT `renderLeadsCards`, and the name is the whole point. app.js declares
     * `function renderLeadsCards()` at top level, and a top-level declaration
     * in a classic script IS a property of window - app.js loads AFTER this
     * bundle, so it would overwrite this registration and the delegation would
     * call itself. Verification 41 records that exact collision costing a live
     * walk on the Test Bed view.
     */
    mountLeadsList?: () => void
    /** P5: the New Lead batch grid, mounted into the shell's modal. */
    mountNewLeadGrid?: () => void
    /** Published by the shell so the grid can ask for a list refresh. */
    renderLeadsCardsAfterCreate?: () => void
    /** R6: published by the shell; the GRID is what knows whether it is dirty. */
    setNewLeadDirty?: (dirty: boolean) => void
    initOpportunityDealPanel?: (opp: OppRecord) => void
    initOpportunityReferencePanel?: (opp: OppRecord) => void
    initOpportunityTermQuote?: (opp: OppRecord) => void
    initOpportunityPricingMethod?: (opp: OppRecord) => void
    /** The header has just rendered for record `id`: paint the held pricing method over it. */
    paintHeldPricingMethod?: (id: string) => void
    initOpportunityDealVersions?: (o: { opportunityId: string, seam: DealFormSeam, won?: boolean }) => void
    oppPatch?: (id: string, body: unknown) => Promise<{ ok: boolean, status?: number, data?: unknown }>
    dealFormSeam?: DealFormSeam
  }
}

// The registration shape both surfaces share. `detailLoaded` fires on the two
// paths the component itself can never reach - no container, and a mount that
// throws - which is Round 41 item K at the layer above the view.
// ── A NAVIGATION TOKEN, BECAUSE A RE-RENDER IS NOT A REMOUNT ─────────────
//
// Round 6 Phase 2, from a defect the live walk found. Navigating to a record
// the view is ALREADY showing calls this again, and root.render() re-renders
// the same component instance rather than mounting a new one. So every
// mount-shaped assumption silently stops holding:
//
//   - an effect with unchanged deps does not re-run, which left `is-loading`
//     on the view permanently
//   - useQuery sees no new observer, so it serves CACHED data and never
//     refetches - and the walk measured a contact still reading "Unqualified"
//     after it had been qualified
//
// The vanilla re-read the record on every load. This token is how a view can
// too: it changes on every navigation, including a repeat one, and a view that
// wants per-navigation behaviour depends on it. Views that do not are
// unchanged.
const navTokens = new Map<string, number>()

// ── P4: MOUNTING A LIST, WHICH IS NOT A DETAIL VIEW ──────────────────────
//
// `register` above owns a whole `#view-*` container and takes a record id.
// The Leads list is neither: it has no id, and it renders into the existing
// `#live-leads-rows` INSIDE a view whose page-head, Mine toggle and New lead
// button remain the shell's. So it mounts into that element rather than the
// view, and leaves everything around it alone.
//
// That is the deliberate narrow choice. Taking the whole `#view-leads`
// container would clear it on first render - createRoot does - and the toggle
// and the New lead button would go with it, which is the exact fault recorded
// against the first React approval view.
function mountList(containerId: string, render: (navToken: number) => React.ReactElement) {
  return function (): void {
    const container = document.getElementById(containerId)
    if (!container) return
    const navToken = (navTokens.get(containerId) ?? 0) + 1
    navTokens.set(containerId, navToken)
    let root = roots.get(containerId)
    if (!root) { root = createRoot(container); roots.set(containerId, root) }
    root.render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <ShellProvider services={shellServices}>{render(navToken)}</ShellProvider>
        </QueryClientProvider>
      </StrictMode>,
    )
  }
}

function register(view: string, render: (id: string, navToken: number) => React.ReactElement) {
  return function (id: string): void {
    try {
      const container = document.getElementById(`view-${view}`)
      if (!container) { shellServices.detailLoaded(view); return }
      const navToken = (navTokens.get(view) ?? 0) + 1
      navTokens.set(view, navToken)
      let root = roots.get(view)
      if (!root) { root = createRoot(container); roots.set(view, root) }
      root.render(
        <StrictMode>
          <QueryClientProvider client={queryClient}>
            <ShellProvider services={shellServices}>{render(id, navToken)}</ShellProvider>
          </QueryClientProvider>
        </StrictMode>,
      )
    } catch (err) {
      shellServices.detailLoaded(view)
      throw err
    }
  }
}

// R7: published FIRST, because app.js's own formatters delegate to these and
// app.js parses immediately after this bundle.
window.tmsFormatDate = fmtDate
window.tmsFormatTimestamp = fmtTimestamp
// DEAL RADAR Phase 2: published first for the same reason. app.js has no
// fallback for these, deliberately: a fallback would be the second sort.
window.tmsAssessSeries = assessSeries
window.tmsLensRollupAt = lensRollupAt
window.tmsRadar = radar

// THE SEAM'S SHAPE IS THE VANILLA'S, not this tree's. `loadContactsData`
// reads `{ ok, data }` from its own `api()` and branches on `ok`; handing it
// a bare array would make the error branch unreachable, which is the shape
// Architecture 8 names - a path that is correct for every caller it has until
// a new one arrives.
window.tmsContacts = async (opts) => {
  try {
    const data = await fetchContacts(queryClient, shellServices.api, opts ?? {})
    return { ok: true, data }
  } catch {
    return { ok: false, data: null }
  }
}

// TERM_PRICING Phase 3. A whole-view mount like the detail views, with no
// record id: the container is empty in index.html, so createRoot clears
// nothing of the shell's.
const loadTermPricingView = register('term-pricing',
  (_id, navToken) => <TermPricingView navToken={navToken} />)
window.loadTermPricing = () => loadTermPricingView('')

window.loadApprovalPage = register(APPROVAL_VIEW,
  (id, navToken) => <ApprovalView oppId={id} navToken={navToken} />)
window.loadAccountDetail = register(ACCOUNT_VIEW,
  (id, navToken) => <AccountView accountId={id} navToken={navToken} />)
// ── THE CONTACT VIEW, Round 6 Phase 2 ────────────────────────────────────
//
// A whole-view migration like the two above, so createRoot owns
// #view-contact-detail and clears the static markup on first render.
// P4: the Leads list. app.js's renderLeadsCards() delegates here.
window.mountLeadsList = mountList('live-leads-rows',
  (navToken) => <LeadsList navToken={navToken} />)

// P5: the New Lead batch grid, inside the shell's own modal.
window.mountNewLeadGrid = mountList('new-lead-grid-mount',
  (navToken) => <NewLeadGrid
    // R2: the token mountList already increments per open. The grid resets
    // its scroll and its result message from it.
    resetKey={navToken}
    onDirtyChange={(d) => {
      const w = window as unknown as { setNewLeadDirty?: (d: boolean) => void }
      w.setNewLeadDirty?.(d)
    }}
    onDone={(created) => {
    // The list is the shell's to refresh; the grid does not know about it.
    const w = window as unknown as {
      renderLeadsCardsAfterCreate?: () => void
      closeNewLeadModal?: () => void
    }
    w.renderLeadsCardsAfterCreate?.()
    // R2: ON SAVE THE MODAL CLOSES AND RETURNS TO THE LIST. It used to stay
    // open reporting "N leads created", so the person had to dismiss a
    // dialogue to see the thing they had just made.
    //
    // ONLY WHEN SOMETHING WAS CREATED. A save where every row was refused
    // leaves the grid open with those rows still in it, which is the
    // partial-failure behaviour the grid was built for - closing then would
    // discard work the server rejected.
    if (created > 0) w.closeNewLeadModal?.()
  }} />)

window.loadContactDetail = register(CONTACT_VIEW,
  (id, navToken) => <ContactView contactId={id} navToken={navToken} />)

// ── THE TEST BED VIEW, Round 7 Phase 2e ──────────────────────────────────
//
// A whole-view migration like the three above, so createRoot owns
// #view-test-bed-detail and clears the static markup on first render.
//
// THE ARRIVAL FLAG IS THE navToken, not a second boolean. The vanilla kept
// `tbFreshNavigation`, set only by navigate() because twelve of its thirteen
// load call sites were saves. After the swap the host reloads ITSELF, so this
// registration is reached only by a real navigation and the token that
// increments here is exactly the signal the flag carried.
window.loadTestBedDetail = register(TESTBED_VIEW,
  (id, navToken) => <TestBedView testBedId={id} navToken={navToken} />)

// ── THE COMMERCIALS PANEL ────────────────────────────────────────────────
//
// `app.js` calls `window.initOpportunityDealPanel?.(opp)` during the record
// load, exactly as it called the vanilla's. Everything else about the shell is
// unchanged: the tab mechanics, the freeze banner, `oppPatch`, the revision
// handshake and `openDiscardConfirm` all stay where they are.
//
// THE VANILLA MARKUP IS HIDDEN, NOT DELETED, and that is what makes the revert
// one line. Restoring the `opportunity-deal.js` script tag re-assigns
// `window.initOpportunityDealPanel` AFTER this module has run - modules
// execute before classic-script assignment order matters here only because the
// vanilla is a module too, and index.html loads it after the bundle - so the
// vanilla's assignment wins, this mount never runs, and the static markup is
// never hidden. Nothing else has to be undone.
const DEAL_CONTAINER = 'deal-form-root'
const VANILLA_FORM = 'deal-form-vanilla'
let dealRoot: Root | null = null
let dealOppId: string | null = null

window.initOpportunityDealPanel = function (opp: OppRecord): void {
  const container = document.getElementById(DEAL_CONTAINER)
  if (!container) return
  document.getElementById(VANILLA_FORM)?.classList.add('hidden')

  const payload = opp.payload ?? {}
  // The version machinery is HANDED the seam rather than reaching for it, and
  // it is handed it once the panel has one - which is after the first render,
  // not before it.
  const onSeamReady = (seam: DealFormSeam) => {
    // PUBLISHED UNDER THE SAME NAME THE VANILLA USED. The version machinery is
    // handed the seam and does not read this, but the ruled interface is what
    // makes the two forms interchangeable, and one probe covers both only if
    // the object is reachable by the same name under each.
    window.dealFormSeam = seam
    // TQ_RESTORE G1: the form's unsaved edits on the shell's one leave guard,
    // asked through the seam at the moment of leaving. A new record's panel
    // registers under the same name and so replaces the last one's.
    // TIDY_1 PM3: with its discard, so a method switch that hides this tab can
    // really throw its edits away once the person accepts the dialogue.
    shellServices.registerDirtySource('commercials', () => seam.hasUnsavedChanges(), () => seam.discardUnsaved())
    window.initOpportunityDealVersions?.({ opportunityId: opp.id, seam, won: opp.status === WON_STAGE })
  }

  // B1: a refusal message is about the record it was refused on. The panel is
  // re-rendered rather than remounted per record, so the new record clears it.
  if (dealOppId !== opp.id) {
    const fb = document.getElementById('deal-feedback')
    if (fb) { fb.textContent = ''; fb.className = '' }
    dealOppId = opp.id
  }
  if (!dealRoot) dealRoot = createRoot(container)
  // ── KEYED BY RECORD. TQ_RESTORE X1 (John, 2026-11-25) ──────────────────
  //
  // ONE root is re-rendered for every record load, and the panel seeds its
  // values, its baseline and its seam ONCE (`useState(initialValues)`, the
  // seam's `useRef`). Unkeyed, record B opened after record A showed A's
  // values unmarked, Save changes wrote A's values for every key nobody
  // touched onto B, and the version path's save went to RECORD A (measured
  // from the click by scripts/tq-restore/p0-cross-record.mjs; the tests are
  // deal-panel-per-record.test.tsx). The key remounts the panel for a NEW
  // record only: a reload of the record already on screen keeps the same key,
  // so it re-renders and keeps typed edits, as before.
  dealRoot.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ShellProvider services={shellServices}>
          <DealPanel
            key={opp.id}
            initialValues={valuesFromPayload(payload)}
            initialUi={uiFromPayload(payload)}
            testBedCost={opp.opportunity_details?.test_bed_cost ?? 0}
            onSeamReady={onSeamReady}
            onPersist={async (p) => {
              // `oppPatch` keeps owning the route, the expected_revision, the
              // 409 retry and the revision adoption. A refusal REJECTS, because
              // freezeCurrentState must be able to refuse the version.
              // R-CF2: the shared rule, refused before the write with the
              // server's own sentence. The server checks again.
              // FROZEN_FIGURES R-FF4: a Closed Won deal's pricing is the won
              // version's. The shared rule, refused before the write with the
              // server's own sentence, which #deal-feedback shows (B1's path).
              const won = closedWonPricingRefusal(opp.status, payload, { ...payload, ...p })
              if (won) throw new Error(won)
              const refusal = validateFactoringTermAgainstDuration(payload, { ...payload, ...p })
              if (refusal) throw new Error(refusal)
              const r = await saveDeal(opp.id, p, window.oppPatch!)
              if (!r.ok) throw new Error(
                (r.data as { error?: string } | undefined)?.error ?? 'The pricing could not be saved.')
            }}
            currentVersionRejection={() => null}
            refreshVersionActions={() => {}} />
        </ShellProvider>
      </QueryClientProvider>
    </StrictMode>,
  )
}

// ── THE VERSION CARD ─────────────────────────────────────────────────────
//
// Round 4 Phase 2. The form's init hands this its seam, exactly as it handed
// the vanilla card one, so the ENTRY IS UNCHANGED and the card consumes
// whichever seam arrives.
//
// THE CARD GETS ITS OWN LOAD-ORDER REVERT, independent of the form's. The
// vanilla card's markup is hidden rather than deleted and its script tag sits
// commented in place: restoring that one line re-registers
// `initOpportunityDealVersions` after this module has run, so the vanilla wins,
// this mount never fires, and nothing hides the markup. Reverting the card does
// not revert the form, and reverting the form does not revert the card.
// ── THE REFERENCE PANEL. Round 5, Phase 2 ───────────────────────────────
//
// Idempotent for one opportunity, the Round 4 shape: app.js calls this on
// every loadOpportunityDetail, and a save triggers one. Round 4 measured that
// a trailing CLEAR is what loses typed text rather than the re-render itself,
// but the rows here hold drafts, so an unnecessary remount is a worse risk on
// this surface than it was there, not a better one.
const REF_CONTAINER = 'ref-root'

let refRoot: Root | null = null
let refOppId: string | null = null
let refReload: (() => void) | null = null

window.initOpportunityReferencePanel = function (opp: OppRecord): void {
  const container = document.getElementById(REF_CONTAINER)
  if (!container) return
  // The `#ref-vanilla` block this used to hide was REMOVED in the hygiene
  // round, 2026-09-21. Hiding markup that no longer exists is a no-op that
  // reads as a live coupling.
  reconcileStatusLoad(opp.id, opp.status, opp.freshness_at, opp.latest_revision_number)
  if (refRoot && refOppId === opp.id) { refReload?.(); return }
  refOppId = opp.id
  if (!refRoot) refRoot = createRoot(container)
  refRoot.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ShellProvider services={shellServices}>
          <ReferenceHost opp={opp} registerReload={(fn) => { refReload = fn }} />
        </ShellProvider>
      </QueryClientProvider>
    </StrictMode>,
  )
}

// ── THE TERM QUOTE TAB AND THE PRICING METHOD (TERM_QUOTES V1 to V6) ──────
//
// Called by app.js on every loadOpportunityDetail, like the panels above. The
// host is KEYED ON THE RECORD ALONE, so a new record remounts it and the form
// can never show one record's quote on another. SUPERSEDED, left visible: it
// was keyed on the record AND its latest revision, which remounted the tab on
// every reload that moved the revision and discarded unsaved edits (the click
// probe's K8). The host now takes a newly saved quote itself, and only when
// the screen holds no unsaved edit.
const TERM_CONTAINER = 'term-quote-root'
let termRoot: Root | null = null
let termNav = 0
const termApi = (m: string, p: string, b?: unknown) => window.api!(m, p, b) as Promise<{ ok: boolean, status?: number, data?: unknown }>
const termPatch = (id: string, body: unknown) => window.oppPatch!(id, body)
const termReload = (id: string) => () => { void window.loadOpportunityDetail?.(id) }

window.initOpportunityTermQuote = function (opp: OppRecord): void {
  const container = document.getElementById(TERM_CONTAINER)
  if (!container) return
  if (!termRoot) termRoot = createRoot(container)
  termNav++
  // THE ONE WRITER OF THE HELD STATUS (John's K12 ruling, 2026-11-30): the
  // shell's load, before either reader renders from it. The Reference panel's
  // init repeats it with the same record, which agrees and changes nothing.
  reconcileStatusLoad(opp.id, opp.status, opp.freshness_at, opp.latest_revision_number)
  const rec = opp as unknown as TermOpp
  termRoot.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ShellProvider services={shellServices}>
          <TermQuoteHost key={rec.id} opp={rec} api={termApi} patch={termPatch}
            reload={termReload(rec.id)} navToken={termNav} />
        </ShellProvider>
      </QueryClientProvider>
    </StrictMode>,
  )
}

// ── TIDY_1 PM1 AND PM2 (John 2026-11-26) SUPERSEDE TERM_QUOTES V2 ─────────
//
// The method bar on both pricing tabs is gone: the one switch is on the
// Reference tab (ReferencePanel, Key Dates). What this init does now is PM2:
// show only the record's active pricing tab, through the one reader. app.js
// still calls it on every load, so the name is kept rather than a second
// call site added.
//
// AND THE LOAD IS RECONCILED AGAINST AN ACCEPTED WRITE FIRST (John's ruling on
// the switch finding, 2026-11-27; shownMethod.ts): a reload may not flip the
// tabs back to a method the record's own accepted write has left, and one that
// disagrees is reported rather than shown.
window.initOpportunityPricingMethod = function (opp: OppRecord): void {
  applyPricingTabs(document, reconcileLoad(opp.id,
    methodOfRecord(opp.payload as Record<string, unknown> | undefined), opp.latest_revision_number))
}
window.paintHeldPricingMethod = function (id: string): void { paintHeldMethod(document, id) }

const VERSION_CONTAINER = 'deal-version-root'
const VANILLA_CARD = 'deal-version-vanilla'
let versionRoot: Root | null = null
// ── INIT IS IDEMPOTENT FOR ONE OPPORTUNITY. Round 4, Phase 3 ─────────────
//
// app.js calls this on every loadOpportunityDetail, and a save triggers one,
// so the card was re-rendering for a record it was already showing. MEASURED:
// five init calls across six saves, and 37 on a page driven for a while.
//
// The vanilla's init is called just as often and does far less: it resets the
// range, wires once, and calls loadVersions(). It never rebuilds the reason
// box, which is why the vanilla cannot lose typed text. Matching that shape
// here means re-rendering the tree only when the RECORD changes, and
// refreshing an unchanged one through the feed the card already publishes.
let versionOppId: string | null = null
let versionWon = false
let versionReload: (() => void) | null = null

window.initOpportunityDealVersions = function (
  { opportunityId, seam, won = false }: { opportunityId: string, seam: DealFormSeam, won?: boolean },
): void {
  const container = document.getElementById(VERSION_CONTAINER)
  if (!container) return
  document.getElementById(VANILLA_CARD)?.classList.add('hidden')
  // Same record, already mounted: refresh through the published feed, which is
  // the vanilla's renderVersionList() and touches the list, not the controls.
  // W (TQ_RESTORE): unless the record has just been won or un-won, which
  // changes whether Restore is offered and so needs a render.
  if (versionRoot && versionOppId === opportunityId && versionWon === won) {
    // The vanilla's init calls loadVersions(), so an idempotent init has to
    // refetch too or the list goes stale after a change made elsewhere.
    versionReload?.()
    return
  }
  versionOppId = opportunityId
  versionWon = won
  if (!versionRoot) versionRoot = createRoot(container)
  versionRoot.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ShellProvider services={shellServices}>
          <VersionCardHost
            registerReload={(reload) => { versionReload = reload }}
            opportunityId={opportunityId}
            won={won}
            seam={seam as unknown as VersionSeam}
            api={(m, p, b) => window.api!(m, p, b) as Promise<{ ok: boolean, status?: number, data?: unknown }>} />
        </ShellProvider>
      </QueryClientProvider>
    </StrictMode>,
  )
}
