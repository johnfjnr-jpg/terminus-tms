// ── TIDY_1 PM3 (John 2026-11-26): A METHOD SWITCH OVER UNSAVED EDITS ──────
//
// Switching method HIDES one pricing tab (PM2). If THAT tab holds unsaved
// edits, the existing "Discard unsaved changes?" dialogue opens first; only
// on acceptance are the edits thrown away, through the tab's own discard, and
// the method written. Edits on any other surface do not ask: they are not on
// the tab being hidden, and nothing about them is lost.
//
// NOTHING SAVED IS DELETED. The write is `pricingMethod` alone, so the hidden
// tab's saved quote and its versions stay on the record and return when the
// method is switched back.
import type { ShellServices } from '../shell-services'

export type Method = 'term_quote' | 'commercials'

/** The leave-guard source each method's pricing tab registers under. */
export const SOURCE_OF: Record<Method, string> = { term_quote: 'term_quote', commercials: 'commercials' }

export function switchPricingMethod(
  shell: Pick<ShellServices, 'isSourceDirty' | 'discardSource' | 'confirmDiscard'>,
  from: Method, to: Method, write: (m: Method) => Promise<void>,
): void {
  if (to === from) return
  const hidden = SOURCE_OF[from]
  if (!shell.isSourceDirty(hidden)) { void write(to); return }
  shell.confirmDiscard(() => {
    shell.discardSource(hidden)
    void write(to)
  })
}
