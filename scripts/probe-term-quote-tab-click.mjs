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
//   K10b a quick round trip, Custom then straight back, the second click
//        accepted after acceptance 1 and before reload 1 lands (made certain
//        by holding reload 1's answer back): two PATCHes, and from each
//        acceptance on the switch, the tab and the header agree with the
//        database at every 100ms sample
//   K10c a refused write (injected by interception, the page's own request
//        refused 400): the display stays on the old method, enabled, with the error
//   K10d across records: a Custom record then a Term one, and the reverse;
//        from the second record's first paint all three displays show its method
//   K11 the reopened-draft banner, from a TAGGED FIXTURE draft whose stored
//       snapshot differs from today's, seeded by the service role (V4)
//   K12 the Closed Won lock (V6): the server refuses the change; and with the
//       Reference panel's own record GET held through the reveal, the switch is
//       disabled at every frame a person can see from the Reference click
//
// Settings are READ, never written. Fixtures by admin write are declared at
// each one (Verification 47's clause): the approval of V1.0 and the win need a
// second person or a stage the account cannot reach, and the surface reads
// the state, not how it arrived. Teardown by tag.
import { loadPuppeteer } from './lib/puppeteer.mjs'
import { api, ApiError } from './api-client.mjs'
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
// K10d's Custom-priced record, its own tagged fixture.
const oppX = await freshOpportunity(`${TAG}x`, { pricingMethod: 'commercials' })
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
    patches.push({ at, status: r.status(), pm: body?.payload?.pricingMethod ?? null, rev: body?.revision_number ?? null, body: JSON.stringify(body?.error ?? body?.payload?.pricingMethod ?? '').slice(0, 160), sent: r.request().postData()?.slice(0, 120) })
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
    // canEdit: the shell's door (window.canEditFields) at this moment, one of the
    // switch's three disabling inputs, so a control held disabled carries the
    // cause's own answer (Verification 14; the K10 start finding, 2026-11-30).
    // `terms`: the three inputs AS THE BUTTON WAS RENDERED WITH THEM, read from
    // the component's own props through React's fiber (PricingMethodRow's
    // { pricing, canEdit }), because the door asked NOW can differ from the
    // value the last render used (John's ruling 2 on the close-3 red).
    // THE CURRENT FIBER, not the node's own: `__reactFiber$` is set when the
    // node is created and a later render may live in its ALTERNATE, so the first
    // build read one render stale (measured: notCanEdit true on an enabled
    // button). The current one is the fiber whose props ARE the node's current
    // `__reactProps$`. `reactDisabled` is React's own `disabled` prop beside the
    // DOM's, so a button disabled by something outside React is visible as such,
    // and `consistent` checks the three terms against React's prop.
    let terms = null
    const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'))
    const pk = Object.keys(el).find((k) => k.startsWith('__reactProps$'))
    const props = pk ? el[pk] : null
    let cur = fk ? el[fk] : null
    if (cur && props && cur.memoizedProps !== props && cur.alternate?.memoizedProps === props) cur = cur.alternate
    for (let f = cur; f; f = f.return) {
      const p = f.memoizedProps
      if (p && p.pricing && 'canEdit' in p) {
        terms = { pricingDisabled: !!p.pricing.disabled, busy: !!p.pricing.busy, notCanEdit: !p.canEdit, currentFiber: !!props && cur.memoizedProps === props }
        break
      }
    }
    if (terms) {
      terms.reactDisabled = props ? !!props.disabled : null
      terms.consistent = terms.reactDisabled === (terms.pricingDisabled || terms.busy || terms.notCanEdit)
    }
    return { present: true, disabled: el.disabled, onTop, hit: name(hit), at: [Math.round(cx), Math.round(cy)], viewport: [innerWidth, innerHeight], oppLoads: window.__oppLoadsInFlight?.() ?? null, canEdit: window.canEditFields?.() ?? null, terms }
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

  // ── K10b: the quick round trip, MADE DETERMINISTIC (John's ruling 2 on the
  // merged-gate red, 2026-11-29) ──
  //
  // THE CLAIM IS ABOUT ORDER, NOT MILLISECONDS: the second click is accepted
  // AFTER acceptance 1 and BEFORE reload 1 lands. The first version of this
  // check read "click to click under 2500ms", which made it depend on how long
  // the first write took, and the merged gate went red at 2636ms with every
  // product check passing.
  //
  // THE ORDER IS MADE CERTAIN BY HOLDING RELOAD 1 BACK. Reload 1 is the
  // record GET the page sends after acceptance 1. It is answered by the server
  // straight away (this process asks for it through scripts/api-client.mjs, as the same user, so the
  // answer is the record AS IT WAS, Custom at the first write's revision), and
  // that answer is handed to the page only once the second PATCH has been
  // accepted. So reload 1 lands late and stale, which is the race clause 3 is
  // about, every run rather than on a slow afternoon.
  //
  // The precondition reads the order from the page's own requests, in the
  // order this process saw them. No fixed millisecond threshold anywhere in
  // K10b. K10B_NO_HOLD=1 skips the hold and waits for reload 1 to land before
  // the second click: the precondition must then FIRE (its red-first run).
  section('K10b')
  const HOLD = process.env.K10B_NO_HOLD !== '1'
  const rtStart = (await recordPayload()).payload?.pricingMethod
  await liveSel('#ref-root [data-testid="pm-commercials"]')
  // K10b STARTS SETTLED: no record load in flight, read from the page's own
  // count and from this process's list of the page's requests. Measured
  // without this: a reload left over from K10 (revision 9) landed after
  // acceptance 1, moved the page's revision holder back to 9, and the second
  // switch's PATCH was refused 409 and retried. That is a product finding,
  // reported on its own; here it is a variable this test does not control,
  // and the ruling asks for a deterministic test of ONE order.
  const startSettled = await page.waitForFunction(() => (window.__oppLoadsInFlight?.() ?? 0) === 0, { timeout: 20000 }).then(() => true, () => false)
    && await (async () => { const end = Date.now() + 20000; while ([...inFlight.values()].some((k) => k === `GET /api/opportunities/${opp.oppId}`) && Date.now() < end) await sleep(20); return ![...inFlight.values()].some((k) => k === `GET /api/opportunities/${opp.oppId}`) })()
  const recPath = `/api/opportunities/${opp.oppId}`
  const isMethodPatch = (q) => q.method() === 'PATCH' && new URL(q.url()).pathname === recPath && (q.postData() ?? '').includes('pricingMethod')
  const isRecordGet = (q) => q.method() === 'GET' && new URL(q.url()).pathname === recPath
  const events = []
  const ev = (name, extra = {}) => { events.push({ name, t: Date.now(), ...extra }) }
  let patchesSent = 0, acceptances = 0, reload1 = null, heldAnswer = null, released = false
  const gets = []
  const release = () => {
    if (!heldAnswer || released) return
    released = true
    ev('reload 1 released')
    void reload1.respond(heldAnswer)
  }
  // Forwarded through the one HTTP client, scripts/api-client.mjs, as the same
  // signed-in user the page runs as (both read session-ref.json). A refusal is
  // handed to the page exactly as it came, so a non-2xx is caught by name here
  // rather than thrown.
  const forward = async (method, body) => {
    try { const r = await api(method, `/opportunities/${opp.oppId}`, body); return { status: r.status, data: r.data } }
    catch (e) { if (e instanceof ApiError) return { status: e.status, data: e.body }; throw e }
  }
  // BOTH PATCHES ARE ANSWERED THROUGH THIS PROCESS TOO, so "acceptance n" is
  // stamped at the moment the page is handed the accepted answer. Puppeteer's
  // own response event is not that moment: measured on the red-first run, the
  // page had sent the write's reload a second before this process saw the
  // PATCH's response event.
  const onRtReq = (q) => {
    if (isMethodPatch(q)) {
      patchesSent++
      const n = patchesSent
      ev(`patch ${n} sent`)
      void (async () => {
        const res = await forward('PATCH', JSON.parse(q.postData() ?? '{}'))
        if (res.status === 200) { acceptances++; ev(`acceptance ${acceptances}`) } else ev(`patch ${n} refused`, { status: res.status })
        await q.respond({ status: res.status, contentType: 'application/json', body: JSON.stringify(res.data) })
        if (acceptances >= 2) release()
      })()
      return
    }
    if (isRecordGet(q)) {
      gets.push(q)
      ev(`record GET ${gets.length} sent`)
      if (acceptances >= 1 && !reload1) {
        reload1 = q
        ev('reload 1 sent')
        if (HOLD) {
          void (async () => {
            const res = await forward('GET')
            ev('reload 1 answered by the server', { status: res.status, rev: res.data?.latest_revision_number ?? null, pm: res.data?.payload?.pricingMethod ?? null })
            heldAnswer = { status: res.status, contentType: 'application/json', body: JSON.stringify(res.data) }
            if (acceptances >= 2) release()
          })()
          return
        }
      }
    }
    void q.continue()
  }
  const onRtRes = (r) => { if (r.request() === reload1 && !HOLD) ev('reload 1 answered by the server', { status: r.status() }) }
  const onRtDone = (q) => { if (q === reload1) ev('reload 1 landed') }
  const stale = []
  const onRtConsole = (m) => { if (m.text().includes('[pricing-method]')) stale.push(m.text()) }
  await page.setRequestInterception(true)
  page.on('request', onRtReq)
  page.on('response', onRtRes)
  page.on('requestfinished', onRtDone)
  page.on('console', onRtConsole)
  const until = async (pred) => { const end = Date.now() + 20000; while (!pred() && Date.now() < end) await sleep(20); return pred() }
  const pRt = patches.length
  const rtS = sampleBoth()
  const c1 = Date.now()
  ev('click 1')
  await page.click('#ref-root [data-testid="pm-commercials"]')
  // Straight back: the moment the other option will take a click.
  const back = await liveSel('#ref-root [data-testid="pm-term_quote"]')
  // WHEN AN ACCEPTANCE HAPPENED, on this process's clock: the earlier of the
  // moment this process handed the page the accepted answer and the moment the
  // switch was seen live.
  const live1 = Date.now()
  // With the hold, the second click waits for the SERVER's answer to reload 1
  // (not for the page to have it), so that answer predates the second write
  // and is the record at the first write's revision. Measured without this
  // wait: the server answered reload 1 after the second PATCH was sent, which
  // is the order the precondition refuses. The red-first run: no hold, and
  // reload 1 lands BEFORE the second click.
  if (HOLD) await until(() => events.some((e) => e.name === 'reload 1 answered by the server'))
  else await until(() => events.some((e) => e.name === 'reload 1 landed'))
  // One sample in the gap between the first acceptance and the second click,
  // stamped AFTER it is read, so the first window cannot be empty.
  { const s = await page.evaluate(shownState); rtS.screen.push({ t: Date.now(), ...s }) }
  const c2 = Date.now()
  ev('click 2')
  if (back) await page.click('#ref-root [data-testid="pm-term_quote"]')
  const back2 = back && await liveSel('#ref-root [data-testid="pm-commercials"]')
  const live2 = back2 ? Date.now() : Infinity
  // Settled, read from real state: reload 1 has landed, a later record GET
  // (reload 2) has finished, and the page has no load in flight. Then ten more
  // screen samples, so the settled screen is in the windows too.
  const settled = await until(() => events.some((e) => e.name === 'reload 1 landed') && gets.length >= 2)
    && await page.waitForFunction(() => (window.__oppLoadsInFlight?.() ?? 0) === 0, { timeout: 20000 }).then(() => true, () => false)
  const nSettled = rtS.screen.length
  await until(() => rtS.screen.length >= nSettled + 10)
  await rtS.stop()
  // The page's revision holder against the record, once settled: read, not asserted.
  const holderEnd = { page: await page.evaluate(() => window.__oppLoadedRevision?.() ?? null), record: (await recordPayload()).revision_number }
  release()
  page.off('request', onRtReq)
  page.off('response', onRtRes)
  page.off('requestfinished', onRtDone)
  page.off('console', onRtConsole)
  await page.setRequestInterception(false)
  const rtPatches = patches.slice(pRt).filter((p) => (p.sent ?? '').includes('pricingMethod'))
  const rtEnd = (await recordPayload()).payload?.pricingMethod
  console.log(`READ  K10b: hold ${HOLD ? 'ON' : 'SKIPPED'}; events ${JSON.stringify(events.map((e) => ({ e: e.name, ms: e.t - c1, ...(e.rev !== undefined ? { rev: e.rev, pm: e.pm } : {}) })))}`)
  console.log(`READ  K10b: PATCHes ${JSON.stringify(rtPatches.map((p) => ({ status: p.status, pm: p.pm, rev: p.rev })))}; settled ${settled}; revision holder at the end ${JSON.stringify(holderEnd)}; page log ${JSON.stringify(stale)}`)
  // THE PRECONDITION: the order of events, from the page's own requests.
  const ORDER = ['acceptance 1', 'reload 1 sent', 'reload 1 answered by the server', 'click 2', 'patch 2 sent', 'acceptance 2', 'reload 1 landed']
  const idx = ORDER.map((n) => events.findIndex((e) => e.name === n))
  const inOrder = idx.every((i) => i >= 0) && idx.every((i, k) => k === 0 || i > idx[k - 1])
  check('K10b: starting on Term pricing, the second click is accepted AFTER acceptance 1 and BEFORE reload 1 lands (the order of the page\'s own requests)',
    rtStart === 'term_quote' && startSettled && back && inOrder,
    `${rtStart}; settled at the start ${startSettled}; back ${back}; seen ${events.map((e) => e.name).join(' > ')}`)
  check('K10b: two PATCHes, commercials then term_quote, both accepted; stored ends term_quote',
    rtPatches.length === 2 && rtPatches[0].pm === 'commercials' && rtPatches[1].pm === 'term_quote' && rtPatches.every((p) => p.status === 200) && rtEnd === 'term_quote',
    `${JSON.stringify(rtPatches.map((p) => [p.status, p.pm]))}; stored ${rtEnd}`)
  // WHERE A WINDOW OPENS: the first screen sample, at or after this process
  // handed the page acceptance n, in which the switch is ENABLED. The switch
  // enables in the same step that shows the accepted method (clause 1), so that
  // sample is the page having the answer. The stamp alone is a few
  // milliseconds early, and a sample in that gap shows the old method on a
  // DISABLED switch, which clause 1 allows (measured once on the red-first
  // run). Every sample from the opening on must agree, enabled or not.
  const acceptedAt = (n) => events.find((e) => e.name === `acceptance ${n}`)?.t ?? Infinity
  const opensAt = (n, live) => rtS.screen.find((s) => s.t >= acceptedAt(n) && s.enabled)?.t ?? Math.min(acceptedAt(n), live)
  const windows = rtPatches.length === 2
    ? [{ m: 'commercials', from: opensAt(1, live1), to: c2 }, { m: 'term_quote', from: opensAt(2, live2), to: Infinity }]
    : rtPatches.length === 1 ? [{ m: rtPatches[0].pm, from: acceptedAt(1), to: Infinity }] : []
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

  // ── K10d: across records (John's ruling 3 on the merged-gate red, 2026-11-29) ──
  section('K10d')
  // The shown method is held per RECORD. Open a Custom-priced record, then a
  // Term-priced one: from the second record's FIRST PAINT, the switch, the tab
  // and the header all show Term pricing; then the reverse. The Custom record
  // is its own tagged fixture, created at setup (Verification 7's clause: two
  // claims needing a fixture in two states get one each); the Term record is
  // the main fixture, which K10c leaves on Term pricing.
  //
  // FIRST PAINT, measured on the page's own frames: a requestAnimationFrame
  // sampler installed BEFORE the navigation reads, every frame, which record
  // the Reference panel's name shows and what the three displays show. The
  // second record's first paint is the first frame whose name is that
  // record's, and every frame from it on must show its method. The sampler
  // must also have seen the first record's name, or the transition was not
  // inside the sampling and the claim is vacuous.
  await page.evaluate(`window.__k10dShown = ${shownState}`)
  const startFrames = () => {
    window.__k10dFrames = []
    window.__k10dOn = true
    const loop = () => {
      if (!window.__k10dOn) return
      window.__k10dFrames.push({ t: performance.now(), name: document.getElementById('ref-display-name')?.textContent.trim() ?? null, ...window.__k10dShown() })
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  }
  const stopFrames = () => { window.__k10dOn = false; return window.__k10dFrames }
  const methodOf = async (id) => must(await db.from('record_revisions').select('payload').eq('record_id', id)
    .order('revision_number', { ascending: false }).limit(1).single(), 'latest revision').payload?.pricingMethod ?? null
  const term = { id: opp.oppId, name: `${TAG} Opportunity`, m: 'term_quote' }
  const custom = { id: oppX.oppId, name: `${TAG}x Opportunity`, m: 'commercials' }
  const settledOn = (r) => page.waitForFunction((name, m) => {
    const s = window.__k10dShown()
    return document.getElementById('ref-display-name')?.textContent.trim() === name && s.sw === m && s.tab === m && s.header === m && (window.__oppLoadsInFlight?.() ?? 0) === 0
  }, { timeout: 20000 }, r.name, r.m).then(() => true, () => false)
  for (const [from, to] of [[custom, term], [term, custom]]) {
    const stored = { from: await methodOf(from.id), to: await methodOf(to.id) }
    await page.evaluate((id) => navigate('opportunity-detail', id), from.id)
    const onFrom = await settledOn(from)
    check(`K10d start: on the ${from.m} record, stored and shown; the ${to.m} record is stored ${to.m}`,
      onFrom && stored.from === from.m && stored.to === to.m, `settled ${onFrom}; stored ${JSON.stringify(stored)}`)
    await page.evaluate(startFrames)
    await page.evaluate((id) => navigate('opportunity-detail', id), to.id)
    const onTo = await settledOn(to)
    // Thirty more frames once settled, so the settled screen is sampled too.
    const n0 = await page.evaluate(() => window.__k10dFrames.length)
    await page.waitForFunction((n) => window.__k10dFrames.length >= n + 30, { timeout: 20000 }, n0).catch(() => {})
    const frames = await page.evaluate(stopFrames)
    const first = frames.findIndex((f) => f.name === to.name)
    const sawFrom = frames.slice(0, Math.max(first, 0)).some((f) => f.name === from.name)
    const fromFirst = first >= 0 ? frames.slice(first) : []
    const bad = fromFirst.filter((f) => !agrees(f, to.m))
    console.log(`READ  K10d ${from.m} -> ${to.m}: ${frames.length} frames; first paint of the second record at frame ${first}; ${fromFirst.length} frames from it on`)
    check(`K10d: ${from.m} record then the ${to.m} record: from the second record's first paint, the switch, the tab and the header all show ${to.m} at every frame`,
      onTo && sawFrom && fromFirst.length > 0 && !bad.length,
      `settled ${onTo}; saw the first record ${sawFrom}; ${fromFirst.length} frames; off ${JSON.stringify(bad.slice(0, 3).map((f) => ({ ms: Math.round(f.t - fromFirst[0].t), name: f.name, sw: f.sw, tab: f.tab, header: f.header })))}`)
  }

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
  // THE SERVER FIRST (John's K12 ruling, 2026-11-30, 2a): the switch's lock is
  // only worth asserting if the record refuses the change it stops. A pricing
  // method CHANGE through the API, refused 409 in the ruled words, and the
  // record's fingerprint does not move (Verification 40, a status is not a write).
  const k12Before = await recordPayload()
  const k12Other = k12Before.payload?.pricingMethod === 'commercials' ? 'term_quote' : 'commercials'
  const refused = await api('PATCH', `/opportunities/${opp.oppId}`, { payload: { pricingMethod: k12Other }, expected_revision: k12Before.revision_number },
    { expect: 409, because: 'K12: a Closed Won record refuses a pricing method change' }).catch((e) => ({ status: e.status ?? null, data: e.body ?? String(e.message) }))
  const k12After = await recordPayload()
  check('K12: the server refuses a pricing method change on the won record, 409 in the ruled words, and nothing is written',
    refused.status === 409 && refused.data?.error === CLOSED_WON_PRICING_REFUSAL
      && k12After.revision_number === k12Before.revision_number && k12After.payload?.pricingMethod === k12Before.payload?.pricingMethod,
    `${refused.status} ${JSON.stringify(refused.data).slice(0, 200)}; revision ${k12Before.revision_number} -> ${k12After.revision_number}; ${k12Before.payload?.pricingMethod} -> ${k12After.payload?.pricingMethod}`)

  // THE SCREEN AS A PERSON MEETS IT (2b). The Reference panel refreshed its
  // own copy of the record through a SECOND GET that nothing waits for, and
  // its lock read that copy: in 1 of 20 runs the GET landed 669ms after the
  // view was revealed and the switch was live on the won record for 636ms
  // (.verify/tidy-1/close3/k12-b-sampler-20.txt). THE ORDER IS MADE CERTAIN BY
  // HOLDING THAT GET until the person has clicked the Reference tab and thirty
  // frames have been read, so a lock sourced from it is caught every run
  // rather than on a slow afternoon (K10b's method). The shell's own GET, the
  // first, is never held: it is what the won banner reads.
  //
  // FROM THE FIRST FRAME: a requestAnimationFrame sampler installed BEFORE the
  // navigation. A frame counts only if a person can see it: the view is not
  // loading (`.is-loading > * { visibility: hidden }`) and the Reference panel
  // is shown. The first K12 read the switch's `disabled` while the panel was
  // hidden, which is what went red on the merged gate.
  const k12Frames = () => {
    window.__k12f = []; window.__k12on = true
    const loop = () => {
      if (!window.__k12on) return
      const t = document.querySelector('#ref-root [data-testid="pm-term_quote"]')
      const c = document.querySelector('#ref-root [data-testid="pm-commercials"]')
      window.__k12f.push({ t: performance.now(),
        loading: !!document.getElementById('view-opportunity-detail')?.classList.contains('is-loading'),
        ref: !document.getElementById('opp-tab-reference')?.classList.contains('hidden'),
        term: t ? t.disabled : null, comm: c ? c.disabled : null })
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  }
  const k12Path = `/api/opportunities/${opp.oppId}`
  let k12Gets = 0, k12Held = null, k12Released = false
  const k12Release = () => { if (k12Held && !k12Released) { k12Released = true; void k12Held.continue() } }
  const onK12Req = (q) => {
    if (q.method() === 'GET' && new URL(q.url()).pathname === k12Path && ++k12Gets === 2) { k12Held = q; return }
    void q.continue()
  }
  await page.setRequestInterception(true)
  page.on('request', onK12Req)
  await page.evaluate(k12Frames)
  await page.evaluate((id) => navigate('opportunity-detail', id), opp.oppId)
  const revealed = await sleepless(page, () => (window.__oppLoadsInFlight?.() ?? 1) === 0
    && !document.getElementById('view-opportunity-detail')?.classList.contains('is-loading'), undefined, 30000)
  // The person's first act: the Reference tab, where the switch is (PM1).
  await page.click('#opp-detail-tabs [data-opp-tab="reference"]')
  const onRef = await sleepless(page, () => !document.getElementById('opp-tab-reference')?.classList.contains('hidden'))
  const k12n0 = await page.evaluate(() => window.__k12f.length)
  await sleepless(page, (n) => window.__k12f.length >= n + 30, k12n0, 5000)
  const heldThrough = !!k12Held && !k12Released
  k12Release()
  // Then the panel's own load lands; read on until it has and thirty frames more.
  await sleepless(page, () => { const f = window.__k12f.at(-1); return f && f.term === true && f.comm === true && (window.__oppLoadsInFlight?.() ?? 1) === 0 }, undefined, 10000)
  const k12n1 = await page.evaluate(() => window.__k12f.length)
  await sleepless(page, (n) => window.__k12f.length >= n + 30, k12n1, 5000)
  const k12All = await page.evaluate(() => { window.__k12on = false; return window.__k12f })
  page.off('request', onK12Req)
  k12Release()
  await page.setRequestInterception(false)
  const seen = k12All.filter((f) => !f.loading && f.ref && f.term !== null && f.comm !== null)
  const live = seen.filter((f) => f.term === false || f.comm === false)
  console.log(`READ  K12: ${k12All.length} frames, ${seen.length} a person could see on the Reference tab; record GETs ${k12Gets}; the panel's own GET held through the reveal ${heldThrough}`)
  check('K12 precondition: the Reference panel\'s own record GET was held until after the view was revealed and the Reference tab clicked',
    revealed && onRef && heldThrough, `revealed ${revealed}; on Reference ${onRef}; GETs ${k12Gets}; held ${!!k12Held}`)
  check('K12: on the Reference tab, the pricing method switch is disabled at every frame a person can see',
    seen.length > 0 && live.length === 0,
    `${seen.length} frames seen; ${live.length} with the switch live; first live at ${live.length ? Math.round(live[0].t - seen[0].t) : '--'}ms from the first seen`)
  // Then the Term quote tab: the won banner, no save, no submit, the won base.
  await tab('term')
  const wonShown = await sleepless(page, (t) => document.querySelector('#opp-tab-term [data-testid="tq-won"] b')?.textContent.trim() === t, CLOSED_WON_PRICING_REFUSAL)
  const lock = await page.evaluate(() => ({
    save: !!document.querySelector('#opp-tab-term [data-testid="tq-save"]'),
    submit: !!document.querySelector('#opp-tab-term [data-testid="tq-submit"]'),
    base: document.querySelector('#opp-tab-term [data-testid="tq-won-base"]')?.textContent.trim(),
  }))
  check('K12: the won banner in the refusal\'s exact words', wonShown)
  check('K12: no save, no submit', !lock.save && !lock.submit, JSON.stringify(lock))
  check('K12: the won version\'s frozen Base TCV', lock.base === money(v2row?.frozen_figures?.page?.ask?.baseTcv), `${lock.base} vs ${v2row?.frozen_figures?.page?.ask?.baseTcv}`)
  for (const w of [1240, 1920]) { await page.setViewport({ width: w, height: 1000 }); await page.screenshot({ path: `${SHOT_DIR}/${TAG}-tab-won-${w}.png`, fullPage: true }) }

  check('no uncaught page error', pageErrors.length === 0, pageErrors.join(' | '))
} finally {
  section('teardown')
  await browser?.close()
  await tearDown([TAG, `${TAG}x`], { purge: true })
  printSections()
}
const failed = results.filter((x) => !x).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(failed ? 1 : 0)
