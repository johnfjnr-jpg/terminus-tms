// ── CONTRACT DURATION'S CHOICES (TIDY_1 CT; John 2026-11-26) ──────────────
//
// On a term-priced deal Contract Duration is a dropdown of the TERMS setting,
// "<n> years (<m> months)"; on a Custom-priced deal it is any number of months.
// A term-priced duration not in TERMS reads "custom: <m> months" until somebody
// chooses one (artboard 3 D). Pure. Served to the browser at /lib.

/** One TERMS entry as a person reads it. TERMS are whole years today; a term that is not reads in months. */
export function termLabel(months) {
  const m = Number(months)
  if (!Number.isInteger(m) || m <= 0) return `${months} months`
  if (m % 12 !== 0) return `${m} months`
  const y = m / 12
  return `${y} ${y === 1 ? 'year' : 'years'} (${m} months)`
}

/** Is this stored duration one of the offered terms? */
export function isOfferedTerm(terms, stored) {
  if (stored === null || stored === undefined || stored === '') return false
  return (terms ?? []).map(Number).includes(Number(stored))
}

/** How a duration not in TERMS reads on a term-priced deal. */
export const customTermText = (stored) => `custom: ${stored} months`

/**
 * The dropdown's choices, as { id, name } with the months as the id. A stored
 * value not in TERMS is APPENDED as its own entry, so the screen says what the
 * record holds and nothing rewrites it until somebody chooses (CT, artboard 3 D).
 */
export function durationOptions(terms, stored) {
  const list = (terms ?? []).map((m) => ({ id: String(m), name: termLabel(m) }))
  const s = stored === null || stored === undefined ? '' : String(stored)
  if (s !== '' && !isOfferedTerm(terms, s)) list.push({ id: s, name: customTermText(s) })
  return list
}
