// ── THE COUNTRY LIST AND ITS REGIONS (TIDY_1 CR1, CR2; John 2026-11-26) ───
//
// One module for both Country fields on the Opportunity Reference tab
// (`country` and `commCountry`) and the route that refuses an unlisted one, so
// the screen and the server cannot disagree about what "listed" means
// (Verification 20). Pure apart from `readCountryRegions`, which takes the
// database client it is handed. Served to the browser at /lib.
//
// The rows live in `public.country_regions` (migration 20261126000003): one per
// country, unique case-insensitively, region one of the five below.

/** The five regions. The table's check constraint holds the same five. */
export const REGIONS = Object.freeze(['Americas', 'Europe & UK', 'Middle East', 'APAC', 'Africa'])

import { typeAheadOrder, foldName } from './type-ahead.js'

const fold = foldName

/** The row for a name, matched ignoring case and accents (CR1a), or null. */
export function findCountry(list, name) {
  const want = fold(name)
  if (!want) return null
  return (list ?? []).find((r) => fold(r.country) === want) ?? null
}

/** CR1: only a country from the list can be saved. A blank is a clear, not a country. */
export function isListedCountry(list, name) {
  return !!findCountry(list, name)
}

/** CR2: the region a country sets, or null for an unlisted one. */
export function regionOfCountry(list, name) {
  return findCountry(list, name)?.region ?? null
}

/**
 * CR1's type-to-filter order: names STARTING with the typed letters first,
 * then names CONTAINING them, each alphabetical. A blank query is the whole
 * list, alphabetical.
 */
export function matchCountries(list, query) {
  return typeAheadOrder(list, query, (r) => r.country)
}

/**
 * CR1a (John 2026-11-26): every stored country is an exact LISTED name. A
 * listed country sent in another case or without its accents is rewritten to
 * the table's spelling; an unlisted one is left for the refusal to name, a
 * blank stays a clear, and a write without a country key gains none. Returns
 * a new object; the one it is given is not changed.
 */
export function withListedSpelling(list, payload) {
  const out = { ...(payload ?? {}) }
  for (const key of Object.keys(COUNTRY_REGION_PAIRS)) {
    if (!(key in out) || typeof out[key] !== 'string') continue
    const row = findCountry(list, out[key])
    if (row) out[key] = row.country
  }
  return out
}

/** How a stored value not in the list reads, until somebody chooses (CR1). */
export const customCountryText = (stored) => `custom: ${stored}`

/** The payload keys that hold a country, each with the Region key it sets (CR2). */
export const COUNTRY_REGION_PAIRS = Object.freeze({ country: 'region', commCountry: 'commRegion' })

/**
 * The whole table, paged so a list past PostgREST's 1,000-row cap is still
 * read whole. Throws the database's own error rather than returning a short
 * list, which would make a listed country read as unlisted.
 */
export async function readCountryRegions(db) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from('country_regions')
      .select('country, region').order('country', { ascending: true }).range(from, from + 999)
    if (error) throw new Error(`country_regions: ${error.message}`)
    out.push(...(data ?? []))
    if ((data ?? []).length < 1000) break
  }
  return out
}

/**
 * The PATCH route's refusal for an unlisted country, or null. Only the keys
 * the write carries are asked about, so a stored custom value already on the
 * record is never refused by an unrelated save; a blank clears the field.
 */
export function unlistedCountryRefusal(list, payload) {
  for (const key of Object.keys(COUNTRY_REGION_PAIRS)) {
    if (!(key in (payload ?? {}))) continue
    const v = payload[key]
    if (v === null || v === undefined || String(v).trim() === '') continue
    if (typeof v !== 'string' || !isListedCountry(list, v)) {
      return `${key} must be a country from the country list; ${JSON.stringify(v)} is not in it`
    }
  }
  return null
}
