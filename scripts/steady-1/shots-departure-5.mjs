#!/usr/bin/env node
// STEADY_1 item 2, departure 5 (John 2026-12-10): "the screen must look
// exactly as before". Before-and-after screenshots of ONE unowned Opportunity
// at 1240, Reference and Commercials tabs.
//
//   BEFORE  the served tree as it was before item 2's fix: frontend/app.js and
//           frontend-react/dist/terminus-react.js from dda7a37, written into
//           the tree for the capture and restored byte-identical after.
//   AFTER   the working tree as built now, captured TWICE: two captures of one
//           unchanged tree are the noise floor (Verification 6; the page has a
//           live clock), so a before/after difference is read against it.
//
// Measure first, capture second (Verification 4): the inert class on every
// marked button, and the computed opacity, are read before each screenshot.
// Whole-page captures, never an element (the element capture perturbs the
// scroll bar). Snapshots keyed by full path, an in-flight marker, a restore
// proved by sha256 after use and on every stop (Verification 44).
import { loadPuppeteer } from '../lib/puppeteer.mjs'
import { freshOpportunity, tearDown, handOver, admin } from '../fixtures.mjs'
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const TAG = 'doorshots'
const OUT = '.verify/steady-1/i2/shots'
const SNAP = join(OUT, 'snapshots'), MARK = join(OUT, 'IN-FLIGHT')
const FILES = ['frontend/app.js', 'frontend-react/dist/terminus-react.js']
const BEFORE_REF = 'dda7a37'
const sha = (b) => createHash('sha256').update(b).digest('hex')
const key = (f) => f.replaceAll('/', '__')

if (existsSync(MARK)) { console.log(`REFUSED: ${MARK} exists; restore from ${SNAP} first`); process.exit(4) }
mkdirSync(SNAP, { recursive: true })
const now = new Map(FILES.map((f) => [f, readFileSync(f)]))
for (const f of FILES) {
  writeFileSync(join(SNAP, key(f)), now.get(f))
  if (sha(readFileSync(join(SNAP, key(f)))) !== sha(now.get(f))) { console.log(`STOP: snapshot of ${f}`); process.exit(4) }
}
const before = new Map(FILES.map((f) => [f, execFileSync('git', ['show', `${BEFORE_REF}:${f}`], { maxBuffer: 64 * 1024 * 1024 })]))
writeFileSync(MARK, new Date().toISOString())
const restore = () => {
  for (const f of FILES) writeFileSync(f, now.get(f))
  const bad = FILES.filter((f) => sha(readFileSync(f)) !== sha(now.get(f)))
  if (bad.length) { console.log(`RESTORE FAILED: ${bad.join(', ')}; marker left, restore from ${SNAP}`); process.exit(5) }
  rmSync(MARK)
  return FILES.map((f) => `restored ${f} sha256 ${sha(readFileSync(f)).slice(0, 16)}`)
}

const puppeteer = await loadPuppeteer('shots-departure-5.mjs')
const session = JSON.parse(readFileSync('session-ref.json', 'utf8'))
const REF = new URL(process.env.SUPABASE_URL).hostname.split('.')[0]
const db = admin()
const opp = await freshOpportunity(TAG, { pricingMethod: 'commercials' })
const { data: seat, error: seatErr } = await db.from('track_approvers').select('user_id')
  .eq('record_type', 'opportunity').neq('user_id', session.user.id).limit(1).maybeSingle()
if (seatErr || !seat?.user_id) { console.log('STOP: no second user'); restore(); await tearDown(TAG); process.exit(3) }
await handOver(opp.oppId, seat.user_id)

