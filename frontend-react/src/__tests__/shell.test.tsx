// ── THE SHELL SEAM ───────────────────────────────────────────────────────
//
// Brief Phase 3 item 2: loadApprovalPage registered, mounts into the existing
// container, detailLoaded fires on success AND on a failing fetch.
//
// Derived from the brief's Phase 2 points 4 and 5, not from main.tsx. The
// import of main.tsx is the thing under test rather than the source of the
// expectations: what is asserted is that ONE global appears, that it fills the
// container the vanilla shell already owns, and that the view always stops
// hiding its body.
import { describe, test, expect, beforeEach, vi, afterEach } from 'vitest'
import { act } from 'react'

const CONTAINER = 'view-opportunity-approval'
const loaded: string[] = []

// The shell's services, as the vanilla app.js provides them: implicit globals
// from a classic script. shell-services.ts reads exactly these.
function installShell(apiImpl: (m: string, p: string) => Promise<unknown>) {
  loaded.length = 0
  Object.assign(window, {
    api: apiImpl,
    navigate: () => {},
    detailLoaded: (v: string) => { loaded.push(v) },
    getOppLoadedRevision: () => null,
  })
}

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)) }) }

beforeEach(() => {
  document.body.innerHTML = `<div id="${CONTAINER}" class="wrap"></div>`
})
afterEach(() => { vi.resetModules() })

