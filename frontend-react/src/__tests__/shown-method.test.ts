// ── TIDY_1 PM1 FIX: THE METHOD SHOWN IS THE ACCEPTED WRITE'S ──────────────
// (John's ruling on the switch finding, the TIDY_1 close, 2026-11-27)
//
// Derived from the ruling's four clauses, not from shownMethod.ts:
//   1. on an accepted write, the switch, the pricing tab and the header's
//      Pricing cell show the RETURNED method, from one source;
//   2. on a refused write nothing changes (no accept is ever called);
//   3. the later reload may not flip the display back, and a reload that
//      disagrees is REPORTED, not hidden;
//   4. (the leave guard is pricingSwitch.ts's, covered in tidy-1-view.test.tsx).
// The browser half is K10, K10b and K10c in scripts/probe-term-quote-tab-click.mjs.
import { describe, test, expect, beforeEach, vi } from 'vitest'
import {
  acceptMethod, paintHeldMethod, reconcileLoad, resetShownMethod, shownMethod, shownMethodReport,
  subscribeShownMethod,
} from '../reference/shownMethod'

const ID = 'opp-1'
const DOM = `
  <div id="opp-detail-tabs">
    <button data-opp-tab="reference" class="active">Reference</button>
    <button data-opp-tab="term">Term quote</button>
    <button data-opp-tab="commercial" hidden>Custom pricing</button>
  </div>
  <div id="opp-headline"><div class="ohl-figure" data-ohl="pricing"><span class="ohl-label">Pricing</span><span class="ohl-value">Term pricing</span></div></div>`
const shownTab = () => [...document.querySelectorAll<HTMLButtonElement>('#opp-detail-tabs [data-opp-tab="term"], #opp-detail-tabs [data-opp-tab="commercial"]')]
  .filter((b) => !b.hidden).map((b) => b.dataset.oppTab)
const headerCell = () => document.querySelector('#opp-headline [data-ohl="pricing"] .ohl-value')?.textContent

beforeEach(() => { document.body.innerHTML = DOM; resetShownMethod(); vi.restoreAllMocks() })

describe('clause 1: an accepted write is shown at once, on all three displays', () => {
  test('the switch value, the tab and the header cell follow the returned method', () => {
    const seen = vi.fn()
    const off = subscribeShownMethod(seen)
    acceptMethod(document, ID, 'commercials', 6)
    off()
    expect(shownMethod(ID, 'term_quote')).toBe('commercials')
    expect(shownTab()).toEqual(['commercial'])
    expect(headerCell()).toBe('Custom')
    expect(seen).toHaveBeenCalled()
  })
  test('another record is not affected by a held write', () => {
    acceptMethod(document, ID, 'commercials', 6)
    expect(shownMethod('opp-2', 'term_quote')).toBe('term_quote')
  })
})

describe('clause 3: the later reload', () => {
  test('a stale reload (an EARLIER revision, the old method) does not flip it back; it is logged, not shown as an error', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    acceptMethod(document, ID, 'commercials', 6)
    expect(reconcileLoad(ID, 'term_quote', 5)).toBe('commercials')
    expect(shownMethod(ID, 'term_quote')).toBe('commercials')
    expect(shownMethodReport(ID)).toBeNull()
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/stale load \(revision 5, Term pricing\).*revision 6 \(Custom\); not shown/))
  })
  test('a stale reload does not retire the held value either: a still-staler load after it cannot flip it', () => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    acceptMethod(document, ID, 'commercials', 6)
    reconcileLoad(ID, 'commercials', 4)
    expect(reconcileLoad(ID, 'term_quote', 5)).toBe('commercials')
  })
  test('a reload at the SAME revision that disagrees contradicts the write: REPORTED, and the accepted value stays', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    acceptMethod(document, ID, 'commercials', 6)
    expect(reconcileLoad(ID, 'term_quote', 6)).toBe('commercials')
    expect(shownMethod(ID, 'term_quote')).toBe('commercials')
    expect(shownMethodReport(ID)).toMatch(/reload showed Term pricing \(revision 6\), but the save returned Custom \(revision 6\)/)
    expect(warn).toHaveBeenCalled()
  })
  test('a reload with NO revision that disagrees is reported the same way', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    acceptMethod(document, ID, 'commercials', 6)
    expect(reconcileLoad(ID, 'term_quote', undefined)).toBe('commercials')
    expect(shownMethodReport(ID)).not.toBeNull()
  })
  test('a reload that agrees keeps the value with nothing reported, and is NOT retired to another reader', () => {
    acceptMethod(document, ID, 'commercials', 6)
    expect(reconcileLoad(ID, 'commercials', 6)).toBe('commercials')
    // The fallback a caller passes (here a stale panel record's method) is not
    // consulted once the record is held: K10b measured that fallback as a
    // second reader, a revision behind.
    expect(shownMethod(ID, 'term_quote')).toBe('commercials')
    expect(shownMethodReport(ID)).toBeNull()
  })
  test('a first load of a record sets it, so the store is the source before any write', () => {
    expect(reconcileLoad(ID, 'commercials', 3)).toBe('commercials')
    expect(shownMethod(ID, 'term_quote')).toBe('commercials')
    expect(reconcileLoad(ID, 'term_quote', 2)).toBe('commercials')
  })
  test('a reload at a LATER revision is a later write, and is shown as it is', () => {
    acceptMethod(document, ID, 'commercials', 6)
    expect(reconcileLoad(ID, 'term_quote', 7)).toBe('term_quote')
    expect(shownMethodReport(ID)).toBeNull()
  })
  test('the header, re-rendered from a stale load, is painted back to the held value', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    acceptMethod(document, ID, 'commercials', 6)
    document.querySelector('#opp-headline .ohl-value')!.textContent = 'Term pricing'
    paintHeldMethod(document, ID)
    expect(headerCell()).toBe('Custom')
  })
  test('a second accepted write replaces the first and clears its report', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    acceptMethod(document, ID, 'commercials', 6)
    reconcileLoad(ID, 'term_quote', 6)
    expect(shownMethodReport(ID)).not.toBeNull()
    acceptMethod(document, ID, 'term_quote', 7)
    expect(shownMethod(ID, 'commercials')).toBe('term_quote')
    expect(shownMethodReport(ID)).toBeNull()
    expect(shownTab()).toEqual(['term'])
    expect(headerCell()).toBe('Term pricing')
  })
})

describe('clause 2: nothing accepted, nothing changes', () => {
  test('with no write accepted, the loaded value is shown and the displays are untouched by a load', () => {
    expect(reconcileLoad(ID, 'term_quote', 5)).toBe('term_quote')
    expect(shownMethod(ID, 'term_quote')).toBe('term_quote')
    expect(shownMethodReport(ID)).toBeNull()
    expect(headerCell()).toBe('Term pricing')
  })
})
