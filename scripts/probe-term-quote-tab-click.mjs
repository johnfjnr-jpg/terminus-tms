#!/usr/bin/env node
// TERM_QUOTES: the Term quote tab FROM THE CLICK, as the signed-in non-admin
// user (John's PROBES ruling, 2026-11-20). Every claim is the person's path:
// keyboard and clicks on the served bundle, the result read back from the
// DATABASE or the server's own figures, never from the screen that just
// claimed it (Verification 52's "gate the verdict on the action having
// LANDED").
//
//   K1  tab order Reference | Term quote | Commercials | Assessment, landing Reference (V1)
//   K2  mount: the bound screen in the Term quote tab, no settings editors (V3)
//   K3  inputs in and onChange out: typed units and a clicked term price on today's settings
//   K4  save through the seam: the record's termQuote and a term version, both the typed quote
//   K5  submit through the seam: V1.0, frozen as a term quote
//   K6  the inactive tab's line on Commercials, the deal form hidden (V2)
//   K7  the approval page's term ask and Cash flow card (V5, CF2)
//   K8  the what-changed table after a second term version (D4, CF3)
//   K9  factoring on: the tab's cash flow equals the standalone screen's (CF1)
//   K10 the method switch, both ways (V2)
//   K10b a quick round trip, Custom then straight back inside the old 2.5s
//        window: two PATCHes, and from each acceptance on the switch, the tab
//        and the header agree with the database at every 100ms sample
//   K10c a refused write (injected by interception, the page's own request
//        refused 400): the display stays on the old method, enabled, with the error
//   K11 the reopened-draft banner, from a TAGGED FIXTURE draft whose stored
//       snapshot differs from today's, seeded by the service role (V4)
//   K12 the Closed Won lock (V6)
//
// Settings are READ, never written. Fixtures by admin write are declared at
// each one (Verification 47's clause): the approval of V1.0 and the win need a
// second person or a stage the account cannot reach, and the surface reads
// the state, not how it arrived. Teardown by tag.
import { loadPuppeteer } from './lib/puppeteer.mjs'
import { api } from './api-client.mjs'
import { freshOpportunity, tearDown, admin } from './fixtures.mjs'
import { readFileSync, mkdirSync } from 'node:fs'
import { readTermState } from '../src/lib/term-params.js'
import { termQuoteValue, cashFlowCard, whatMoved, whatMovedSentence, centsMoney, recordTermQuote } from '../src/lib/term-quote.js'
import { CLOSED_WON_PRICING_REFUSAL } from '../src/lib/pricing-keys.js'