describe('the bundle registers exactly the loaders it declares', () => {
  // ── UPDATED, Round 2 Step C, and the distinction matters ──────────────
  //
  // This read `expect(added).toEqual(['loadApprovalPage'])` and failed when the
  // Account surface migrated. That is the assertion doing its job: the bundle
  // now registers TWO loaders because TWO surfaces are migrated, and the claim
  // it encodes genuinely changed BY INSTRUCTION.
  //
  // Distinct from the 49 field-row tests, which had to pass UNCHANGED through
  // the editor-slot refactor: that refactor was meant to move nothing, so a
  // failure there would have been a finding. Here the behaviour was deliberately
  // extended, and the test follows it.
  //
  // WHAT IS PRESERVED IS THE EXACTNESS. It is still a set equality, not a
  // "contains", so an accidental third global still fails it - and the revert
  // story is still readable off this line: one loader, one script tag.
  test('the loaders are registered after import, and NOTHING else is added', async () => {
    installShell(async () => ({ ok: true, data: null }))
    const before = new Set(Object.keys(window))
    await import('../main')
    expect(typeof window.loadApprovalPage).toBe('function')
    expect(typeof window.loadAccountDetail).toBe('function')
    expect(typeof window.initOpportunityDealPanel).toBe('function')
    expect(typeof window.initOpportunityDealVersions).toBe('function')
    expect(typeof window.initOpportunityReferencePanel).toBe('function')

    // ── UPDATED BY THE SWAP, Session F. The claim is unchanged and it is
    // the REVERT'S FOUNDATION: the bundle's whole global surface is this
    // list, so restoring one script tag is the whole of the undo.
    //
    // `initOpportunityDealPanel` joins it. `dealFormSeam` does NOT: it is
    // published when the panel has a seam, which is after a mount, not at
    // import - and asserting it here would quietly turn this into a test that
    // an import mounts something.
    const added = Object.keys(window).filter((k) => !before.has(k)).sort()
    // Round 4 Phase 2 added the version card's entry; Round 5 Phase 2 adds the
    // Reference panel's. The list is the REVERT'S FOUNDATION: the bundle's whole
    // global surface is these FIVE names, so each surface's revert stays one
    // script tag.
    //
    // The Reference panel adds exactly ONE name and no accessor. Its staff
    // pickers fetch /api/terminus-staff for themselves rather than reading
    // app.js's terminusStaffCache, which is a module-scope `let` a bundle
    // cannot reach anyway - Round 2's ruling, applied again.
    // Round 6 Phase 2 adds ONE name, loadContactDetail, and no accessor. The
    // Contact view fetches its own industries for the same reason - app.js's
    // industriesCache is a module-scope `let` no bundle can read.
    //
    // `contactReturnView` is NOT here, and deliberately: it is written by the
    // seam when a record loads, not at import. The shell asks for it through a
    // guarded accessor with a default, so a bundle that has never mounted a
    // Contact leaves the back button working.
    // Round 7 Phase 2e adds ONE name, loadTestBedDetail, and no accessor. The
    // Test Bed view fetches its own accounts and staff for the same reason -
    // accountsCache and terminusStaffCache are module-scope `let`s no bundle
    // can read.
    //
    // `takeTestBedLanding` is NOT here, and deliberately: it is published by
    // the SHELL, not by the bundle. The direction is the opposite of
    // `contactReturnView`, which the bundle writes and the shell reads.
    // P4 adds `mountLeadsList`, the Leads list's mount point. The name is
    // deliberately NOT `renderLeadsCards`: app.js declares a top-level function
    // of that name, and a top-level declaration in a classic script IS a window
    // property - app.js loads after this bundle, so it would overwrite the
    // registration and the delegation would call itself. Verification 41
    // records that exact collision costing a live walk.
    //
    // P5 adds `mountNewLeadGrid`, the New Lead batch grid's mount point.
    // Checked the same way before adding it here, because this list going
    // green is not the point - the collision is: a comment-stripped scan of
    // app.js finds NO top-level `function mountNewLeadGrid` and no assignment
    // to that name, only two reads. `renderLeadsCardsAfterCreate` travels the
    // other way - app.js publishes it and the grid calls it - so the bundle
    // does not register it and it is correctly absent below.
    // R7 adds TWO, deliberately and for a reason this guard should carry:
    // `app.js` is a classic script and cannot import, so the one date
    // formatter is published here rather than reimplemented there. Phase 0
    // measured three copies of a formatter claiming to agree with one already
    // drifted, which is what a second implementation costs.
    // THE PERF ROUND ADDS ONE, `tmsContacts`, and this guard refusing it is
    // the guard working: an enumeration that fails on an UNRECORDED instance
    // is Verification 19's own remedy, and adding a name here is a decision
    // somebody reads in a diff.
    //
    // It belongs on the seam for the same reason `tmsFormatDate` does, one
    // step further: that is a helper which must not have two
    // implementations, this is a REQUEST which must not be made twice.
    // Phase 0 measured a boot making it five times, four of them from
    // `loadContactsData` because `showApp` calls `navigate` four times. A
    // cache in the bundle that the shell cannot reach would have left the
    // vanilla's four in place.
    //
    // DEAL RADAR Phase 2 adds TWO, `tmsAssessSeries` and `tmsLensRollupAt`,
    // on the formatter's argument exactly: the lens rows and the radar must
    // read one roll-up, and app.js cannot import it. Phase 3 adds `tmsRadar`,
    // one namespace for the radar's pure rules, on the same argument.
    // TERM_QUOTES V1, V2 add TWO: the Term quote tab's entry and the pricing
    // method selector's, each called by app.js beside the Commercials panel's.
    // THE TIDY_1 PM1 FIX ADDS ONE, `paintHeldPricingMethod` (John's ruling on
    // the switch finding, 2026-11-27): the header is app.js's markup, rendered
    // AFTER the load's initOpportunityPricingMethod, so the one source of the
    // shown method (shownMethod.ts) is asked to paint the Pricing cell once
    // the header exists. Checked for the collision first: a comment-stripped
    // read of app.js finds no top-level declaration of the name, only the call.
    expect(added).toEqual([
      'initOpportunityDealPanel', 'initOpportunityDealVersions', 'initOpportunityPricingMethod',
      'initOpportunityReferencePanel', 'initOpportunityTermQuote', 'loadAccountDetail', 'loadApprovalPage',
      'loadContactDetail', 'loadTermPricing', 'loadTestBedDetail', 'mountLeadsList',
      'mountNewLeadGrid', 'paintHeldPricingMethod', 'tmsAssessSeries', 'tmsContacts', 'tmsFormatDate', 'tmsFormatTimestamp',
      'tmsLensRollupAt', 'tmsRadar'])
  })
})

describe('it mounts into the container the vanilla shell already owns', () => {
  test('a successful fetch renders the view into #view-opportunity-approval', async () => {
    installShell(async (_m, path) => {
      expect(path).toBe('/api/opportunities/opp-1/approval-page')
      return { ok: true, data: PAGE }
    })
    await import('../main')
    await act(async () => { window.loadApprovalPage!('opp-1') })
    await settle()

    const container = document.getElementById(CONTAINER)!
    expect(container.querySelector('[data-testid="approval-view"]')).not.toBeNull()
    expect(container.textContent).toContain('Back to the Opportunity')
    expect(container.textContent).toContain('1. The ask')
  })

  test('point 4: detailLoaded fires on the SUCCESS path', async () => {
    installShell(async () => ({ ok: true, data: PAGE }))
    await import('../main')
    await act(async () => { window.loadApprovalPage!('opp-1') })
    await settle()
    expect(loaded).toContain('opportunity-approval')
  })

  test('point 4 and 5: a FAILING fetch renders the server sentence and still fires detailLoaded', async () => {
    installShell(async () => ({ ok: false, status: 404, data: { error: 'opportunity not found' } }))
    await import('../main')
    await act(async () => { window.loadApprovalPage!('opp-1') })
    await settle()

    const container = document.getElementById(CONTAINER)!
    expect(container.querySelector('[data-testid="approval-error"]')?.textContent)
      .toBe('opportunity not found')
    expect(loaded).toContain('opportunity-approval')

    // The five blocks do NOT render stale content on failure.
    expect(container.querySelector('[data-testid="approval-view"]')).toBeNull()
    expect(container.textContent).not.toContain('1. The ask')
    // And the way back survives.
    expect(container.querySelector('#btn-back-from-approval')).not.toBeNull()
  })

  test('detailLoaded fires even when the container is missing entirely', async () => {
    installShell(async () => ({ ok: true, data: PAGE }))
    await import('../main')
    document.body.innerHTML = ''
    await act(async () => { window.loadApprovalPage!('opp-1') })
    await settle()
    expect(loaded).toContain('opportunity-approval')
  })
})

