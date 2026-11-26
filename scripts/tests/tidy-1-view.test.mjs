// ── TIDY_1 view rulings: PM1 to PM3, CT, HD, CR1, CR2 and migration D ─────
// (John, 2026-11-26; the approved mockup is prototypes/tidy-1-reference.html)
//
// Derived from the rulings, never from the code being changed. Each claim
// that something is ABSENT is paired with one that its subject EXISTS
// (Verification 14). Fixture lists only; the live table is not read here.
//
// RED FIRST: the hook refuses a red suite, so every test is a todo until the
// build commit lifts its marker. Each test still RUNS; a todo failure prints
// as todo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripComments, stripSql } from '../lib/strip-comments.mjs'

const RED = { todo: 'TIDY_1 view: red first, built in the build commit' }
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const maybe = (p) => (existsSync(join(ROOT, p)) ? readFileSync(join(ROOT, p), 'utf8') : '')
const js = (p) => stripComments(maybe(p), 'js')
const lib = (p) => import(join(ROOT, p))

const LIST = [
  { country: 'Singapore', region: 'APAC' }, { country: 'Iceland', region: 'Europe & UK' },
  { country: 'Sierra Leone', region: 'Africa' }, { country: 'Sint Maarten', region: 'Americas' },
  { country: 'Russia', region: 'Europe & UK' }, { country: 'Tunisia', region: 'Africa' },
]
const TERMS = [12, 24, 36, 48, 60, 72, 84, 96, 108, 120]

// ── CR1: the type-to-filter order, and only a listed country ─────────────

test('CR1: names starting with the typed letters come first, then names containing them', RED, async () => {
  const { matchCountries } = await lib('src/lib/country-regions.js')
  assert.deepEqual(matchCountries(LIST, 'Si').map((r) => r.country),
    ['Sierra Leone', 'Singapore', 'Sint Maarten', 'Russia', 'Tunisia'])
  assert.deepEqual(matchCountries(LIST, 'sI').map((r) => r.country).slice(0, 3),
    ['Sierra Leone', 'Singapore', 'Sint Maarten'], 'case does not matter')
  assert.equal(matchCountries(LIST, '').length, LIST.length, 'a blank query is the whole list')
  assert.deepEqual(matchCountries(LIST, 'zz'), [], 'and a query nothing matches is empty, not the whole list')
})

test('CR1: a listed country is found case-insensitively; a blank or a misspelling is not listed', RED, async () => {
  const { isListedCountry, findCountry } = await lib('src/lib/country-regions.js')
  assert.equal(isListedCountry(LIST, 'singapore'), true)
  assert.equal(findCountry(LIST, ' Iceland ').country, 'Iceland')
  assert.equal(isListedCountry(LIST, 'Singaore'), false)
  assert.equal(isListedCountry(LIST, ''), false)
})

test('CR1: the PATCH refusal names an unlisted country on either key, and passes a listed one, a clear and an absent key', RED, async () => {
  const { unlistedCountryRefusal } = await lib('src/lib/country-regions.js')
  assert.match(unlistedCountryRefusal(LIST, { country: 'Singaore' }) ?? '', /country must be a country from the country list/)
  assert.match(unlistedCountryRefusal(LIST, { commCountry: 'Narnia' }) ?? '', /commCountry/)
  assert.equal(unlistedCountryRefusal(LIST, { country: 'Singapore', commCountry: 'iceland' }), null)
  assert.equal(unlistedCountryRefusal(LIST, { country: '' }), null, 'a blank clears the field')
  assert.equal(unlistedCountryRefusal(LIST, { duration: 60 }), null, 'a write without a country is not asked')
})

test('CR1: PATCH /opportunities/:id reads the table and refuses with that function', RED, () => {
  const src = js('src/routes/opportunities.js')
  assert.ok(src.includes('unlistedCountryRefusal('), 'the route calls the shared refusal')
  assert.ok(src.includes('readCountryRegions('), 'and reads the list it refuses against')
})

