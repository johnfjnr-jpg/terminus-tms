#!/usr/bin/env node
// TIDY_1 step 2 (John, 2026-11-26): captures for the CT, CR and HD mockups.
// READ-ONLY: it navigates and photographs; it clicks nothing that writes.
//
//   PUPPETEER_PATH=... node --env-file=.env scripts/tidy-1/capture-mockup-inputs.mjs <termOppId> <commOppId>
//
// For each of two LIVE deals (one term-priced, one Commercials-priced, chosen
// by the round from the data), at 1240 and 1920:
//   - the Opportunity Reference tab, whole page;
//   - the #opp-headline strip;
//   - the Terminus Details card and the Customer Details card;
//   - the Key Dates card, which holds Contract Duration.
// Into .verify/tidy-1/mockup-inputs/, named after the run's method and width.
//
// WAITS ON REAL STATE (Verification 6 and 7): the record's own name in the
// headline area is not enough, because the previous record's headline is
// already populated; the wait is on the Reference tab's Contract Duration row
// reading THIS record's duration, and the headline holding its seven figures.
// Each element is scrolled into view and its rect checked non-empty before it
// is captured (Verification 4: a capture must contain the thing). No geometry
// is claimed from these images, so the element captures do not breach the
// measure-before-capture rule.
import { loadPuppeteer } from '../lib/puppeteer.mjs'
import { admin } from '../fixtures.mjs'
import { readFileSync, mkdirSync, statSync } from 'node:fs'

const [termId, commId] = process.argv.slice(2)
if (!termId || !commId) { console.error('usage: capture-mockup-inputs.mjs <termOppId> <commOppId>'); process.exit(2) }
const OUT = '.verify/tidy-1/mockup-inputs'
mkdirSync(OUT, { recursive: true })
const db = admin()
const must = ({ data, error }, w) => { if (error) throw new Error(`${w}: ${error.message}`); return data }
const latest = async (id) => must(await db.from('record_revisions').select('payload').eq('record_id', id).order('revision_number', { ascending: false }).limit(1), 'payload')[0].payload
const deals = [{ kind: 'term', id: termId, p: await latest(termId) }, { kind: 'commercials', id: commId, p: await latest(commId) }]
const methodOf = (p) => (p.pricingMethod === 'term_quote' ? 'term' : 'commercials')
for (const d of deals) if (methodOf(d.p) !== d.kind) { console.error(`refused: ${d.id} is ${methodOf(d.p)}-priced, not ${d.kind}`); process.exit(2) }

const puppeteer = await loadPuppeteer('tidy-1/capture-mockup-inputs.mjs')
const session = JSON.parse(readFileSync('session-ref.json', 'utf8'))
const browser = await puppeteer.launch({ headless: 'new' })
const written = []
const problems = []
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1240, height: 1000 })
  await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' })
  await page.evaluate((k, v) => localStorage.setItem(k, v), 'sb-anvildouaacbhsjytkii-auth-token', JSON.stringify(session))
  await page.reload({ waitUntil: 'networkidle0' })
  for (const d of deals) {
    await page.evaluate((id) => navigate('opportunity-detail', id), d.id)
    await page.waitForFunction(() => !document.getElementById('view-opportunity-detail')?.classList.contains('is-loading'), { timeout: 30000 })
    await page.evaluate(() => document.querySelector('#opp-detail-tabs [data-opp-tab="reference"]')?.click())
    const want = String(d.p.duration ?? '')
    const ready = await page.waitForFunction((dur) => {
      const row = document.querySelector('[data-testid="ref-dates"] [data-field="duration"]')
      const strip = document.querySelectorAll('#opp-headline .ohl-figure').length
      return !!row && row.textContent.includes(dur) && strip >= 7
    }, { timeout: 20000 }, want).then(() => true, () => false)
    if (!ready) problems.push(`${d.kind}: the Reference tab did not show this record's duration (${want}) with the headline's seven figures`)
    for (const w of [1240, 1920]) {
      await page.setViewport({ width: w, height: 1000 })
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      const shots = [
        ['page', null],
        ['headline', '#opp-headline'],
        ['terminus-details', '[data-testid="ref-terminus"]'],
        ['customer-details', '[data-testid="ref-customer"]'],
        ['key-dates-duration', '[data-testid="ref-dates"]'],
      ]
      for (const [name, sel] of shots) {
        const path = `${OUT}/${d.kind}-${name}-${w}.png`
        if (!sel) {
          // The app scrolls an INNER container, so fullPage photographs only the
          // viewport (Verification 18's third blind spot). Reset every scrolled
          // container to the top and capture a viewport tall enough to hold the
          // whole Reference tab, then restore the working height.
          await page.setViewport({ width: w, height: 2600 })
          await page.evaluate(() => { for (const e of document.querySelectorAll('*')) if (e.scrollTop) e.scrollTop = 0; window.scrollTo(0, 0) })
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
          const bottom = await page.evaluate(() => document.querySelector('[data-testid="ref-key-contacts"]')?.getBoundingClientRect().bottom ?? 0)
          if (bottom < 100 || bottom > 2600) problems.push(`${d.kind} ${w}: the Reference tab does not fit the page capture (key contacts end at ${Math.round(bottom)})`)
          await page.screenshot({ path })
          await page.setViewport({ width: w, height: 1000 })
        } else {
          const el = await page.$(sel)
          if (!el) { problems.push(`${d.kind} ${w}: no ${sel}`); continue }
          await el.evaluate((e) => e.scrollIntoView({ block: 'center' }))
          const box = await el.boundingBox()
          if (!box || box.width < 50 || box.height < 20) { problems.push(`${d.kind} ${w}: ${sel} has no size (${JSON.stringify(box)})`); continue }
          await el.screenshot({ path })
        }
        written.push({ path, bytes: statSync(path).size })
      }
    }
  }
} finally {
  await browser.close()
}
for (const f of written) console.log(`${f.path}  ${f.bytes} bytes`)
for (const p of problems) console.log(`PROBLEM  ${p}`)
console.log(`${written.length} captures, ${problems.length} problem(s)`)
process.exit(problems.length ? 1 : 0)
