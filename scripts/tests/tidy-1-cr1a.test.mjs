// ── TIDY_1 CR1a: the country type-ahead ignores accents and case ───────────
// (John, 2026-11-26, on review of the view-build stop.)
//
// > CR1a The type-ahead matches ignoring accents and case ("cote" finds Côte
// > d'Ivoire, "curacao" finds Curaçao, "reunion" finds Réunion), on the screen
// > and in the server's listed-country check.
//
// And John's answer the same day: a server request naming a listed country
// without its accents is accepted and stored as the LISTED spelling, so every
// stored value is an exact listed name.
//
// Derived from the ruling, never from the code being changed. Each claim that
// something is accepted is paired with one that something is still refused
// (Verification 14). Fixture lists only.
//
// RED FIRST: the hook refuses a red suite, so every test is a todo until the
// build commit lifts its marker. Each test still RUNS.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripComments } from '../lib/strip-comments.mjs'

// Lifted in the build commit: the tests now run as plain tests.
const RED = {}
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const lib = (p) => import(join(ROOT, p))

const LIST = [
  { country: "Côte d'Ivoire", region: 'Africa' }, { country: 'Curaçao', region: 'Americas' },
  { country: 'Réunion', region: 'Africa' }, { country: 'Cuba', region: 'Americas' },
  { country: 'Costa Rica', region: 'Americas' }, { country: 'Iceland', region: 'Europe & UK' },
  { country: 'Åland Islands', region: 'Europe & UK' },
]
const names = (rows) => rows.map((r) => r.country)

test('CR1a: the three named examples, unaccented and lower case, each find their country first', RED, async () => {
  const { matchCountries } = await lib('src/lib/country-regions.js')
  assert.equal(matchCountries(LIST, 'cote')[0]?.country, "Côte d'Ivoire")
  assert.equal(matchCountries(LIST, 'curacao')[0]?.country, 'Curaçao')
  assert.equal(matchCountries(LIST, 'reunion')[0]?.country, 'Réunion')
})

test('CR1a: case and accents in the QUERY are ignored as well as in the name', RED, async () => {
  const { matchCountries } = await lib('src/lib/country-regions.js')
  assert.deepEqual(names(matchCountries(LIST, 'CURAÇAO')), ['Curaçao'])
  assert.deepEqual(names(matchCountries(LIST, 'Réun')), ['Réunion'])
  assert.deepEqual(names(matchCountries(LIST, 'aland')), ['Åland Islands'], 'a letter with a ring is folded too')
})

test('CR1a: the starts-first, then-contains order holds over folded names', RED, async () => {
  const { matchCountries } = await lib('src/lib/country-regions.js')
  // "cu" STARTS Cuba and Curaçao; it is INSIDE nothing else here.
  assert.deepEqual(names(matchCountries(LIST, 'cu')), ['Cuba', 'Curaçao'])
  // "ivoire" is inside Côte d'Ivoire only, so it is a contains match.
  assert.deepEqual(names(matchCountries(LIST, 'ivoire')), ["Côte d'Ivoire"])
  // "co" starts Costa Rica and Côte d'Ivoire, alphabetical by the listed name.
  assert.deepEqual(names(matchCountries(LIST, 'co')), ['Costa Rica', "Côte d'Ivoire"])
  // "cao" is inside Curaçao only once the cedilla is folded: a contains match
  // that needs the fold, so a starts-only fold would miss it.
  assert.deepEqual(names(matchCountries(LIST, 'cao')), ['Curaçao'])
})

test('CR1a: the screen\'s starts-with marker folds the same way', RED, async () => {
  const { startsWithQuery } = await lib('src/lib/type-ahead.js')
  assert.equal(startsWithQuery("Côte d'Ivoire", 'cote'), true)
  assert.equal(startsWithQuery('Curaçao', 'curac'), true)
  assert.equal(startsWithQuery('Curaçao', 'acao'), false, 'inside is not a start')
})

test('CR1a: the listed-country check ignores accents and case, and still refuses what is not listed', RED, async () => {
  const { isListedCountry, findCountry, unlistedCountryRefusal } = await lib('src/lib/country-regions.js')
  assert.equal(findCountry(LIST, "cote d'ivoire")?.country, "Côte d'Ivoire")
  assert.equal(isListedCountry(LIST, 'CURACAO'), true)
  assert.equal(unlistedCountryRefusal(LIST, { country: 'reunion', commCountry: "Cote d'Ivoire" }), null)
  assert.match(unlistedCountryRefusal(LIST, { country: 'Narnia' }) ?? '', /country must be a country from the country list/)
  assert.match(unlistedCountryRefusal(LIST, { commCountry: 'Curacoa' }) ?? '', /commCountry/, 'a misspelling is not an accent')
  assert.equal(isListedCountry(LIST, 'cote'), false, 'folding is not prefix matching: the whole name must match')
})

test('CR1a: a listed country sent without its accents is STORED as the listed spelling', RED, async () => {
  const { withListedSpelling } = await lib('src/lib/country-regions.js')
  assert.equal(typeof withListedSpelling, 'function')
  const sent = { country: "Cote d'Ivoire", commCountry: 'curacao', duration: 60 }
  const out = withListedSpelling(LIST, sent)
  assert.deepEqual(out, { country: "Côte d'Ivoire", commCountry: 'Curaçao', duration: 60 })
  assert.deepEqual(sent, { country: "Cote d'Ivoire", commCountry: 'curacao', duration: 60 }, 'the request body is not mutated')
  assert.deepEqual(withListedSpelling(LIST, { country: '' }), { country: '' }, 'a blank clear stays a clear')
  assert.deepEqual(withListedSpelling(LIST, { duration: 36 }), { duration: 36 }, 'a write without a country gains no country key')
  assert.deepEqual(withListedSpelling(LIST, { country: 'iceland' }), { country: 'Iceland' }, 'case alone is corrected the same way')
})

test('CR1a: the PATCH route stores the listed spelling (it calls the shared helper after the refusal)', RED, () => {
  const src = stripComments(readFileSync(join(ROOT, 'src/routes/opportunities.js'), 'utf8'), 'js')
  const refusal = src.indexOf('unlistedCountryRefusal(')
  const spelling = src.indexOf('withListedSpelling(')
  assert.ok(refusal > 0, 'the route still calls the shared refusal')
  assert.ok(spelling > refusal, 'and then rewrites the payload to the listed spelling')
})