test('CR1: GET /api/country-regions serves the list, registered on the authenticated app', RED, () => {
  const route = js('src/routes/country-regions.js')
  assert.ok(route.includes("app.get('/country-regions'"), 'the route exists')
  assert.ok(route.includes('readCountryRegions('), 'through the one reader')
  assert.ok(js('src/server.js').includes('countryRegionsRoutes'), 'and the server registers it')
})

// ── CR2: a Country sets its Region ───────────────────────────────────────

test('CR2: each Country key names the Region key it sets, and a listed country gives its region', RED, async () => {
  const { COUNTRY_REGION_PAIRS, regionOfCountry } = await lib('src/lib/country-regions.js')
  assert.deepEqual({ ...COUNTRY_REGION_PAIRS }, { country: 'region', commCountry: 'commRegion' })
  assert.equal(regionOfCountry(LIST, 'Iceland'), 'Europe & UK')
  assert.equal(regionOfCountry(LIST, 'Singaore'), null)
})

// ── CT: Contract Duration's choices ──────────────────────────────────────

test('CT: a TERMS entry reads "<n> years (<m> months)", one year singular', RED, async () => {
  const { termLabel } = await lib('src/lib/contract-duration.js')
  assert.equal(termLabel(12), '1 year (12 months)')
  assert.equal(termLabel(60), '5 years (60 months)')
  assert.equal(termLabel(120), '10 years (120 months)')
})

test('CT: the dropdown offers TERMS, and a stored duration not in TERMS is kept as "custom: <m> months"', RED, async () => {
  const { durationOptions, isOfferedTerm } = await lib('src/lib/contract-duration.js')
  const plain = durationOptions(TERMS, '60')
  assert.equal(plain.length, TERMS.length)
  assert.deepEqual(plain[4], { id: '60', name: '5 years (60 months)' })
  const odd = durationOptions(TERMS, '30')
  assert.equal(odd.length, TERMS.length + 1)
  assert.deepEqual(odd.at(-1), { id: '30', name: 'custom: 30 months' })
  assert.equal(isOfferedTerm(TERMS, 30), false)
  assert.equal(isOfferedTerm(TERMS, '36'), true)
})

// ── PM1, PM2, HD: the labels ─────────────────────────────────────────────

test('PM1, PM2, HD: the switch and header say Term pricing or Custom; the tab says Custom pricing; the internal names are unchanged', RED, async () => {
  const m = await lib('src/lib/pricing-method.js')
  assert.deepEqual({ ...m.PRICING_METHOD_SHORT_LABELS }, { term_quote: 'Term pricing', commercials: 'Custom' })
  assert.deepEqual({ ...m.PRICING_TAB_LABELS }, { term_quote: 'Term quote', commercials: 'Custom pricing' })
  assert.equal(m.pricingLabelOf({ pricingMethod: 'term_quote' }), 'Term pricing')
  assert.equal(m.pricingLabelOf({}), 'Custom', 'an absent method is Commercials, through the one reader')
  assert.deepEqual([...m.PRICING_METHODS], ['term_quote', 'commercials'])
  assert.equal(m.PRICING_METHOD_LABELS.commercials, 'Commercials', 'PM3: the approval page block is unchanged')
})

test('HD: the detail route sends the Pricing figure, and the header prints it as the eighth figure', RED, () => {
  assert.ok(js('src/routes/opportunities.js').includes('pricing_label: pricingLabelOf('), 'the server composes it')
  const app = js('frontend/app.js')
  const head = app.slice(app.indexOf('function renderOppHeadline('), app.indexOf('function renderOppCards('))
  assert.ok(head.includes("oppHeadlineFigure('Working version'"), 'the seventh figure is there')
  assert.ok(head.includes("oppHeadlineFigure('Pricing', opp.pricing_label"), 'and Pricing follows it')
  assert.ok(head.indexOf("'Pricing'") > head.indexOf("'Working version'"), 'eighth, after Working version')
})

