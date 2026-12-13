#!/usr/bin/env node
// TIDY_1 view probe (John, 2026-11-26): PM1 to PM3, CT, HD, CR1 and CR2,
// FROM THE CLICK, on the served app, as the signed-in account.
//
//   PUPPETEER_PATH=... node --env-file=.env scripts/tidy-1/probe-view.mjs [tag]
//
// Every effect claimed from a click is read back from the DATABASE, with the
// record's revision as the fingerprint (Verification 40's "a 2xx is not a
// write"), and every wait is on state only the new outcome satisfies.
//
// THE FIXTURES, DECLARED (Verification 47's clause). Migration B is not
// applied, and on this branch the create-opportunity route calls B's
// signature, so `freshOpportunity` cannot run. Until B is present this probe
// creates each opportunity by MAIN'S path, the one every live opportunity was
// made by: the contact through the API, then, as the signed-in user, the
// reference code issued and the two-step create function called, exactly as
// main's route does. Once B's signature answers, it uses the route. The C
// fixture carries a stored country NOT in the list ("Singaore"), the shape
// Phase 0 measured on live records; creation does not ask the list, only the
// record's save does (CR1).
//
// THE SWEEP measures first and captures second (Verification 4's clause), at
// 1240..1920 step 40, and decides "do all eight header figures fit one row"
// by measuring each figure's single-line width, not by counting (HD).
import { loadPuppeteer } from '../lib/puppeteer.mjs'
import { api } from '../api-client.mjs'
import { freshOpportunity, tearDown, admin, assertFresh } from '../fixtures.mjs'
import { readFileSync, mkdirSync } from 'node:fs'
import { createUserClient } from '../../src/supabase.js'
import { issueReferenceNumber } from '../../src/lib/reference-number.js'
import { countryToCode } from '../../src/lib/country-code.js'
import { readSystemDefaults, initialPayload } from '../../src/lib/system-defaults.js'
import { detectB } from './b-detector.mjs'

