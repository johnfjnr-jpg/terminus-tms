// ── TIDY_1 PM2 (John 2026-11-26): ONLY THE ACTIVE PRICING TAB IS SHOWN ────
//
// Term pricing shows the Term quote tab; Custom shows the Commercials tab,
// labelled "Custom pricing". A DISPLAY change (Architecture 6): the tab keys
// (`term`, `commercial`), the method values and the version kinds are
// unchanged. Applied by the bundle on every Opportunity load, through the one
// reader of the method, so the vanilla never decides what an absent method
// means (Verification 20).
//
// A hidden tab that was OPEN hands the selection to Reference, where the
// switch lives, so the screen never shows a pane whose tab is not there.
import { pricingMethodOf, PRICING_TAB_LABELS } from '../../../src/lib/pricing-method.js'

type Method = 'term_quote' | 'commercials'
const KEY: Record<Method, string> = { term_quote: 'term', commercials: 'commercial' }

export function applyPricingTabs(doc: Document, method: Method): void {
  for (const m of ['term_quote', 'commercials'] as const) {
    const btn = doc.querySelector<HTMLButtonElement>(`#opp-detail-tabs [data-opp-tab="${KEY[m]}"], [data-opp-tab="${KEY[m]}"]`)
    if (!btn) continue
    btn.textContent = PRICING_TAB_LABELS[m]
    const shown = m === method
    btn.hidden = !shown
    if (!shown && btn.classList.contains('active')) {
      (window as unknown as { switchOppTab?: (k: string) => void }).switchOppTab?.('reference')
    }
  }
}

/** The record's method, through the one reader, for the bundle's init. */
export const methodOfRecord = (payload: Record<string, unknown> | undefined): Method =>
  pricingMethodOf(payload ?? {}) as Method