test('HD: the strip is four columns by default, eight only where a container query says eight fit', RED, () => {
  const css = stripComments(maybe('frontend/style.css'), 'css')
  const rule = css.slice(css.indexOf('.opp-headline {'), css.indexOf('}', css.indexOf('.opp-headline {')))
  assert.match(rule, /grid-template-columns:\s*repeat\(4,/)
  assert.match(css, /@container[^{]*\{\s*\.opp-headline\s*\{\s*grid-template-columns:\s*repeat\(8,/)
})

// ── PM2: the tab strip skips a hidden tab ────────────────────────────────

test('PM2: the shared tab strip\'s arrow keys move only between tabs that are shown', RED, () => {
  const app = js('frontend/app.js')
  const strip = app.slice(app.indexOf('window.createTabStrip = function'), app.indexOf('const oppTabStrip'))
  assert.ok(strip.includes("stripEl.addEventListener('keydown'"), 'the keyboard handler is there')
  assert.match(strip, /buttons\(\)\.filter\(\(?b\)? => !b\.hidden\)/, 'and it walks the shown tabs only')
})

// ── PM3: the leave guard can name and discard one source ────────────────

test('PM3: the registry answers whether one source is dirty and can discard that source', RED, () => {
  const app = js('frontend/app.js')
  assert.ok(app.includes('window.tmsRegisterDirtySource = function (name, isDirty, discard)'), 'a source registers its discard')
  assert.ok(app.includes('window.tmsSourceDirty = function'), 'one source is asked')
  assert.ok(app.includes('window.tmsDiscardSource = function'), 'and one source is discarded')
})

test('PM2: the Commercials pane no longer carries the method bar or the inactive rule', RED, () => {
  const html = maybe('frontend/index.html')
  assert.ok(html.includes('id="opp-tab-commercial"'), 'the pane is still there')
  assert.ok(!stripComments(html, 'html').includes('opp-pricing-method-commercial'), 'its method host is gone')
  assert.ok(!stripComments(maybe('frontend/style.css'), 'css').includes('data-pricing-inactive'), 'and the rule that hid the pane')
})

// ── MIGRATION D: the ISO 3166-1 seed (a draft; NOT applied) ─────────────

const D = 'supabase/migrations/20261126000004_country_regions_iso_seed.sql'
const DR = 'supabase/rollbacks/20261126000004_country_regions_iso_seed.rollback.sql'

test('D: the seed carries every ISO 3166-1 entry once, each in one of the five regions', RED, async () => {
  const { REGIONS } = await lib('src/lib/country-regions.js')
  const sql = stripSql(maybe(D))
  const rows = [...sql.matchAll(/\(\s*'((?:[^']|'')+)'\s*,\s*'([^']+)'\s*\)/g)].map((m) => [m[1].replace(/''/g, "'"), m[2]])
  assert.equal(rows.length, 249, 'ISO 3166-1 has 249 entries')
  assert.equal(new Set(rows.map(([c]) => c.toLowerCase())).size, rows.length, 'no country twice')
  assert.deepEqual(rows.filter(([, r]) => !REGIONS.includes(r)), [], 'every region is one of the five')
  for (const c of ['Egypt', 'Turkey', 'Russia', 'Kazakhstan', 'Georgia', 'Armenia', 'Azerbaijan', 'Singapore', 'Iceland']) {
    assert.ok(rows.some(([n]) => n === c), `${c} is in the seed`)
  }
})

test('D: the seed never overwrites a row, writes no ledger row, and is idempotent', RED, () => {
  const sql = stripSql(maybe(D))
  assert.ok(sql.includes('insert into public.country_regions'), 'the seed inserts')
  assert.match(sql, /on conflict do nothing/, 'and does nothing on a row that exists')
  assert.ok(!/do update/i.test(sql), 'it never updates an existing row (an admin\'s change stands)')
  assert.ok(!/schema_migrations/.test(sql), 'Architecture 10 corrected: the file writes no ledger row')
})

test('D: the rollback removes only rows still exactly as D seeded them, and keeps C\'s two', RED, () => {
  const sql = stripSql(maybe(DR))
  assert.ok(sql.includes('delete from public.country_regions'), 'the rollback deletes')
  assert.match(sql, /\(country, region\) in \(/, 'by the exact pair, so a row an admin changed is kept')
  assert.ok(!/'Singapore'/.test(sql) && !/'Iceland'/.test(sql), 'C\'s seed rows are not D\'s to remove')
  assert.ok(sql.includes("'20261126000004'"), 'and it removes D\'s own ledger row')
})