describe('point 3: the staleness sentence comes from the seam', () => {
  test('a higher held revision extends the subtitle', async () => {
    installShell(async () => ({ ok: true, data: PAGE }))
    window.getOppLoadedRevision = () => 99
    await import('../main')
    await act(async () => { window.loadApprovalPage!('opp-1') })
    await settle()
    const sub = document.getElementById('appr-subtitle')!.textContent!
    expect(sub).toContain('priced at revision 5')
    expect(sub).toContain('the record has since moved to revision 99, so reload before deciding')
  })

  test('and an equal one does not, so the sentence means something', async () => {
    installShell(async () => ({ ok: true, data: PAGE }))
    window.getOppLoadedRevision = () => 5
    await import('../main')
    await act(async () => { window.loadApprovalPage!('opp-1') })
    await settle()
    const sub = document.getElementById('appr-subtitle')!.textContent!
    expect(sub).toContain('priced at revision 5')
    expect(sub).not.toContain('has since moved')
  })
})

// A page produced the way the route produces one. Imported rather than typed
// out: Verification 47 again, and the shell test has no business inventing a
// response shape when the evaluator can produce one.
const { build, payload, version } = await import('./fixtures')
const PAGE = build({ payload: payload(), version: version(), baseline: null })

declare global {
  interface Window {
    api?: (m: string, p: string, b?: unknown) => Promise<unknown>
    navigate?: (v: string, id?: string) => void
    detailLoaded?: (v: string) => void
    getOppLoadedRevision?: () => number | null
    loadAccountDetail?: (id: string) => void
  }
}

// ─────────────────────────────────────────────────────────────────────────
// THE NAVIGATION TOKEN. Round 6 Phase 2b
// ─────────────────────────────────────────────────────────────────────────
//
// FOUND BY A SILENT INJECTION. The re-navigation family's calibration froze
// `navToken` in main.tsx and NOTHING failed, because every one of those tests
// passes the token in as a prop and none of them goes through register(). The
// silence named a claim that was true, relied on by three views, and asserted
// nowhere. Verification 51.
//
// The claim: each call of a registered loader gives its view a DIFFERENT token,
// including a repeat call for the same record - which is the whole point, since
// a repeat navigation is where the family bites.
describe('register gives every navigation its own token', () => {
  test('a repeat call for the SAME id still gets a new token', async () => {
    // ── WHAT TO MEASURE, corrected twice ─────────────────────────────────
    //
    // First written against detailLoaded, which fires on EVERY render because
    // its effect has no dependency array - so freezing the token changed
    // nothing and the injection came back silent a second time. The token's
    // only observable effect is the REFETCH, so that is what this counts.
    //
    // Verification 51 twice over on one claim: the first silence found that
    // nothing asserted the token at all, and the second found that the
    // assertion I wrote could not see it.
    const paths: string[] = []
    installShell(async (_m: string, p: string) => {
      paths.push(p)
      if (p.includes('/terminus-staff')) return { ok: true, data: [] }
      return { ok: true, data: { id: 'a-1', payload: { name: 'N' }, revision_number: 1 } }
    })
    await import('../main')
    if (!document.getElementById('view-account-detail')) {
      const d = document.createElement('div')
      d.id = 'view-account-detail'
      document.body.appendChild(d)
    }

    const fetches = () => paths.filter((p) => p.includes('/accounts/')).length
    window.loadAccountDetail?.('a-1')
    await settle(); await settle(); await settle()
    const afterFirst = fetches()
    expect(afterFirst, 'the first navigation never fetched').toBeGreaterThan(0)

    window.loadAccountDetail?.('a-1')
    await settle(); await settle(); await settle()
    expect(fetches(),
      'the second navigation to the same id fetched nothing, which means '
      + 'register handed out the same token and no view can tell one '
      + 'navigation from the next').toBeGreaterThan(afterFirst)
  })
})
