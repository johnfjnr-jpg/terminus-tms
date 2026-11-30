// ── TYPE-TO-FILTER ORDER (TIDY_1 CR1; John 2026-11-26) ────────────────────
//
// Names STARTING with the typed letters first, then names CONTAINING them,
// each alphabetical; case and surrounding space do not matter. A blank query
// is the whole list, alphabetical. One rule for every combobox, so the
// Country list and any later one filter the same way. Pure; served at /lib.
//
// CR1a (John 2026-11-26): ACCENTS do not matter either, so "cote" finds
// Côte d'Ivoire and "curacao" finds Curaçao. Canonical decomposition splits
// a letter from its marks and the marks are dropped; a letter with no
// decomposition (ø, ß) is left as it is. The same fold is the server's
// listed-country check (country-regions.js), so the two cannot disagree.
export const foldName = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase()
const fold = foldName

export function typeAheadOrder(items, query, nameOf = (x) => x) {
  const q = fold(query)
  const rows = [...(items ?? [])].sort((a, b) => String(nameOf(a)).localeCompare(String(nameOf(b)), 'en'))
  if (!q) return rows
  const starts = rows.filter((r) => fold(nameOf(r)).startsWith(q))
  const contains = rows.filter((r) => !fold(nameOf(r)).startsWith(q) && fold(nameOf(r)).includes(q))
  return [...starts, ...contains]
}

/** Whether a name matched at its start (the first group) rather than inside it. */
export const startsWithQuery = (name, query) => fold(name).startsWith(fold(query))