const TAG = process.argv[2] ?? `tdv${Date.now().toString(36)}`
const TAG_C = `${TAG}c`
const SHOT_DIR = '.verify/tidy-1/view'
mkdirSync(SHOT_DIR, { recursive: true })
const results = []
const check = (label, pass, detail = '') => { results.push(!!pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`) }
const read = (label, value) => console.log(`READ  ${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
const must = ({ data, error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return data }
const sleepless = (page, fn, arg, ms = 20000) => page.waitForFunction(fn, { timeout: ms }, arg).then(() => true, () => false)
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

const puppeteer = await loadPuppeteer('tidy-1/probe-view.mjs')
const session = JSON.parse(readFileSync('session-ref.json', 'utf8'))
const REF = new URL(process.env.SUPABASE_URL).hostname.split('.')[0]
const db = admin()

// ── FIXTURES ─────────────────────────────────────────────────────────────
// Both verdicts defined, anything else a stop: scripts/tidy-1/b-detector.mjs
const HAS_B = await detectB(db)
read('fixture path', HAS_B ? 'the route (B is applied)' : 'main\'s path (B is not applied; PGRST202 on B\'s signature)')

// `atCreation` goes into the created payload (a stored country, which only
// the record's SAVE asks the list about); `after` is then written through the
// record's own PATCH, once the fixture has been asserted fresh (assertFresh
// requires every configured default, so a non-default duration cannot be
// created, only saved).
async function freshOpp(tag, pricingMethod, atCreation = {}, after = {}) {
  const id = HAS_B ? await viaRoute(tag, pricingMethod, atCreation) : await viaMain(tag, pricingMethod, atCreation)
  if (Object.keys(after).length) {
    const r = await latest(id)
    await api('PATCH', `/opportunities/${id}`, { payload: after, expected_revision: r.revision_number })
  }
  return id
}
async function viaRoute(tag, pricingMethod, atCreation) {
  const s = await freshOpportunity(tag, { pricingMethod })
  if (Object.keys(atCreation).length) {
    // With B applied the route is the only creator, so a stored custom country
    // is written the way a pre-list record holds one: by the service role,
    // declared (Verification 47's clause), as a new revision.
    const r = await latest(s.oppId)
    must(await db.rpc('append_record_revision', { p_record_id: s.oppId, p_patch: atCreation, p_remove: [],
      p_expected_revision: r.revision_number, p_created_by: session.user.id }), 'stored custom country')
  }
  return s.oppId
}
async function viaMain(tag, pricingMethod, atCreation) {
  const industry = (await api('GET', '/industries')).data[0]
  const accounts = (await api('GET', '/accounts')).data
  const contact = (await api('POST', '/contacts', {
    name: `${tag} Contact`, company: `${tag} Holdings`, email: `${tag.toLowerCase()}@example.invalid`, mobile: '+65 9000 0001',
    industry_id: industry.id, source: 'Direct Outreach', jobRole: 'Head of Infrastructure', linkedin: 'https://example.invalid/in/x',
    address: '1 Fixture Street', address2: 'Level 2', city: 'Singapore', postcode: '018956', country: 'Singapore', region: 'Asia Pacific',
    summary: `Fixture for ${tag}.`,
  })).data
  await api('POST', `/contacts/${contact.id}/link-account`, { account_id: accounts[0].id })
  await api('POST', `/records/${contact.id}/transition`, { to_stage: 'Qualified' })
  // MAIN'S ROUTE, step for step, as the signed-in user.
  const udb = createUserClient(session.access_token)
  const ind = must(await udb.from('industries').select('short_code').eq('id', industry.id).maybeSingle(), 'industry')
  const referenceCode = await issueReferenceNumber(udb, countryToCode('Singapore'), ind.short_code)
  const prob = must(await udb.from('stage_probability_defaults').select('default_probability_pct').eq('record_type', 'opportunity')
    .is('variant', null).eq('stage', 'Qualification').maybeSingle(), 'probability default')
  const defaults = initialPayload(await readSystemDefaults(udb))
  const opp = must(await udb.rpc('create_opportunity_from_contact', {
    p_contact_id: contact.id,
    p_payload: { ...defaults, name: `${tag} Opportunity`, company_name: accounts[0].name ?? '', customerLead: contact.payload?.name ?? `${tag} Contact`, pricingMethod, ...atCreation },
    p_reference_code: referenceCode, p_probability_pct: prob?.default_probability_pct ?? null,
  }), 'create (main\'s path)')
  await assertFresh(opp.id, tag)
  return opp.id
}
const latest = async (id) => must(await db.from('record_revisions').select('payload, revision_number').eq('record_id', id)
  .order('revision_number', { ascending: false }).limit(1).single(), 'latest revision')
const waitDb = async (id, pred, ms = 20000) => {
  const t0 = Date.now()
  let r = await latest(id)
  while (!pred(r) && Date.now() - t0 < ms) { await pause(400); r = await latest(id) }
  return r
}

let browser
let T = null, C = null
try {
  // Same as account OFF, so the customer address rows (commCountry among them)
  // are the opportunity's own and editable (main's create path ticks it).
  T = await freshOpp(TAG, 'term_quote', { country: 'Singapore', region: 'APAC' }, { duration: 60, commAddressSameAsAccount: false })
  C = await freshOpp(TAG_C, 'commercials', { country: 'Singaore', region: 'APAC' }, { duration: 36 })
  read('fixtures', { T: 'term-priced, duration 60, Singapore', C: 'Commercials-priced, duration 36, stored "Singaore"' })
  { const t = await latest(T); read('T as stored', { rev: t.revision_number, duration: t.payload.duration, sameAsAccount: t.payload.commAddressSameAsAccount, method: t.payload.pricingMethod }) }
  browser = await puppeteer.launch({ headless: 'new' })
  const page = await browser.newPage()
  await page.setViewport({ width: 1240, height: 1000 })
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e)))
  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle0' })
  await page.evaluate((k, v) => localStorage.setItem(k, v), `sb-${REF}-auth-token`, JSON.stringify(session))
  await page.reload({ waitUntil: 'networkidle0' })

  const open = async (id) => {
    await page.evaluate((x) => navigate('opportunity-detail', x), id)
    await page.waitForFunction(() => (window.__oppLoadsInFlight?.() ?? 1) === 0
      && !document.getElementById('view-opportunity-detail')?.classList.contains('is-loading'), { timeout: 30000 })
  }
  const tab = async (key) => {
    await page.click(`#opp-detail-tabs [data-opp-tab="${key}"]`)
    await page.waitForFunction((k) => !document.getElementById(`opp-tab-${k}`)?.classList.contains('hidden'), { timeout: 10000 }, key)
  }
  const shownTabs = () => page.evaluate(() => [...document.querySelectorAll('#opp-detail-tabs .detail-tab')]
    .filter((t) => getComputedStyle(t).display !== 'none').map((t) => t.textContent.trim()))
  const txt = (sel) => page.evaluate((s) => document.querySelector(s)?.textContent.replace(/\s+/g, ' ').trim() ?? null, sel)
  const dirtyCount = () => txt('#ref-root [data-testid="dirty-count"]')
  // A save is done when the DATABASE moved AND the page's own reload has
  // landed: the bar is gone and no load is in flight. A write made before that
  // races the page's reload (Verification 7: what the earlier step left).
  const saveRef = async (id, before) => {
    await page.click('#ref-root #ref-react-save-all')
    const r = await waitDb(id, (x) => x.revision_number > before)
    await page.waitForFunction(() => (window.__oppLoadsInFlight?.() ?? 1) === 0
      && document.querySelector('#ref-root [data-testid="edit-bar"]')?.hasAttribute('hidden'), { timeout: 20000 }).catch(() => {})
    return r
  }
  // Leave whatever row is open, without Escape (which reverts): a click on a
  // card's title moves focus out of the row, and the row closes on blur.
  const leaveRow = async () => { await page.click('#ref-root [data-testid="ref-dates"] .pg-card-title'); await pause(200) }

  // ── S0: the country list, over HTTP, on the success path ────────────────
  const list = await api('GET', '/country-regions')
  check('S0 CR1: GET /api/country-regions answers 200 with the table\'s rows', list.status === 200 && Array.isArray(list.data)
    && list.data.some((r) => r.country === 'Singapore' && r.region === 'APAC') && list.data.some((r) => r.country === 'Iceland'),
  `${list.status}, ${list.data?.length} rows`)

  // ── S1: PM1 and CT on the term-priced deal ──────────────────────────────
  await open(T); await tab('reference')
  await sleepless(page, () => !!document.querySelector('#ref-root [data-field="pricingMethod"] [data-testid="pm-term_quote"]'))
  const dates = await page.evaluate(() => [...document.querySelectorAll('#ref-root [data-testid="ref-dates"] [data-field]')].map((e) => e.dataset.field))
  check('S1 PM1: the switch is in Key Dates, directly above Contract Duration', dates.indexOf('duration') === dates.indexOf('pricingMethod') + 1 && dates.includes('pricingMethod'), dates.join(','))
  const sw = await page.evaluate(() => [...document.querySelectorAll('#ref-root [data-field="pricingMethod"] button')].map((b) => [b.textContent.trim(), b.getAttribute('aria-pressed')]))
  check('S1 PM1: "Term pricing | Custom", Term pricing pressed', JSON.stringify(sw) === JSON.stringify([['Term pricing', 'true'], ['Custom', 'false']]), JSON.stringify(sw))
  await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-duration"]')?.textContent.trim() === '5 years (60 months)')
  check('S1 CT: duration 60 reads "5 years (60 months)", with the hint', await txt('#ref-root [data-testid="display-duration"]') === '5 years (60 months)'
    && await txt('#ref-root [data-testid="hint-duration"]') === 'Same term as the Term quote tab.', `${await txt('#ref-root [data-testid="display-duration"]')} / ${await txt('#ref-root [data-testid="hint-duration"]')}`)
  await page.click('#ref-root [data-testid="display-duration"]')
  await page.waitForSelector('#ref-root select[data-testid="input-duration"]', { visible: true, timeout: 10000 })
  const opts = await page.$$eval('#ref-root [data-testid="input-duration"] option', (o) => o.filter((x) => x.value).map((x) => x.textContent))
  check('S1 CT: from the click, a dropdown of the ten TERMS', opts.length === 10 && opts[0] === '1 year (12 months)' && opts[9] === '10 years (120 months)', opts.join(' | '))
  let r0 = await latest(T)
  await page.select('#ref-root [data-testid="input-duration"]', '36')
  const r1 = await saveRef(T, r0.revision_number)
  check('S1 CT: choosing 3 years and saving writes duration 36 (read from the database)', r1.payload.duration === 36 && r1.revision_number > r0.revision_number, `${r1.payload.duration} at revision ${r1.revision_number}`)
  const p30 = await api('PATCH', `/opportunities/${T}`, { payload: { duration: 30 }, expected_revision: r1.revision_number })
  { const t = await latest(T); read('after PATCH 30', { status: p30.status, rev: t.revision_number, duration: t.payload.duration }) }
  await open(T); await tab('reference')
  await pause(1500)
  read('the page after reopening', await page.evaluate(async (id) => {
    const r = await window.api('GET', `/api/opportunities/${id}`)
    return { routeDuration: r.data?.payload?.duration, shown: document.querySelector('#ref-root [data-testid="display-duration"]')?.textContent.trim(),
      dirty: document.querySelector('#ref-root [data-field="duration"]')?.getAttribute('data-dirty'), bar: document.querySelector('#ref-root [data-testid="dirty-count"]')?.textContent }
  }, T))
  const custom = await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-duration"]')?.textContent.trim() === 'custom: 30 months')
  check('S1 CT: a stored 30 reads "custom: 30 months" with the warning, and is not rewritten', custom
    && await txt('#ref-root [data-testid="hint-duration"]') === 'Term quotes price only the offered terms. Choose one.'
    && await page.$eval('#ref-root [data-testid="hint-duration"]', (e) => e.classList.contains('is-warn'))
    && (await latest(T)).payload.duration === 30, `${await txt('#ref-root [data-testid="display-duration"]')}`)
  r0 = await latest(T)
  await api('PATCH', `/opportunities/${T}`, { payload: { duration: 60 }, expected_revision: r0.revision_number })
  await open(T); await tab('reference')

  // ── S2: HD, the eighth figure ───────────────────────────────────────────
  const fig = await page.evaluate(() => [...document.querySelectorAll('#opp-headline .ohl-figure')].map((f) => [f.querySelector('.ohl-label')?.textContent.trim(), f.querySelector('.ohl-value')?.textContent.trim()]))
  check('S2 HD: eight figures, Pricing the eighth, "Term pricing"', fig.length === 8 && fig[7][0] === 'Pricing' && fig[7][1] === 'Term pricing', JSON.stringify(fig.map((f) => f[0])))

  // ── S3: PM2 on a term-priced deal ───────────────────────────────────────
  check('S3 PM2: shown tabs are Reference, Term quote, Assessment', JSON.stringify((await shownTabs()).slice(0, 3)) === JSON.stringify(['Reference', 'Term quote', 'Assessment']), (await shownTabs()).join(' | '))

  // ── S4: PM3 from the click, with unsaved edits on the Term quote tab ────
  await tab('term')
  await page.waitForSelector('#opp-tab-term [data-testid="tp-units-safesight"]', { visible: true, timeout: 20000 })
  const unitsBefore = await page.$eval('#opp-tab-term [data-testid="tp-units-safesight"]', (e) => e.value)
  await page.focus('#opp-tab-term [data-testid="tp-units-safesight"]')
  await page.$eval('#opp-tab-term [data-testid="tp-units-safesight"]', (e) => e.select())
  await page.keyboard.press('Backspace'); await page.keyboard.type('77')
  const stripUp = await sleepless(page, () => !!document.querySelector('#opp-tab-term [data-testid="stmt-unsaved"]'))
  check('S4 PM3: an edit on the Term quote tab is unsaved (the strip shows)', stripUp, `units ${unitsBefore} -> 77`)
  await tab('reference')
  r0 = await latest(T)
  await page.click('#ref-root [data-testid="pm-commercials"]')
  const asked = await sleepless(page, () => !document.getElementById('discard-confirm-modal')?.classList.contains('hidden'), null, 5000)
  check('S4 PM3: switching to Custom over those edits opens the "Discard unsaved changes?" dialogue first', asked)
  await page.click('#discard-confirm-keep')
  await sleepless(page, () => document.getElementById('discard-confirm-modal')?.classList.contains('hidden'), null, 5000)
  await pause(1500)
  const kept = await latest(T)
  const unitsKept = await page.$eval('#opp-tab-term [data-testid="tp-units-safesight"]', (e) => e.value)
  check('S4 PM3: Keep editing writes nothing and keeps the edit', kept.revision_number === r0.revision_number && kept.payload.pricingMethod === 'term_quote' && unitsKept === '77',
    `revision ${r0.revision_number} -> ${kept.revision_number}, method ${kept.payload.pricingMethod}, units ${unitsKept}`)
  const quoteBefore = JSON.stringify(kept.payload.termQuote)
  await page.click('#ref-root [data-testid="pm-commercials"]')
  await sleepless(page, () => !document.getElementById('discard-confirm-modal')?.classList.contains('hidden'), null, 5000)
  const tClick = Date.now()
  await page.click('#discard-confirm-discard')
  const switched = await waitDb(T, (r) => r.payload.pricingMethod === 'commercials')
  const shown = await sleepless(page, () => {
    const show = (k) => { const b = document.querySelector(`#opp-detail-tabs [data-opp-tab="${k}"]`); return !!b && getComputedStyle(b).display !== 'none' }
    return show('commercial') && !show('term') && document.querySelector('#ref-root [data-testid="pm-commercials"]')?.getAttribute('aria-pressed') === 'true'
  })
  const liveMs = await page.waitForFunction(() => { const b = document.querySelector('#ref-root [data-testid="pm-term_quote"]'); return !!b && !b.disabled }, { timeout: 30000 }).then(() => Date.now() - tClick, () => null)
  read('K10 timing (Discard to the switch live again)', `${liveMs}ms`)
  check('S4 PM3: Discard writes pricingMethod commercials; Custom pricing is shown, Term quote is not', switched.payload.pricingMethod === 'commercials' && shown, JSON.stringify(await shownTabs()))
  check('S4 PM3: nothing saved is deleted: the term quote is still on the record', JSON.stringify(switched.payload.termQuote) === quoteBefore, quoteBefore?.slice(0, 80))
  check('K10: the switch is live again within 10s of the click', liveMs !== null && liveMs < 10000, `${liveMs}ms`)
  check('S4 HD: the header now reads Custom', (await page.evaluate(() => [...document.querySelectorAll('#opp-headline .ohl-figure')].at(-1)?.querySelector('.ohl-value')?.textContent.trim())) === 'Custom')
  const durCustom = await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-duration"]')?.textContent.replace(/\s+/g, ' ').trim() === '60 months')
  check('S4 CT: on Custom the duration is a months box ("60 months", a text input)', durCustom
    && await page.$eval('#ref-root [data-testid="input-duration"]', (e) => e.tagName === 'INPUT'), await txt('#ref-root [data-testid="display-duration"]'))
  // Custom -> Term pricing, with the Custom pricing form edited: the other direction.
  await tab('commercial')
  await page.waitForSelector('#deal-installResp', { visible: true, timeout: 30000 })
  const choices = await page.$$eval('#deal-installResp option', (o) => o.map((x) => x.value))
  const was = await page.$eval('#deal-installResp', (e) => e.value)
  await page.select('#deal-installResp', choices.find((v) => v && v !== was))
  const cDirty = await sleepless(page, () => !!document.querySelector('#opp-tab-commercial [data-testid="stmt-unsaved"]'), null, 10000)
  await tab('reference')
  r0 = await latest(T)
  await page.click('#ref-root [data-testid="pm-term_quote"]')
  const asked2 = await sleepless(page, () => !document.getElementById('discard-confirm-modal')?.classList.contains('hidden'), null, 5000)
  check('S4 PM3: back to Term pricing over an edited Custom pricing form asks first', cDirty && asked2, `form dirty ${cDirty}`)
  await page.click('#discard-confirm-discard')
  const back = await waitDb(T, (r) => r.payload.pricingMethod === 'term_quote')
  await sleepless(page, () => { const b = document.querySelector('#opp-detail-tabs [data-opp-tab="term"]'); return !!b && getComputedStyle(b).display !== 'none' })
  check('S4 PM3: Discard writes term_quote; the Custom pricing form\'s edit was not saved', back.payload.pricingMethod === 'term_quote' && back.payload.installResp === kept.payload.installResp,
    `installResp ${back.payload.installResp} (was ${kept.payload.installResp})`)
  await tab('term')
  await page.waitForSelector('#opp-tab-term [data-testid="tp-units-safesight"]', { visible: true, timeout: 20000 })
  const unitsBack = await page.$eval('#opp-tab-term [data-testid="tp-units-safesight"]', (e) => e.value)
  const stripGone = !(await page.$('#opp-tab-term [data-testid="stmt-unsaved"]'))
  check('S4 PM3: the Term quote tab returns with its SAVED quote; the discarded 77 is gone', unitsBack === unitsBefore && stripGone, `units ${unitsBack}, strip ${stripGone ? 'gone' : 'still up'}`)

  // ── S5: CR1 and CR2, the type-ahead from the click ──────────────────────
  await tab('reference')
  await page.click('#ref-root [data-testid="display-country"]')
  await page.waitForSelector('#ref-root [data-testid="input-country"]', { visible: true, timeout: 10000 })
  const role = await page.$eval('#ref-root [data-testid="input-country"]', (e) => e.getAttribute('role'))
  await page.$eval('#ref-root [data-testid="input-country"]', (e) => e.select())
  await page.keyboard.press('Backspace'); await page.keyboard.type('ic')
  await sleepless(page, () => document.querySelectorAll('#ref-root [data-field="country"] [role="option"]').length > 0, null, 5000)
  const ic = await page.$$eval('#ref-root [data-field="country"] [role="option"]', (o) => o.map((x) => x.textContent))
  // CR1's order, stated from the ruling and the table rather than from
  // typeAheadOrder: names STARTING with "ic" first (only Iceland in the 249),
  // then every other name CONTAINING it, alphabetical, and nothing else. The
  // expectation before D was ['Iceland'] alone, true only of the short table.
  const icNames = (list.data ?? []).map((r) => r.country)
  const icStarts = icNames.filter((n) => n.toLowerCase().startsWith('ic'))
  const icContains = icNames.filter((n) => !n.toLowerCase().startsWith('ic') && n.toLowerCase().includes('ic'))
  const alpha = (xs) => [...xs].sort((a, b) => a.localeCompare(b, 'en'))
  check('S5 CR1: Country is a combobox; typing "ic" lists Iceland first (the one name starting "ic"), then every name containing "ic", alphabetical',
    role === 'combobox' && JSON.stringify(icStarts) === JSON.stringify(['Iceland']) && icContains.length > 0
    && JSON.stringify(ic) === JSON.stringify([...icStarts, ...alpha(icContains)]), JSON.stringify(ic))
  await page.keyboard.press('Enter')
  await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-country"]')?.textContent.trim() === 'Iceland', null, 5000)
  check('S5 CR2: Enter picks Iceland and Region becomes Europe & UK, with the hints',
    await txt('#ref-root [data-testid="display-country"]') === 'Iceland' && await txt('#ref-root [data-testid="display-region"]') === 'Europe & UK'
    && await txt('#ref-root [data-testid="hint-region"]') === 'Filled from Country. You can change it.',
    `${await txt('#ref-root [data-testid="display-country"]')} / ${await txt('#ref-root [data-testid="display-region"]')} / ${await txt('#ref-root [data-testid="hint-country"]')}`)
  await page.click('#ref-root [data-testid="display-country"]')
  await page.$eval('#ref-root [data-testid="input-country"]', (e) => e.select())
  await page.keyboard.press('Backspace'); await page.keyboard.type('Narnia')
  const none = await sleepless(page, () => !!document.querySelector('#ref-root [data-field="country"] .combo-empty'), null, 5000)
  await page.keyboard.press('Enter')
  await pause(300)
  const afterEnter = await page.$eval('#ref-root [data-testid="input-country"]', (e) => e.value)
  check('S5 CR1: text nothing matches lists nothing, and Enter picks nothing (the row stays open on the typed text)', none && afterEnter === 'Narnia'
    && await txt('#ref-root [data-testid="display-country"]') === 'Iceland', `${afterEnter} / ${await txt('#ref-root [data-testid="display-country"]')}`)
  await page.keyboard.press('Escape')
  await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-country"]')?.textContent.trim() === 'Singapore', null, 5000)
  // R-K (A3/R3): Escape reverts the field to its last SAVED value, Singapore;
  // the Region its pick filled goes back with it.
  check('S5 CR1: Escape puts back the saved value (R-K), and the Region it filled reverts too', await txt('#ref-root [data-testid="display-country"]') === 'Singapore'
    && await txt('#ref-root [data-testid="display-region"]') === 'APAC', `${await txt('#ref-root [data-testid="display-country"]')} / ${await txt('#ref-root [data-testid="display-region"]')}`)
  await page.click('#ref-root [data-testid="display-country"]')
  await page.waitForSelector('#ref-root [data-testid="input-country"]', { visible: true, timeout: 10000 })
  await page.$eval('#ref-root [data-testid="input-country"]', (e) => e.select())
  await page.keyboard.press('Backspace'); await page.keyboard.type('ic')
  await sleepless(page, () => document.querySelectorAll('#ref-root [data-field="country"] [role="option"]').length > 0, null, 5000)
  await page.keyboard.press('Enter')
  await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-region"]')?.textContent.trim() === 'Europe & UK', null, 5000)
  await leaveRow()
  await page.$eval('#ref-root [data-testid="display-commCountry"]', (e) => e.scrollIntoView({ block: 'center' }))
  await page.click('#ref-root [data-testid="display-commCountry"]')
  const ccOpen = await page.waitForSelector('#ref-root [data-testid="input-commCountry"]', { visible: true, timeout: 10000 }).then(() => true, () => false)
  if (!ccOpen) {
    read('commCountry did not open', await page.evaluate(() => {
      const d = document.querySelector('#ref-root [data-testid="display-commCountry"]'); const r = d?.getBoundingClientRect()
      const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
      return { display: !!d, hidden: d?.hidden, readOnly: d?.closest('.field-row')?.dataset.readonly ?? null, hit: hit ? `${hit.tagName}.${hit.className}` : null }
    }))
    throw new Error('commCountry did not open from the click')
  }
  // Where focus is after the CLICK alone, before the probe focuses anything: a
  // person types next, so this is the product's answer, not the probe's.
  await pause(300)
  const focusAfterClick = await page.evaluate(() => { const a = document.activeElement; return a ? `${a.tagName}${a.dataset?.testid ? `[${a.dataset.testid}]` : ''}` : null })
  check('S5 CR1: clicking the closed commCountry row leaves focus IN its combobox (a person can type at once)', focusAfterClick === 'INPUT[input-commCountry]', focusAfterClick)
  await page.focus('#ref-root [data-testid="input-commCountry"]')
  await page.keyboard.type('sing')
  await sleepless(page, () => document.querySelectorAll('#ref-root [data-field="commCountry"] [role="option"]').length > 0, null, 5000)
  const ccOpts = await page.$$eval('#ref-root [data-field="commCountry"] [role="option"]', (o) => o.map((x) => `${x.textContent}${x.getAttribute('aria-selected') === 'true' ? '*' : ''}`))
  const ccTyped = await page.$eval('#ref-root [data-testid="input-commCountry"]', (e) => e.value)
  await page.keyboard.press('Enter')
  await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-commRegion"]')?.textContent.trim() === 'APAC', null, 5000)
  check('S5 CR2: commCountry Singapore sets commRegion APAC', await txt('#ref-root [data-testid="display-commCountry"]') === 'Singapore' && await txt('#ref-root [data-testid="display-commRegion"]') === 'APAC',
    `typed "${ccTyped}", options ${JSON.stringify(ccOpts)}, shows ${await txt('#ref-root [data-testid="display-commCountry"]')} / ${await txt('#ref-root [data-testid="display-commRegion"]')}`)
  await leaveRow()
  r0 = await latest(T)
  const saved = await saveRef(T, r0.revision_number)
  check('S5 CR1/CR2: Save writes the four, read from the database', saved.payload.country === 'Iceland' && saved.payload.region === 'Europe & UK'
    && saved.payload.commCountry === 'Singapore' && saved.payload.commRegion === 'APAC',
  JSON.stringify({ c: saved.payload.country, r: saved.payload.region, cc: saved.payload.commCountry, cr: saved.payload.commRegion }))

  // ── S6: CR1 on the server ───────────────────────────────────────────────
  r0 = await latest(T)
  const refused = await api('PATCH', `/opportunities/${T}`, { payload: { country: 'Narnia' }, expected_revision: r0.revision_number }, { expect: 400, because: 'CR1: an unlisted country is refused' })
  const after = await latest(T)
  check('S6 CR1: PATCH with an unlisted country is refused 400, naming it, and writes nothing', refused.status === 400 && /country must be a country from the country list/.test(refused.data?.error ?? '')
    && after.revision_number === r0.revision_number && after.payload.country === 'Iceland', `${refused.status} ${refused.data?.error}`)
  const okWrite = await api('PATCH', `/opportunities/${T}`, { payload: { country: 'Singapore', region: 'APAC' }, expected_revision: after.revision_number })
  const after2 = await latest(T)
  check('S6 CR1: and a listed one lands (the success path)', okWrite.status === 200 && after2.revision_number > after.revision_number && after2.payload.country === 'Singapore', `${okWrite.status}`)

  // ── S6a: CR1a, a listed country sent in another case is STORED as listed ─
  // John 2026-11-26: every stored value is an exact listed name. Live on the
  // two rows the table holds before D, so it runs on every gate.
  const r6 = await latest(T)
  const folded = await api('PATCH', `/opportunities/${T}`, { payload: { country: 'SINGAPORE', commCountry: 'iceland' }, expected_revision: r6.revision_number })
  const r6b = await latest(T)
  check('S6a CR1a: "SINGAPORE" and "iceland" land and are STORED as "Singapore" and "Iceland", read from the database',
    folded.status === 200 && r6b.revision_number > r6.revision_number && r6b.payload.country === 'Singapore' && r6b.payload.commCountry === 'Iceland',
  `${folded.status} ${r6b.payload.country} / ${r6b.payload.commCountry}`)

  // ── S6b: CR1a, accents, on the server and from the click ────────────────
  // Needs an accented row, which only migration D brings. Before D this reads
  // as waiting; once the table is the full list (249 rows) a missing Côte
  // d'Ivoire FAILS rather than skipping, so the gate cannot pass it silently.
  const ivory = (list.data ?? []).find((r) => r.country === "Côte d'Ivoire")
  if (!ivory) {
    check('S6b CR1a: no Côte d\'Ivoire only because D is not applied yet', (list.data?.length ?? 0) < 249, `${list.data?.length} rows`)
    read('S6b CR1a accents', `waits for migration D: country_regions holds ${list.data?.length} rows and no Côte d'Ivoire`)
  } else {
    const r7 = await latest(T)
    const acc = await api('PATCH', `/opportunities/${T}`, { payload: { country: "cote d'ivoire", region: ivory.region }, expected_revision: r7.revision_number })
    const r7b = await latest(T)
    check('S6b CR1a: "cote d\'ivoire" lands and is STORED as "Côte d\'Ivoire", read from the database',
      acc.status === 200 && r7b.revision_number > r7.revision_number && r7b.payload.country === "Côte d'Ivoire", `${acc.status} ${r7b.payload.country}`)
    await open(T); await tab('reference')
    await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-country"]')?.textContent.trim() === "Côte d'Ivoire")
    await page.click('#ref-root [data-testid="display-commCountry"]')
    await page.waitForSelector('#ref-root [data-testid="input-commCountry"]', { visible: true, timeout: 10000 })
    await page.$eval('#ref-root [data-testid="input-commCountry"]', (e) => e.select())
    await page.keyboard.press('Backspace'); await page.keyboard.type('curacao')
    await sleepless(page, () => document.querySelectorAll('#ref-root [data-field="commCountry"] [role="option"]').length > 0, null, 5000)
    const cur = await page.$$eval('#ref-root [data-field="commCountry"] [role="option"]', (o) => o.map((x) => x.textContent))
    check('S6b CR1a: typing "curacao" from the click lists Curaçao', JSON.stringify(cur) === JSON.stringify(['Curaçao']), JSON.stringify(cur))
    await page.keyboard.press('Escape')
    await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-commCountry"]')?.textContent.trim() === 'Iceland', null, 5000)
    // The SERVED bundle folds accents (the close's fix 1: the bundle had not
    // been rebuilt after CR1a, so source tests passed and the screen did not).
    // "Sao", no accent, from the click: São Tomé and Príncipe is offered first,
    // and every option offered contains "sao" once its accents are dropped.
    await page.click('#ref-root [data-testid="display-commCountry"]')
    await page.waitForSelector('#ref-root [data-testid="input-commCountry"]', { visible: true, timeout: 10000 })
    await page.$eval('#ref-root [data-testid="input-commCountry"]', (e) => e.select())
    await page.keyboard.press('Backspace'); await page.keyboard.type('Sao')
    await sleepless(page, () => document.querySelectorAll('#ref-root [data-field="commCountry"] [role="option"], #ref-root [data-field="commCountry"] .combo-empty').length > 0, null, 5000)
    const sao = await page.$$eval('#ref-root [data-field="commCountry"] [role="option"]', (o) => o.map((x) => x.textContent))
    const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    check('S6b CR1a: typing "Sao" from the click offers São Tomé and Príncipe first, on the served bundle',
      sao[0] === 'São Tomé and Príncipe' && sao.every((n) => plain(n).includes('sao')), JSON.stringify(sao))
    await page.keyboard.press('Escape')
    await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-commCountry"]')?.textContent.trim() === 'Iceland', null, 5000)
  }

  // ── S7: the Commercials-priced deal with a stored custom country ────────
  await open(C); await tab('reference')
  await sleepless(page, () => document.querySelector('#ref-root [data-testid="display-country"]')?.textContent.trim() === 'custom: Singaore')
  check('S7 CR1: a stored "Singaore" reads "custom: Singaore" with the warning', await txt('#ref-root [data-testid="display-country"]') === 'custom: Singaore'
    && await txt('#ref-root [data-testid="hint-country"]') === 'Not in the country list. Choose one to replace it.')
  check('S7 PM2: a Custom-priced deal shows Reference, Custom pricing, Assessment', JSON.stringify((await shownTabs()).slice(0, 3)) === JSON.stringify(['Reference', 'Custom pricing', 'Assessment']), (await shownTabs()).join(' | '))
  check('S7 HD: and its header says Custom', (await page.evaluate(() => [...document.querySelectorAll('#opp-headline .ohl-figure')].at(-1)?.querySelector('.ohl-value')?.textContent.trim())) === 'Custom')
  r0 = await latest(C)
  await page.click('#ref-root [data-testid="display-commCity"]')
  await page.waitForSelector('#ref-root [data-testid="input-commCity"]', { visible: true, timeout: 10000 })
  await page.keyboard.type('Reykjavik')
  const c1 = await saveRef(C, r0.revision_number)
  check('S7 CR1: an unrelated save lands and the stored custom country is NOT rewritten', c1.payload.commCity === 'Reykjavik' && c1.payload.country === 'Singaore', `${c1.payload.commCity} / ${c1.payload.country}`)

  // ── S8: the sweep, 1240..1920 step 40, measured before any capture ──────
  await open(T); await tab('reference')
  const widths = []; for (let w = 1240; w <= 1920; w += 40) widths.push(w)
  const sweep = []
  for (const w of widths) {
    await page.setViewport({ width: w, height: 1000 })
    await page.waitForFunction(() => document.querySelectorAll('#opp-headline .ohl-figure').length === 8, { timeout: 10000 })
    await pause(150)
    sweep.push({ w, ...(await page.evaluate(() => {
      const cells = [...document.querySelectorAll('#opp-headline .ohl-figure')]
      const tops = [...new Set(cells.map((c) => Math.round(c.getBoundingClientRect().top)))]
      const perRow = tops.map((t) => cells.filter((c) => Math.round(c.getBoundingClientRect().top) === t).length)
      const wrap = document.querySelector('.opp-headline-wrap')
      // Each figure's ONE-LINE need: its label and its value laid out with no
      // wrap, plus the cell's own padding. The widest need, eight times, plus
      // the seven 1px gaps and the 2px border, is the width at which all
      // eight fit a row: measured, not counted (HD).
      const probe = document.createElement('span'); Object.assign(probe.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'nowrap' })
      document.body.appendChild(probe)
      const need = cells.map((c) => {
        const pad = parseFloat(getComputedStyle(c).paddingLeft) + parseFloat(getComputedStyle(c).paddingRight)
        const one = (el) => { if (!el) return 0; const cs = getComputedStyle(el); Object.assign(probe.style, { font: cs.font, letterSpacing: cs.letterSpacing, textTransform: cs.textTransform }); probe.textContent = el.textContent; return probe.getBoundingClientRect().width }
        return Math.ceil(Math.max(one(c.querySelector('.ohl-label')), one(c.querySelector('.ohl-value'))) + pad)
      })
      probe.remove()
      const lineH = (el) => parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.3
      const wrapped = cells.filter((c) => [...c.children].some((k) => k.getBoundingClientRect().height > lineH(k) * 1.5)).map((c) => c.querySelector('.ohl-label')?.textContent.trim())
      const panel = document.querySelector('#ref-root [data-testid="reference-panel"]')
      const sw = document.querySelector('#ref-root [data-field="pricingMethod"] .pm-switch')?.getBoundingClientRect()
      const dur = document.querySelector('#ref-root [data-testid="display-duration"]')?.getBoundingClientRect()
      const overflow = [...document.querySelectorAll('#ref-root .pg-card')].filter((c) => c.scrollWidth > c.clientWidth + 1).length
      return { container: Math.round(wrap.getBoundingClientRect().width), rows: tops.length, perRow, fitAt: Math.max(...need) * 8 + 7 + 2, wrapped,
        panelSideways: panel ? panel.scrollWidth - panel.clientWidth : null, cardOverflow: overflow,
        switchShown: !!sw && sw.width > 0, durShown: !!dur && dur.width > 0, switchAboveDur: !!sw && !!dur && sw.bottom <= dur.top + 2 }
    })) })
  }
  for (const s of sweep) read(`sweep ${s.w}`, s)
  const orphan = sweep.filter((s) => !(s.rows === 2 && s.perRow.every((n) => n === 4)) && !(s.rows === 1 && s.perRow[0] === 8))
  check('S8 HD: at every width the strip is 4 by 2 or one row of 8: never an orphan row', orphan.length === 0, orphan.map((s) => `${s.w}:${s.perRow}`).join(' '))
  const at1240 = sweep.find((s) => s.w === 1240)
  check('S8 HD: 4 by 2 at 1240', at1240.rows === 2 && at1240.perRow.join() === '4,4', JSON.stringify(at1240.perRow))
  const wrong = sweep.filter((s) => (s.rows === 1) !== (s.container >= s.fitAt))
  check('S8 HD: one row exactly where the eight MEASURED single-line widths fit the container, else 4 by 2', wrong.length === 0,
    wrong.map((s) => `${s.w}: container ${s.container}, eight fit at ${s.fitAt}, rows ${s.rows}`).join(' | '))
  check('S8 HD: a one-row strip wraps no figure', sweep.filter((s) => s.rows === 1 && s.wrapped.length).length === 0, sweep.filter((s) => s.rows === 1 && s.wrapped.length).map((s) => `${s.w}:${s.wrapped}`).join(' '))
  check('S8: the Reference panel never scrolls sideways and no card overflows, at every width', sweep.every((s) => (s.panelSideways ?? 0) <= 1 && s.cardOverflow === 0),
    sweep.filter((s) => (s.panelSideways ?? 0) > 1 || s.cardOverflow).map((s) => s.w).join(','))
  check('S8 PM1: the switch and Contract Duration are both shown, the switch above, at every width', sweep.every((s) => s.switchShown && s.durShown && s.switchAboveDur))
  read('HD measured', `eight figures fit one row at a container of ${Math.max(...sweep.map((s) => s.fitAt))}px or wider (the widest need across the sweep); the container is ${at1240.container}px at 1240 and ${sweep.at(-1).container}px at 1920`)

  // Captures, after every measurement.
  for (const [id, name] of [[T, 'term'], [C, 'custom']]) {
    await open(id); await tab('reference')
    for (const w of [1240, 1920]) {
      await page.setViewport({ width: w, height: 1700 })
      await pause(300)
      // The app scrolls an INNER container, so every scrolled element is reset
      // (the step 2 capture script's own reset).
      await page.evaluate(() => { for (const e of document.querySelectorAll('*')) if (e.scrollTop) e.scrollTop = 0; window.scrollTo(0, 0) })
      await pause(200)
      await page.screenshot({ path: `${SHOT_DIR}/${TAG}-${name}-reference-${w}.png` })
    }
  }
  check('no uncaught page error', pageErrors.length === 0, pageErrors.join(' | '))
} finally {
  await browser?.close()
  for (const t of [TAG, TAG_C]) {
    try { await tearDown(t, { purge: true }) } catch (e) { console.log(`TEARDOWN ${t}: ${e.message}`) }
  }
  const ids = [T, C].filter(Boolean)
  const live = ids.length ? must(await db.from('records').select('id').in('id', ids).is('deleted_at', null).range(0, 9), 'teardown re-query') : []
  check('teardown: both fixtures soft-deleted, re-queried', live.length === 0, `${live.length} live`)
}
const passed = results.filter(Boolean).length
console.log(`\n${passed}/${results.length} checks passed`)
process.exit(passed === results.length ? 0 : 1)