const report = []
let browser
let restored = null
try {
  browser = await puppeteer.launch({ headless: 'new' })
  const page = await browser.newPage()
  // Tall enough that the whole view is in ONE viewport: the page scrolls an
  // inner container, so a fullPage capture is only the viewport (Verification
  // 18), and the first run's 1600 cut off the pricing switch and key contacts.
  await page.setViewport({ width: 1240, height: 9000 })
  await page.goto('http://localhost:3000/', { waitUntil: 'networkidle0' })
  await page.evaluate((k, v) => localStorage.setItem(k, v), `sb-${REF}-auth-token`, JSON.stringify(session))

  const capture = async (label) => {
    // A fresh document each time, so the bundle on disk is the one measured.
    await page.goto('http://localhost:3000/', { waitUntil: 'networkidle0' })
    await page.evaluate((id) => navigate('opportunity-detail', id), opp.oppId)
    await page.waitForFunction(() => (window.__oppLoadsInFlight?.() ?? 1) === 0
      && !document.getElementById('view-opportunity-detail')?.classList.contains('is-loading')
      && !!document.querySelector('#opp-tab-reference [data-testid="pm-commercials"]')
      && !!document.querySelector('#opp-tab-commercial #btn-save-version'), { timeout: 30000 })
    const served = await page.evaluate(() => typeof window.applyReadOnlyControls === 'function'
      && /REACT_DOOR_ATTR/.test(window.applyReadOnlyControls.toString()))
    for (const tab of ['reference', 'commercial']) {
      await page.click(`#opp-detail-tabs [data-opp-tab="${tab}"]`)
      await page.waitForFunction((k) => !document.getElementById(`opp-tab-${k}`)?.classList.contains('hidden'), { timeout: 10000 }, tab)
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      await page.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0) })
      // MEASURE FIRST.
      const m = await page.evaluate((k) => {
        const ids = ['pm-term_quote', 'pm-commercials', 'cd-add-note-btn', 'cd-followup-save', 'kc-add', 'kc-add-contact', 'btn-save-version', 'btn-issue-version', 'btn-request-pricing-approval']
        const out = {}
        for (const n of ids) {
          const all = [...document.querySelectorAll(`[data-testid="${n}"], #${n}`)]
          const el = all.find((e) => !!e.offsetParent) ?? all[0]
          if (!el) { out[n] = 'absent'; continue }
          const visible = !!el.offsetParent && !el.closest('.hidden')
          const r = el.getBoundingClientRect()
          const inShot = visible && r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight
          out[n] = `${el.disabled ? 'disabled' : 'ENABLED'} ${el.classList.contains('is-inert-action') ? 'inert' : 'not-inert'} opacity ${getComputedStyle(el).opacity}${visible ? (inShot ? ` IN SHOT y ${Math.round(r.top)}` : ' SHOWN BUT OUTSIDE THE SHOT') : ' (not shown)'}`
        }
        return { tab: k, notMine: document.getElementById('view-opportunity-detail')?.classList.contains('is-not-mine') ?? null, controls: out }
      }, tab)
      report.push({ label, served: served ? 'new sweep' : 'old sweep', ...m })
      // CAPTURE SECOND: the whole page.
      await page.screenshot({ path: join(OUT, `${label}-${tab}-1240.png`), fullPage: true })
    }
  }

  for (const f of FILES) writeFileSync(f, before.get(f))
  if (FILES.some((f) => sha(readFileSync(f)) !== sha(before.get(f)))) throw new Error('the before files did not land')
  await capture('before')
  restored = restore()
  await capture('after-a')
  await capture('after-b')

  // Pixel comparison in the page: per pair, differing pixels and their box.
  const diff = async (a, b) => page.evaluate(async (x, y) => {
    const load = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src })
    const [ia, ib] = await Promise.all([load(x), load(y)])
    const w = Math.min(ia.width, ib.width), h = Math.min(ia.height, ib.height)
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const g = c.getContext('2d')
    g.drawImage(ia, 0, 0); const da = g.getImageData(0, 0, w, h).data
    g.clearRect(0, 0, w, h); g.drawImage(ib, 0, 0); const dbb = g.getImageData(0, 0, w, h).data
    let n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1
    for (let i = 0; i < da.length; i += 4) {
      if (Math.abs(da[i] - dbb[i]) + Math.abs(da[i + 1] - dbb[i + 1]) + Math.abs(da[i + 2] - dbb[i + 2]) > 6) {
        n++; const p = i / 4, px = p % w, py = (p - px) / w
        if (px < x0) x0 = px; if (py < y0) y0 = py; if (px > x1) x1 = px; if (py > y1) y1 = py
      }
    }
    return { sizes: `${ia.width}x${ia.height} vs ${ib.width}x${ib.height}`, differing: n, box: n ? `x ${x0}..${x1}, y ${y0}..${y1}` : 'none' }
  }, `data:image/png;base64,${readFileSync(a).toString('base64')}`, `data:image/png;base64,${readFileSync(b).toString('base64')}`)
  for (const tab of ['reference', 'commercial']) {
    const p = (l) => join(OUT, `${l}-${tab}-1240.png`)
    report.push({ compare: tab, noise_after_a_vs_after_b: await diff(p('after-a'), p('after-b')), before_vs_after: await diff(p('before'), p('after-a')) })
  }
} finally {
  await browser?.close()
  if (existsSync(MARK)) restored = restore()
  await tearDown(TAG)
}
const text = `${JSON.stringify(report, null, 2)}\n${(restored ?? []).join('\n')}\n`
writeFileSync(join(OUT, 'report.json'), text)
console.log(text)
