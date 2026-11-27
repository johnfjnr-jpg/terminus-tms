// ── TIDY_1 PM1 FIX: THE METHOD SHOWN IS THE ACCEPTED WRITE'S ──────────────
//
// John's ruling on the switch finding, the TIDY_1 close, 2026-11-27. The
// pricing method a person sees is the value the record's own ACCEPTED write
// returned (Architecture 13), not the value the last load happened to carry.
//
// THE FINDING IT FIXES. The switch, the pricing tab and the header's Pricing
// cell each read the LOADED payload, and the reload after a switch landed
// about 2.5s later than the write. For that window the switch was live and
// showed the method the record had just left, and its handler compared a click
// against that stale value, so a click straight back did nothing.
//
// ONE SOURCE FOR THREE DISPLAYS, AT ALL TIMES. This module holds the record's
// method and the revision it is true at. The accepted write sets it; the
// page's load (initOpportunityPricingMethod) reconciles into it by revision.
// `paint` writes the two vanilla-owned displays (the tab buttons and the
// header cell), and the Reference panel subscribes for the switch.
//
// It is NOT retired when a load agrees. A first build did that, and K10b
// measured the cost: the switch fell back to the Reference panel's own loaded
// record, which was still a revision behind, and showed Custom for 1.6s while
// the tab and the header showed Term pricing. A fallback reader is a second
// reader (Verification 20).
//
// THE LATER RELOAD MAY NOT FLIP THE DISPLAY BACK. By the load's revision
// against the one held:
//   - EARLIER: a load that started before the write (measured in K10b: the
//     reload after a first switch landing after a second switch was accepted).
//     It predates what is shown, so it is not shown; it is logged on the
//     console as stale. It does not disagree with the accepted value.
//   - THE SAME (or unknown): it must agree. One that disagrees contradicts the
//     write's own answer, so it is REPORTED in the switch's error line and on
//     the console, and the held value stays shown.
//   - LATER: a later write, shown as it is.
import { PRICING_METHOD_SHORT_LABELS } from '../../../src/lib/pricing-method.js'
import { applyPricingTabs } from '../term-quote/pricingTabs'

export type Method = 'term_quote' | 'commercials'

interface Known { id: string, method: Method, revision: number | null }

let known: Known | null = null
let report: { id: string, text: string } | null = null
let version = 0
const subs = new Set<() => void>()
const emit = () => { version++; for (const f of subs) f() }
const int = (v: unknown): number | null => (Number.isInteger(v) ? v as number : null)

export const subscribeShownMethod = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const shownMethodVersion = () => version

const label = (m: Method) => PRICING_METHOD_SHORT_LABELS[m] as string

/** What to show for record `id`. `loaded` is used only when nothing is held for it. */
export function shownMethod(id: string, loaded: Method): Method {
  return known && known.id === id ? known.method : loaded
}

/** A load that contradicted the held value for record `id`, or null. */
export function shownMethodReport(id: string): string | null {
  return report && report.id === id ? report.text : null
}

/** The two vanilla-owned displays: the pricing tab buttons and the header's Pricing cell. */
export function paintMethod(doc: Document, method: Method): void {
  applyPricingTabs(doc, method)
  const v = doc.querySelector<HTMLElement>('#opp-headline [data-ohl="pricing"] .ohl-value')
  if (v) { v.textContent = label(method); v.classList.remove('ohl-missing') }
}

/** The header has just been rendered from a load: paint the held value over it. */
export function paintHeldMethod(doc: Document, id: string): void {
  if (known && known.id === id) paintMethod(doc, known.method)
}

/** The record's write was ACCEPTED and returned `method` at `revision`. */
export function acceptMethod(doc: Document, id: string, method: Method, revision: unknown): void {
  known = { id, method, revision: int(revision) }
  report = null
  paintMethod(doc, method)
  emit()
}

/** A load of record `id` arrived carrying `loaded` at `revision`. Returns the method to show. */
export function reconcileLoad(id: string, loaded: Method, revision: unknown): Method {
  const rev = int(revision)
  if (!known || known.id !== id) {
    known = { id, method: loaded, revision: rev }; report = null; emit()
    return loaded
  }
  if (known.revision !== null && rev !== null && rev < known.revision) {
    if (loaded !== known.method) console.info(`[pricing-method] a stale load (revision ${rev}, ${label(loaded)}) arrived after revision ${known.revision} (${label(known.method)}); not shown`)
    return known.method
  }
  if (known.revision !== null && rev !== null && rev > known.revision) {
    known = { id, method: loaded, revision: rev }; report = null; emit()
    return loaded
  }
  if (loaded === known.method) {
    if (known.revision === null && rev !== null) known = { ...known, revision: rev }
    return loaded
  }
  const text = `The reload showed ${label(loaded)} (revision ${rev ?? 'unknown'}), but the save returned ${label(known.method)} (revision ${known.revision ?? 'unknown'}). This shows what the save returned.`
  report = { id, text }
  console.warn(`[pricing-method] ${text}`)
  emit()
  return known.method
}

/** Tests only: forget everything held. */
export function resetShownMethod(): void { known = null; report = null; emit() }