const TAG = process.argv[2] ?? 'tqclick'
const SHOT_DIR = '.verify/term-quotes'
const results = []
const check = (label, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`) }
// ── ST (TIDY_1, John 2026-11-26): WHERE THE TIME WENT ────────────────────
// Each K section is marked when it starts; the table prints in `finally`, so
// a run that fails or throws part-way still says which section was slow and
// which one it died in (the last one listed, with no successor).
const SECTIONS = []
const section = (name) => { const now = Date.now(); const last = SECTIONS.at(-1); if (last && last.ms === undefined) last.ms = now - last.t0; SECTIONS.push({ name, t0: now }) }
const printSections = () => {
  const last = SECTIONS.at(-1); if (last && last.ms === undefined) last.ms = Date.now() - last.t0
  console.log('\nsection timings:')
  for (const s of SECTIONS) console.log(`  ${s.name.padEnd(9)} ${String(s.ms).padStart(7)}ms`)
}
const must = ({ data, error }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return data }
const money = (n) => (n === null || n === undefined ? '--' : Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const sleepless = (page, fn, arg, ms = 20000) => page.waitForFunction(fn, { timeout: ms }, arg).then(() => true, () => false)

const puppeteer = await loadPuppeteer('probe-term-quote-tab-click.mjs')
const session = JSON.parse(readFileSync('session-ref.json', 'utf8'))
const REF = new URL(process.env.SUPABASE_URL).hostname.split('.')[0]
const db = admin()
const today = await readTermState(db)
const QUOTE = (units, extra = {}) => ({ units: { safesight: units, air_quality: 0, hemir: 0 }, termMonths: 120, paymentStructure: 'opex', ...extra })
const expected60 = termQuoteValue(QUOTE(60), today.params)
if (expected60.refusal) { console.log(`STOP: today's settings cannot price SafeSight 60 at 120 months (${expected60.refusal.message})`); process.exit(3) }

const opp = await freshOpportunity(TAG, { pricingMethod: null })
const versionsOf = async () => must(await db.from('deal_sheet_versions').select('id, kind, status, major, minor, inputs, frozen_figures, revision_number')
  .eq('record_id', opp.oppId).order('created_at').range(0, 199), 'versions')
const recordPayload = async () => must(await db.from('record_revisions').select('payload, revision_number').eq('record_id', opp.oppId)
  .order('revision_number', { ascending: false }).limit(1).single(), 'latest revision')
let browser
try {
  section('setup')
  browser = await puppeteer.launch({ headless: 'new' })
  const page = await browser.newPage()
  await page.setViewport({ width: 1240, height: 1000 })
  const pageErrors = []
  page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e)))
  // Every PATCH the page sends, with its answer: the cause's own field when an
  // effect fails (Verification 14's clause).
  const patches = []
  page.on('response', async (r) => {
    if (r.request().method() !== 'PATCH' || !r.url().includes(`/opportunities/${opp.oppId}`)) return
    const at = Date.now()
    let body = null
    try { body = await r.json() } catch { /* not json */ }
    patches.push({ at, status: r.status(), pm: body?.payload?.pricingMethod ?? null, body: JSON.stringify(body?.error ?? body?.payload?.pricingMethod ?? '').slice(0, 160), sent: r.request().postData()?.slice(0, 120) })
  })
  // F5_TEARDOWN_SCALE ruling K1 (2026-11-25): every /api request the page has
  // in flight, so a click that sends nothing can be read against what the
  // product was doing at that moment.
  const inFlight = new Map()
  const reqKey = (q) => `${q.method()} ${new URL(q.url()).pathname}`
  page.on('request', (q) => { if (q.url().includes('/api/')) inFlight.set(q, reqKey(q)) })
  page.on('requestfinished', (q) => inFlight.delete(q))
  page.on('requestfailed', (q) => inFlight.delete(q))
  // What is at the control's centre, and whether it can take a click. Self
  // contained, because Puppeteer ships it to the page as source. With `want`
  // it answers only "live": present, enabled, and the control (or its child)
  // is what elementFromPoint returns (Verification 14's click clause).
  const liveState = (sel, want) => {
    const el = document.querySelector(sel)
    if (!el) return want ? false : { present: false }
    const r = el.getBoundingClientRect()
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2
    const hit = document.elementFromPoint(cx, cy)
    const onTop = !!hit && (hit === el || el.contains(hit))
    if (want) return !el.disabled && onTop
    const name = (n) => !n ? null : `${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}${n.dataset?.testid ? `[${n.dataset.testid}]` : ''}${typeof n.className === 'string' && n.className.trim() ? `.${n.className.trim().split(/\s+/).join('.')}` : ''}`
    return { present: true, disabled: el.disabled, onTop, hit: name(hit), at: [Math.round(cx), Math.round(cy)], viewport: [innerWidth, innerHeight], oppLoads: window.__oppLoadsInFlight?.() ?? null }
  }
  // K1: read the control at first sight, wait (bounded) for it to be live,
  // read it again at the click. K2: a control NOT live at first sight while
  // the product had a request or a load in flight is a product finding (a
  // person's click would be swallowed), reported as its own failed check
  // rather than absorbed by the wait. Returns whether the click was made.
  const clickWhenLive = async (sel, label, ms = 10000) => {
    const present = await sleepless(page, (s) => !!document.querySelector(s), sel, ms)
    if (!present) { check(`${label}: ${sel} is present`, false, `absent after ${ms}ms`); return false }
    await page.$eval(sel, (e) => e.scrollIntoView({ block: 'center', inline: 'center' }))
    const first = { ...(await page.evaluate(liveState, sel)), api: [...inFlight.values()] }
    console.log(`  ${label} first sight: ${JSON.stringify(first)}`)
    const busy = first.api.length > 0 || (first.oppLoads ?? 0) > 0
    if (!(first.disabled === false && first.onTop)) {
      check(`${label}: not live at first sight with nothing in flight (else a click is swallowed)`, !busy, JSON.stringify(first))
    }
    const live = await page.waitForFunction(liveState, { timeout: ms }, sel, true).then(() => true, () => false)
    const atClick = { ...(await page.evaluate(liveState, sel)), api: [...inFlight.values()] }
    console.log(`  ${label} at click: ${JSON.stringify(atClick)}`)
    if (!live) { check(`${label}: ${sel} present, enabled and on top within ${ms}ms`, false, JSON.stringify(atClick)); return false }
    await page.click(sel)
    return true
  }
  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle0' })
  await page.evaluate((k, v) => localStorage.setItem(k, v), `sb-${REF}-auth-token`, JSON.stringify(session))
  await page.reload({ waitUntil: 'networkidle0' })
  const open = async () => {
    await page.evaluate((id) => navigate('opportunity-detail', id), opp.oppId)
    // NOT the view's is-loading class alone: arriving from another view it was
    // already clear, so the first version typed into a detail still loading
    // (two loads in flight) and the keys were lost (Verification 7, a wait the
    // old state satisfies). The shell's own in-flight count is the state.
    await page.waitForFunction(() => (window.__oppLoadsInFlight?.() ?? 1) === 0
      && !document.getElementById('view-opportunity-detail')?.classList.contains('is-loading'), { timeout: 30000 })
  }
  const tab = async (key) => { await page.click(`#opp-detail-tabs [data-opp-tab="${key}"]`); await page.waitForFunction((k) => !document.getElementById(`opp-tab-${k}`)?.classList.contains('hidden'), { timeout: 10000 }, key) }
  // Real keyboard events (Verification 6, the write side): focus, select the
  // whole value, delete it, type. A triple click did not select an input's
  // text here, and the first run typed 60 in front of the 1 already there.
  const typeInto = async (sel, value) => {
    await page.focus(sel)
    await page.$eval(sel, (e) => e.select())
    await page.keyboard.press('Backspace')
    await page.keyboard.type(value)
    const now = await page.$eval(sel, (e) => e.value)
    if (now !== value) throw new Error(`typing into ${sel} left "${now}", not "${value}"`)
  }
  await open()

  // ── K1 ──
  section('K1')
  // TIDY_1 PM2 (John 2026-11-26): only the ACTIVE pricing tab is SHOWN, read
  // by computed display rather than by the attribute (Verification 4), and the
  // Commercials tab is labelled "Custom pricing" where it shows.
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#opp-detail-tabs .detail-tab')]
    .filter((t) => getComputedStyle(t).display !== 'none').map((t) => t.textContent.trim()))
  check('K1: on a term-priced deal the shown tabs begin Reference | Term quote | Assessment (PM2)', JSON.stringify(tabs.slice(0, 3)) === JSON.stringify(['Reference', 'Term quote', 'Assessment']), tabs.join(' | '))
  const landing = await page.evaluate(() => document.querySelector('#opp-detail-tabs .detail-tab.active')?.textContent.trim())
  check('K1: the landing tab is Reference', landing === 'Reference', landing)

  // ── K2 ──
  section('K2')
  await tab('term')
  const mounted = await sleepless(page, () => !!document.querySelector('#opp-tab-term [data-testid="tp-units-safesight"]'))
  check('K2: the bound Term Pricing screen mounts in the Term quote tab', mounted)
  const noSettings = await page.evaluate(() => !document.querySelector('#opp-tab-term [data-testid="tp-settings"]') && !document.querySelector('#opp-tab-term [data-testid="tp-head-base"]'))
  check('K2: no admin settings editors and no standalone header in the tab', noSettings)

  // ── K3 ──
  section('K3')
  await typeInto('#opp-tab-term [data-testid="tp-units-safesight"]', '60')
  await page.click('#opp-tab-term [data-testid="tp-ladder-120"]')
  const priced = await sleepless(page, (t) => document.querySelector('#opp-tab-term [data-testid="tp-p-base"]')?.textContent.trim() === t, money(expected60.tcv))
  const shownBase = await page.$eval('#opp-tab-term [data-testid="tp-p-base"]', (e) => e.textContent.trim()).catch(() => null)
  check('K3: typed units and a clicked term price on today\'s settings', priced, `screen ${shownBase}, engine on today's settings ${money(expected60.tcv)}`)
  const beforeSave = await recordPayload()
  check('K3: an edit is not a write: the record holds no quote until a version is saved', !beforeSave.payload?.termQuote)

  // ── K4 ──
  section('K4')
  await typeInto('#opp-tab-term [data-testid="tq-reason"]', `${TAG} first term price`)
  await page.click('#opp-tab-term [data-testid="tq-save"]')
  const savedOne = await sleepless(page, async () => true, null, 1).then(async () => {
    for (let i = 0; i < 60; i++) { if ((await versionsOf()).length >= 1) return true; await new Promise((r) => setTimeout(r, 500)) }
    return false
  })
  const v1 = (await versionsOf())[0]
  const rp = await recordPayload()
  check('K4: Save version took a term version of the typed quote', savedOne && v1?.kind === 'term_quote' && v1?.inputs?.units?.safesight === 60 && v1?.inputs?.termMonths === 120,
    `${v1?.kind} ${JSON.stringify(v1?.inputs?.units)} ${v1?.inputs?.termMonths}`)
  check('K4: and saved the record\'s termQuote first, the same quote', rp.payload?.termQuote?.units?.safesight === 60 && rp.payload?.pricingMethod === 'term_quote')
  const head = (await api('GET', `/opportunities/${opp.oppId}`)).data
  check('K4: the headline is that quote\'s Base TCV on today\'s settings', head.total_contract_value === expected60.tcv, `${head.total_contract_value} vs ${expected60.tcv}`)

  // ── K5 ──
  section('K5')
  await open(); await tab('term')
  await sleepless(page, () => /as V1\.0 for approval$/.test(document.querySelector('#opp-tab-term [data-testid="tq-submit"]')?.textContent.trim() ?? ''))
  const submitLabel = await page.$eval('#opp-tab-term [data-testid="tq-submit"]', (e) => e.textContent.trim())
  await page.click('#opp-tab-term [data-testid="tq-submit"]')
  let issued = null
  for (let i = 0; i < 60 && !issued; i++) { issued = (await versionsOf()).find((v) => v.status === 'issued') ?? null; if (!issued) await new Promise((r) => setTimeout(r, 500)) }
  check('K5: Submit, from the click, submits V0.1 as V1.0, frozen as a term quote', submitLabel === 'Submit V0.1 as V1.0 for approval' && issued?.major === 1 && issued?.frozen_figures?.kind === 'term_quote'
    && issued?.frozen_figures?.page?.ask?.baseTcv === expected60.tcv, `${submitLabel}; ${issued?.major}.${issued?.minor} ${issued?.frozen_figures?.kind}`)

  // ── K6 ──
  section('K6')
  // TIDY_1 PM2 SUPERSEDES artboard 3's line: on a term-priced deal the
  // Custom pricing tab is not shown at all, and no pane can be opened from it.
  await open()
  const k6 = await page.evaluate(() => {
    const b = document.querySelector('#opp-detail-tabs [data-opp-tab="commercial"]')
    return { exists: !!b, shown: b ? getComputedStyle(b).display !== 'none' : null, label: b?.textContent.trim(),
      paneShown: getComputedStyle(document.getElementById('opp-tab-commercial')).display !== 'none' }
  })
  check('K6: the Custom pricing tab exists and is NOT shown on a term-priced deal (computed style)', k6.exists && k6.shown === false, JSON.stringify(k6))
  check('K6: and its pane is not displayed', k6.paneShown === false, JSON.stringify(k6))

  // ── K7 ──
  section('K7')
  await page.evaluate((id) => navigate('opportunity-approval', id), opp.oppId)
  const askShown = await sleepless(page, (t) => document.querySelector('[data-testid="tq-ask-base"]')?.textContent.trim() === t, money(expected60.tcv), 30000)
  const card = cashFlowCard(expected60.quote)
  const cf = await page.evaluate(() => ({
    peak: document.querySelector('[data-testid="tq-cf-peak"]')?.textContent.trim(),
    payback: document.querySelector('[data-testid="tq-cf-payback"]')?.textContent.trim(),
    fx: document.querySelector('[data-testid="tq-cf-factoring"]')?.textContent.trim(),
    chips: [...document.querySelectorAll('[data-testid="tq-ask"] .tq-chip')].map((c) => c.textContent.trim()),
  }))
  check('K7: the approval page\'s term ask reads the frozen Base TCV', askShown)
  check('K7: the Cash flow card, as ruled', cf.peak === (card.peakFunding?.text ?? card.noFundingNeed) && cf.payback === card.paybackText && cf.fx === 'PO factoring: off', JSON.stringify(cf))
  check('K7: the two chips', cf.chips.length === 2 && cf.chips.some((c) => /No deal discount: priced at list/.test(c)), JSON.stringify(cf.chips))

  // ── K8: V1.0 approved (admin fixture), then V2.0 under review ──
  section('K8')
  // Approval needs a person other than the requester; written by admin and
  // declared. The page reads the approval through the request's
  // frozen_version_id, which is the system's own join.
  const rec = must(await db.from('records').select('status').eq('id', opp.oppId).single(), 'record')
  const req = must(await db.from('transition_requests').insert({
    record_id: opp.oppId, record_type: 'opportunity', from_stage: rec.status, to_stage: rec.status, kind: 'review', status: 'approved',
    frozen_revision: issued.revision_number, frozen_version_id: issued.id, requested_by: session.user.id,
    closed_by: session.user.id, closed_at: new Date().toISOString(), close_reason: `${TAG}: V1.0 approved, admin fixture`,
  }).select('id').single(), 'approved review')
  must(await db.from('approvals').insert({ record_id: opp.oppId, stage: rec.status, revision_number: issued.revision_number, track: 'Commercial',
    tier: null, approver_id: session.user.id, decision: 'approved', comment: `${TAG} fixture`, decided_at: new Date().toISOString(), request_id: req.id }).select('id'), 'approval')
  await open(); await tab('term')
  await sleepless(page, () => !!document.querySelector('#opp-tab-term [data-testid="tp-units-safesight"]'))
  await typeInto('#opp-tab-term [data-testid="tp-units-safesight"]', '80')
  await typeInto('#opp-tab-term [data-testid="tq-reason"]', `${TAG} more cameras`)
  await page.click('#opp-tab-term [data-testid="tq-save"]')
  for (let i = 0; i < 60 && (await versionsOf()).length < 2; i++) await new Promise((r) => setTimeout(r, 500))
  await open(); await tab('term')
  await sleepless(page, () => /as V2\.0 for approval$/.test(document.querySelector('#opp-tab-term [data-testid="tq-submit"]')?.textContent.trim() ?? ''))
  await page.click('#opp-tab-term [data-testid="tq-submit"]')
  let v2 = null
  for (let i = 0; i < 60 && !v2; i++) { v2 = (await versionsOf()).find((v) => v.major === 2) ?? null; if (!v2) await new Promise((r) => setTimeout(r, 500)) }
  if (!v2) throw new Error(`K8 setup: no V2.0 was submitted; versions ${JSON.stringify((await versionsOf()).map((v) => `${v.major}.${v.minor} ${v.status}`))}`)
  await page.evaluate((id) => navigate('opportunity-approval', id), opp.oppId)
  const tableShown = await sleepless(page, () => !!document.querySelector('[data-testid="tq-changed"]'), null, 30000)
  const rows = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-testid^="tq-changed-"]')]
    .map((r) => [r.dataset.testid.replace('tq-changed-', ''), { changed: r.dataset.changed, cells: [...r.children].map((c) => c.textContent.trim()) }])))
  check('K8: two term versions: the what-changed table, not a bridge', tableShown && !!v2, `V2 ${v2?.major}.${v2?.minor}`)
  check('K8: SafeSight units changed 60 to 80; HEMIR unchanged and marked so', rows['units.safesight']?.changed === 'true' && rows['units.safesight']?.cells[1] === '60' && rows['units.safesight']?.cells[2] === '80'
    && rows['units.hemir']?.changed === 'false', JSON.stringify([rows['units.safesight'], rows['units.hemir']]))
  check('K8: Base TCV and margin carry their difference; the CF3 rows are present', /^[+-]\d/.test(rows.baseTcv?.cells[3] ?? '') && / pts$/.test(rows.margin?.cells[3] ?? '') && !!rows.peak && !!rows.factoring,
    JSON.stringify([rows.baseTcv, rows.margin, rows.peak?.cells, rows.factoring?.cells]))
  mkdirSync(SHOT_DIR, { recursive: true })
  for (const w of [1240, 1920]) { await page.setViewport({ width: w, height: 1000 }); await page.screenshot({ path: `${SHOT_DIR}/${TAG}-approval-${w}.png`, fullPage: true }) }
  await page.setViewport({ width: 1240, height: 1000 })

  // ── K9: factoring on, the tab against the standalone screen ──
  section('K9')
  const factoringOn = async (root) => {
    await page.click(`${root} [data-testid="tp-tab-payment"]`)
    await page.waitForSelector(`${root} [data-testid="tp-factoring-toggle"]`, { timeout: 10000 })
    await page.click(`${root} [data-testid="tp-factoring-toggle"]`)
    await page.waitForSelector(`${root} [data-testid="tp-fx-rate"]`, { timeout: 10000 })
    await typeInto(`${root} [data-testid="tp-fx-rate"]`, '1.0')
    await sleepless(page, (r) => !!document.querySelector(`${r} [data-testid="tp-cf-lowest"]`), root)
    return page.$eval(`${root} [data-testid="tp-cashflow"]`, (e) => e.innerText.replace(/\s+/g, ' ').trim()).catch(() => null)
  }
  await open(); await tab('term')
  await sleepless(page, () => !!document.querySelector('#opp-tab-term [data-testid="tp-units-safesight"]'))
  const tabCf = await factoringOn('#opp-tab-term')
  for (const w of [1240, 1920]) { await page.setViewport({ width: w, height: 1000 }); await page.screenshot({ path: `${SHOT_DIR}/${TAG}-tab-payment-factoring-${w}.png`, fullPage: true }) }
  await page.setViewport({ width: 1240, height: 1000 })
  await page.evaluate(() => navigate('term-pricing'))
  await page.waitForSelector('#view-term-pricing [data-testid="tp-units-safesight"]', { timeout: 20000 })
  await typeInto('#view-term-pricing [data-testid="tp-units-safesight"]', '80')
  await page.click('#view-term-pricing [data-testid="tp-ladder-120"]')
  const standCf = await factoringOn('#view-term-pricing')
  check('K9: factoring on, the tab\'s cash flow renders', !!tabCf && /Lowest balance with factoring/i.test(tabCf), (tabCf ?? '').slice(0, 120))
  check('K9: and equals the standalone screen\'s for the same inputs, character for character', !!tabCf && tabCf === standCf, `tab ${tabCf?.length} chars, standalone ${standCf?.length}`)

  // ── K10 ──
  section('K10')
  // TIDY_1 PM1 (John 2026-11-26) SUPERSEDES V2: the one switch is on the
  // Reference tab, in Key Dates. K1 (2026-11-25): the control is read and made
  // to be live before it is clicked. The TIMINGS are K10's re-measure from the
  // click: how long the switch sits disabled after it is pressed.
  await open(); await tab('reference')
  const switchLive = (s) => { const e = document.querySelector(s); return !!e && !e.disabled }
  // K10 STARTS CLEAN (John, the TIDY_1 close, 2026-11-27). K9 leaves the Term
  // quote tab with unsaved edits (factoring on, a rate typed), so a click on
  // Custom here opens "Discard unsaved changes?" first: measured at the close,
  // closed before the click and open 2ms after it, and the gate's 45,601ms
  // was time spent behind it. So the first click is that dialogue's, and its
  // Discard throws K9's edits away (not a reload); the switch then goes back
  // to Term pricing with nothing unsaved, and K10's timings below are from a
  // click on a clean tab.
  const dlgOpen = () => { const d = document.getElementById('discard-confirm-modal'); return !!d && !d.classList.contains('hidden') && getComputedStyle(d).display !== 'none' }
  const savedBefore = (await recordPayload()).payload?.termQuote ?? null
  const dlgBefore = await page.evaluate(dlgOpen)
  const clickedDirty = await clickWhenLive('#ref-root [data-testid="pm-commercials"]', 'K10 start, over K9\'s edits')
  const tD = Date.now()
  const dlgMs = clickedDirty ? await page.waitForFunction(dlgOpen, { timeout: 5000 }).then(() => Date.now() - tD, () => null) : null
  const dlgHeading = await page.$eval('#discard-confirm-heading', (e) => e.textContent.trim()).catch(() => null)
  check('K10 start: over K9\'s unsaved edits, the click on Custom opens "Discard unsaved changes?" (closed before the click, open after it)',
    !dlgBefore && dlgMs !== null && dlgHeading === 'Discard unsaved changes?', JSON.stringify({ dlgBefore, dlgMs, dlgHeading }))
  await page.click('#discard-confirm-discard')
  let mStart = null
  for (let i = 0; i < 40; i++) { mStart = (await recordPayload()).payload?.pricingMethod; if (mStart === 'commercials') break; await new Promise((r) => setTimeout(r, 500)) }
  const dlgGone = await sleepless(page, () => { const d = document.getElementById('discard-confirm-modal'); return !!d && d.classList.contains('hidden') }, null, 10000)
  const savedAfter = (await recordPayload()).payload?.termQuote ?? null
  check('K10 start: Discard closes it and the switch lands (pricingMethod commercials); the saved term quote is unchanged, so K9\'s edits were never written',
    dlgGone && mStart === 'commercials' && !!savedBefore && JSON.stringify(savedAfter) === JSON.stringify(savedBefore), `${dlgGone} ${mStart} saved quote ${savedBefore ? 'present' : 'absent'}, ${JSON.stringify(savedAfter) === JSON.stringify(savedBefore) ? 'unchanged' : 'CHANGED'}`)
  // Which option the switch shows as chosen, read when the Discard's write has
  // LANDED in the database, and then how long until it shows Custom: the
  // switch ignores a click on the option it shows as chosen, so the reset
  // click waits for the screen to say Custom, as a person would see it.
  const pressed = () => ['term_quote', 'commercials'].filter((k) => document.querySelector(`#ref-root [data-testid="pm-${k}"]`)?.getAttribute('aria-pressed') === 'true')
  const pressedAtLanding = await page.evaluate(pressed)
  const tP = Date.now()
  const showsCustom = await page.waitForFunction(() => document.querySelector('#ref-root [data-testid="pm-commercials"]')?.getAttribute('aria-pressed') === 'true', { timeout: 30000 }).then(() => Date.now() - tP, () => null)
  console.log(`READ  K10 start: the switch when Discard's write had landed: ${JSON.stringify({ pressedAtLanding, msUntilItShowsCustom: showsCustom })}`)
  const clickedReset = await clickWhenLive('#ref-root [data-testid="pm-term_quote"]', 'K10 start, back to Term pricing')
  for (let i = 0; clickedReset && i < 40; i++) { mStart = (await recordPayload()).payload?.pricingMethod; if (mStart === 'term_quote') break; await new Promise((r) => setTimeout(r, 500)) }
  await new Promise((r) => setTimeout(r, 300))
  check('K10 start: back on Term pricing with nothing unsaved, and no dialogue asked', clickedReset && mStart === 'term_quote' && !(await page.evaluate(dlgOpen)), `${mStart}`)
  await page.waitForFunction(switchLive, { timeout: 30000 }, '#ref-root [data-testid="pm-commercials"]').catch(() => {})
  const startedOn = (await recordPayload()).payload?.pricingMethod
  const clickedComm = await clickWhenLive('#ref-root [data-testid="pm-commercials"]', 'K10 pm-commercials')
  const t0 = Date.now()
  let m = null
  for (let i = 0; clickedComm && i < 40; i++) { m = (await recordPayload()).payload?.pricingMethod; if (m === 'commercials') break; await new Promise((r) => setTimeout(r, 500)) }
  const shownAfter = await sleepless(page, () => {
    const show = (k) => { const b = document.querySelector(`#opp-detail-tabs [data-opp-tab="${k}"]`); return !!b && getComputedStyle(b).display !== 'none' }
    return show('commercial') && !show('term')
      && document.querySelector('#opp-detail-tabs [data-opp-tab="commercial"]')?.textContent.trim() === 'Custom pricing'
      && document.querySelector('#ref-root [data-testid="pm-commercials"]')?.getAttribute('aria-pressed') === 'true'
  })
  const liveAgain = await page.waitForFunction(switchLive, { timeout: 30000 }, '#ref-root [data-testid="pm-term_quote"]').then(() => Date.now() - t0, () => null)
  console.log(`  K10 timing: the switch was live again ${liveAgain}ms after the click to Custom`)
  // From term_quote, stored, or the write it claims could not be the click's.
  check('K10: choosing Custom on the Reference tab writes pricingMethod; Custom pricing is shown and Term quote is not', startedOn === 'term_quote' && clickedComm && m === 'commercials' && shownAfter, `started on ${startedOn}; clicked ${clickedComm}; ${m} ${shownAfter}; PATCHes ${JSON.stringify(patches.slice(-3))}`)
  check('K10: the switch is live again within 10s of the click (re-measured from the click)', liveAgain !== null && liveAgain < 10000, `${liveAgain}ms`)
  const clickedBack = await clickWhenLive('#ref-root [data-testid="pm-term_quote"]', 'K10 pm-term_quote')
  const t1 = Date.now()
  for (let i = 0; clickedBack && i < 40; i++) { m = (await recordPayload()).payload?.pricingMethod; if (m === 'term_quote') break; await new Promise((r) => setTimeout(r, 500)) }
  const backShown = await sleepless(page, () => {
    const show = (k) => { const b = document.querySelector(`#opp-detail-tabs [data-opp-tab="${k}"]`); return !!b && getComputedStyle(b).display !== 'none' }
    return show('term') && !show('commercial')
  })
  const liveBack = await page.waitForFunction(switchLive, { timeout: 30000 }, '#ref-root [data-testid="pm-commercials"]').then(() => Date.now() - t1, () => null)
  console.log(`  K10 timing: the switch was live again ${liveBack}ms after the click back to Term pricing`)
  check('K10: and back to Term pricing from the same switch; Term quote is shown again', m === 'term_quote' && backShown, `${m} ${backShown}`)
  check('K10: live again within 10s of that click too', liveBack !== null && liveBack < 10000, `${liveBack}ms`)

  // ── K10b and K10c: what the screen shows after a method write (John's ruling
  // on the switch finding, TIDY_1 close, 2026-11-27). The shown method is the
  // value the record's own ACCEPTED write returned (Architecture 13), on the
  // switch, the pricing tab and the header's Pricing cell alike.
  const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)))
  // One sample of the three displays, the switch's state and its error line.
  // Each display is read as a method, so the three compare to the database's
  // own value; anything else reads as itself and agrees with nothing.
  const shownState = () => {
    const pressed = ['term_quote', 'commercials'].filter((k) => document.querySelector(`#ref-root [data-testid="pm-${k}"]`)?.getAttribute('aria-pressed') === 'true')
    const vis = (k) => { const b = document.querySelector(`#opp-detail-tabs [data-opp-tab="${k}"]`); return !!b && !b.hidden && getComputedStyle(b).display !== 'none' }
    const tab = vis('term') && !vis('commercial') ? 'term_quote' : vis('commercial') && !vis('term') ? 'commercials' : `term ${vis('term')}, commercial ${vis('commercial')}`
    const fig = [...document.querySelectorAll('#opp-headline .ohl-figure')].find((f) => f.querySelector('.ohl-label')?.textContent.trim() === 'Pricing')
    const hv = fig?.querySelector('.ohl-value')?.textContent.trim() ?? null
    const header = hv === 'Term pricing' ? 'term_quote' : hv === 'Custom' ? 'commercials' : `header ${hv}`
    const sw = pressed.length === 1 ? pressed[0] : `pressed [${pressed.join(',')}]`
    const enabled = ['term_quote', 'commercials'].every((k) => document.querySelector(`#ref-root [data-testid="pm-${k}"]`)?.disabled === false)
    const err = document.querySelector('#ref-root [data-testid="pm-error"]')?.textContent.trim() ?? null
    return { sw, tab, header, enabled, err }
  }
  const agrees = (s, m) => s.sw === m && s.tab === m && s.header === m
  // A screen loop every 100ms, and a database loop as fast as a read allows,
  // each sample stamped on this process's clock, so the response timestamps
  // in `patches` mark the acceptances on the same clock.
  const sampleBoth = () => {
    const screen = [], dbs = []
    let on = true
    const a = (async () => { while (on) { const t = Date.now(); screen.push({ t, ...(await page.evaluate(shownState)) }); await sleep(100 - (Date.now() - t)) } })()
    const b = (async () => { while (on) { const t = Date.now(); const pm = (await recordPayload()).payload?.pricingMethod ?? null; dbs.push({ t, pm }); await sleep(100 - (Date.now() - t)) } })()
    return { screen, dbs, stop: async () => { on = false; await Promise.all([a, b]) } }
  }
  const liveSel = (sel) => page.waitForFunction(liveState, { timeout: 10000, polling: 20 }, sel, true).then(() => true, () => false)

  // ── K10b: the quick round trip ──
  section('K10b')
  const rtStart = (await recordPayload()).payload?.pricingMethod
  await liveSel('#ref-root [data-testid="pm-commercials"]')
  const pRt = patches.length
  const rtS = sampleBoth()
  const c1 = Date.now()
  await page.click('#ref-root [data-testid="pm-commercials"]')
  // Straight back: the moment the other option will take a click.
  const back = await liveSel('#ref-root [data-testid="pm-term_quote"]')
  // WHEN AN ACCEPTANCE HAPPENED, on this process's clock: the earlier of the
  // PATCH response's stamp and the moment the switch was seen live. The switch
  // enables only once the page has the accepted answer, and this process can
  // handle the response event AFTER it has seen the switch go live, so the
  // stamp alone can postdate the window it opens (measured: an empty first
  // window with the product right).
  const live1 = Date.now()
  // One sample in the gap between the first acceptance and the second click,
  // stamped AFTER it is read, so the first window cannot be empty.
  { const s = await page.evaluate(shownState); rtS.screen.push({ t: Date.now(), ...s }) }
  const c2 = Date.now()
  if (back) await page.click('#ref-root [data-testid="pm-term_quote"]')
  const back2 = back && await liveSel('#ref-root [data-testid="pm-commercials"]')
  const live2 = back2 ? Date.now() : Infinity
  await sleep(6000)
  await rtS.stop()
  const rtPatches = patches.slice(pRt).filter((p) => (p.sent ?? '').includes('pricingMethod'))
  const rtEnd = (await recordPayload()).payload?.pricingMethod
  console.log(`READ  K10b: second click ${c2 - c1}ms after the first; PATCHes ${JSON.stringify(rtPatches.map((p) => ({ ms: p.at - c1, status: p.status, pm: p.pm })))}`)
  check('K10b: starting on Term pricing, Custom then straight back inside the old 2.5s window', rtStart === 'term_quote' && back && c2 - c1 < 2500, `${rtStart}; back ${back}; ${c2 - c1}ms`)
  check('K10b: two PATCHes, commercials then term_quote, both accepted; stored ends term_quote',
    rtPatches.length === 2 && rtPatches[0].pm === 'commercials' && rtPatches[1].pm === 'term_quote' && rtPatches.every((p) => p.status === 200) && rtEnd === 'term_quote',
    `${JSON.stringify(rtPatches.map((p) => [p.status, p.pm]))}; stored ${rtEnd}`)
  const windows = rtPatches.length === 2
    ? [{ m: 'commercials', from: Math.min(rtPatches[0].at, live1), to: c2 }, { m: 'term_quote', from: Math.min(rtPatches[1].at, live2), to: Infinity }]
    : rtPatches.length === 1 ? [{ m: rtPatches[0].pm, from: rtPatches[0].at, to: Infinity }] : []
  for (const [i, w] of windows.entries()) {
    // The end is INCLUSIVE: the gap sample can share the second click's millisecond.
    const sIn = rtS.screen.filter((s) => s.t >= w.from && s.t <= w.to)
    const dIn = rtS.dbs.filter((d) => d.t >= w.from && d.t < w.to)
    const badS = sIn.filter((s) => !agrees(s, w.m) || s.err)
    const badD = dIn.filter((d) => d.pm !== w.m)
    check(`K10b: from acceptance ${i + 1} on (${w.m}), the switch, the tab and the header agree with the database at every 100ms sample`,
      sIn.length > 0 && dIn.length + (i === 0 ? 1 : 0) > 0 && !badS.length && !badD.length,
      `${sIn.length} screen and ${dIn.length} database samples; disagreeing screen ${JSON.stringify(badS.slice(0, 3).map((s) => ({ ms: s.t - c1, sw: s.sw, tab: s.tab, header: s.header, err: s.err })))}; disagreeing database ${JSON.stringify(badD.slice(0, 3).map((d) => ({ ms: d.t - c1, pm: d.pm })))}`)
  }

  // ── K10c: a refused write ──
  section('K10c')
  // THE INJECTION: request interception answers the page's own pricingMethod
  // PATCH with a 400 and a sentence of its own, so the refusal reaches the
  // product exactly as the route's would, and nothing on disk is touched. It
  // FIRES only if that request is seen and refused, which is asserted, and the
  // database must not move.
  const INJECTED = 'INJECTED refusal (K10c): the pricing method was not changed.'
  const rejBefore = await recordPayload()
  await liveSel('#ref-root [data-testid="pm-commercials"]')
  // Its precondition, named: a run that starts anywhere else cannot test a
  // refusal of the switch to Custom (Verification 14, the wrong reason).
  const rejStartShown = await page.evaluate(shownState)
  check('K10c start: on Term pricing, stored and shown', rejBefore.payload?.pricingMethod === 'term_quote' && agrees(rejStartShown, 'term_quote'), `${rejBefore.payload?.pricingMethod} ${JSON.stringify(rejStartShown)}`)
  let injected = 0
  const onReq = (q) => {
    if (q.method() === 'PATCH' && q.url().includes(`/opportunities/${opp.oppId}`) && (q.postData() ?? '').includes('pricingMethod') && injected === 0) {
      injected++
      void q.respond({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: INJECTED }) })
      return
    }
    void q.continue()
  }
  await page.setRequestInterception(true)
  page.on('request', onReq)
  const pRej = patches.length
  const rejS = sampleBoth()
  const c3 = Date.now()
  await page.click('#ref-root [data-testid="pm-commercials"]')
  const errShown = await sleepless(page, (t) => document.querySelector('#ref-root [data-testid="pm-error"]')?.textContent.trim() === t, INJECTED, 10000)
  await sleep(4000)
  await rejS.stop()
  page.off('request', onReq)
  await page.setRequestInterception(false)
  const rejAfter = await recordPayload()
  const rejPatches = patches.slice(pRej)
  const after = rejS.screen.filter((s) => s.t >= c3)
  const lastS = after.at(-1)
  check('K10c: the injection FIRED: the click\'s PATCH was seen and refused 400, and the database did not move',
    injected === 1 && rejPatches.length === 1 && rejPatches[0].status === 400 && rejAfter.revision_number === rejBefore.revision_number && rejAfter.payload?.pricingMethod === 'term_quote',
    `injected ${injected}; PATCHes ${JSON.stringify(rejPatches.map((p) => [p.status, p.body]))}; revision ${rejBefore.revision_number} -> ${rejAfter.revision_number}; stored ${rejAfter.payload?.pricingMethod}`)
  check('K10c: the switch, the tab and the header stay on Term pricing at every 100ms sample',
    after.length > 0 && after.every((s) => agrees(s, 'term_quote')),
    `${after.length} samples; off ${JSON.stringify(after.filter((s) => !agrees(s, 'term_quote')).slice(0, 3).map((s) => ({ ms: s.t - c3, sw: s.sw, tab: s.tab, header: s.header })))}`)
  check('K10c: the switch enables again, with the refusal\'s own sentence shown', errShown && !!lastS?.enabled && lastS?.err === INJECTED, JSON.stringify(lastS))

  // ── K11: the TAGGED FIXTURE draft, seeded by the service role ──
  section('K11')
  // Its snapshot is today's parameters with ONE value moved (SafeSight at 120
  // months, +10.00), so the banner has exactly one thing to say. Live
  // settings are not touched; the difference lives only in the fixture row.
  const stored = structuredClone(today.params)
  const was = stored.PRICE_LADDER_BY_PRODUCT.safesight['120']
  const moved = (Number(was) * 100 + 1000)
  stored.PRICE_LADDER_BY_PRODUCT.safesight['120'] = `${Math.floor(moved / 100)}.${String(moved % 100).padStart(2, '0')}`
  const latest = await recordPayload()
  const fixtureDraft = must(await db.rpc('insert_deal_sheet_version', {
    p_record_id: opp.oppId, p_expected_revision: latest.revision_number, p_reason: `${TAG} FIXTURE draft, stored snapshot differs from today's`,
    // TIDY_1 CT1: a version's inputs are the ENGINE input, the record's quote at its duration.
    p_inputs: recordTermQuote(latest.payload), p_rates: { params: stored, fixture: TAG }, p_sections: [], p_batch_id: null,
    p_created_by: session.user.id, p_created_by_email: null, p_kind: 'term_quote',
  }), 'fixture draft')
  const savedTcv = termQuoteValue(recordTermQuote(latest.payload), stored).tcv
  const todayTcv = termQuoteValue(recordTermQuote(latest.payload), today.params).tcv
  const diff = Math.round((todayTcv - savedTcv) * 100)
  await open(); await tab('term')
  const banner = await sleepless(page, () => !!document.querySelector('#opp-tab-term [data-testid="tq-reopened"]'))
  const b = await page.evaluate(() => Object.fromEntries(['saved', 'today', 'diff', 'moved'].map((k) => [k, document.querySelector(`[data-testid="tq-reopened-${k}"]`)?.textContent.trim()])))
  check('K11: the reopened-draft banner shows for the fixture draft', banner && fixtureDraft?.status === 'draft')
  check('K11: saved, today and the difference, priced by the engine on each snapshot', b.saved === money(savedTcv) && b.today === money(todayTcv)
    && b.diff === `${diff >= 0 ? '+' : '-'}${centsMoney(BigInt(Math.abs(diff)))}`, JSON.stringify(b))
  check('K11: and what moved, in plain words', b.moved === whatMovedSentence(whatMoved(stored, today.params)), b.moved)
  for (const w of [1240, 1920]) { await page.setViewport({ width: w, height: 1000 }); await page.screenshot({ path: `${SHOT_DIR}/${TAG}-tab-reopened-${w}.png`, fullPage: true }) }
  await page.setViewport({ width: 1240, height: 1000 })

  // ── K12: the win (admin stage write and an approved raise, declared) ──
  section('K12')
  must(await db.from('transition_requests').insert({
    record_id: opp.oppId, record_type: 'opportunity', from_stage: rec.status, to_stage: 'Closed Won', kind: 'transition', status: 'approved',
    frozen_revision: v2.revision_number, frozen_version_id: v2.id, requested_by: session.user.id,
    closed_by: session.user.id, closed_at: new Date().toISOString(), close_reason: `${TAG}: the win, admin fixture`,
  }).select('id').single(), 'approved raise')
  must(await db.from('records').update({ status: 'Closed Won' }).eq('id', opp.oppId).select('id').single(), 'the win')
  const v2row = (await versionsOf()).find((v) => v.id === v2.id)
  await open(); await tab('term')
  const wonShown = await sleepless(page, (t) => document.querySelector('#opp-tab-term [data-testid="tq-won"] b')?.textContent.trim() === t, CLOSED_WON_PRICING_REFUSAL)
  // PM1: the switch is on the Reference tab, and disabled there at Closed Won.
  const lock = await page.evaluate(() => ({
    term: document.querySelector('#ref-root [data-testid="pm-term_quote"]')?.disabled,
    comm: document.querySelector('#ref-root [data-testid="pm-commercials"]')?.disabled,
    save: !!document.querySelector('#opp-tab-term [data-testid="tq-save"]'),
    submit: !!document.querySelector('#opp-tab-term [data-testid="tq-submit"]'),
    base: document.querySelector('#opp-tab-term [data-testid="tq-won-base"]')?.textContent.trim(),
  }))
  check('K12: the won banner in the refusal\'s exact words', wonShown)
  check('K12: the selector disabled, no save, no submit', lock.term === true && lock.comm === true && !lock.save && !lock.submit, JSON.stringify(lock))
  check('K12: the won version\'s frozen Base TCV', lock.base === money(v2row?.frozen_figures?.page?.ask?.baseTcv), `${lock.base} vs ${v2row?.frozen_figures?.page?.ask?.baseTcv}`)
  for (const w of [1240, 1920]) { await page.setViewport({ width: w, height: 1000 }); await page.screenshot({ path: `${SHOT_DIR}/${TAG}-tab-won-${w}.png`, fullPage: true }) }

  check('no uncaught page error', pageErrors.length === 0, pageErrors.join(' | '))
} finally {
  section('teardown')
  await browser?.close()
  await tearDown(TAG)
  printSections()
}
const failed = results.filter((x) => !x).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(failed ? 1 : 0)
