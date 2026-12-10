#!/usr/bin/env node
// STEADY_1 item 2 (John's rulings of 2026-11-30): ONE WRITER PER CONTROL on
// the Opportunity view. The door sweep (applyReadOnlyControls in
// frontend/app.js) and React both wrote `disabled` on the same controls, and a
// sweep pass with "not mine" followed by one with "mine" left a React-enabled
// switch disabled with nothing in flight (the K10 start finding).
//
//   D1  the census: no control in the view is written `disabled` by BOTH the
//       sweep and React. "Written by the sweep" is measured, not inferred: the
//       `disabled` setter is wrapped for the length of one sweep(true) call and
//       every element it reaches is recorded. "Written by React" is a
//       `disabled` key in the element's current React props.
//   D2  the forced reproduction, group 1 (React owns the door): on an OWNED
//       record, sweep(true) then sweep(false), and every control React renders
//       with a `disabled` prop ends in the state React rendered.
//   D3  the forced reproduction, group 2 (the sweep owns the door): the same
//       drive, and every React-rendered action button the sweep writes and
//       React does not ends enabled, which is what its one writer renders.
//   D4  the door still holds: on a record the user does NOT own, every control
//       in groups 1 and 2 is disabled, and the shell's door says so.
//
// Group 1 and group 2 are derived from what the sweep and React DO on the live
// view, not from a list of names, so a control added later is in the census
// the day it renders. The brief's counts (10 and 11) are printed beside the
// measured ones, not asserted, because they are one fixture's population.
//
// Fixtures by API as the signed-in user; D4's record is handed to another
// owner by the ledgered admin write (Verification 47's clause: the door reads
// owner_id and has no opinion on how it was set). Teardown by tag.
import { loadPuppeteer } from './lib/puppeteer.mjs'
import { freshOpportunity, tearDown, handOver, admin, residueOf } from './fixtures.mjs'
import { readFileSync } from 'node:fs'

const TAG = process.argv[2] ?? 'doorone'
const results = []
const check = (label, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`) }

const puppeteer = await loadPuppeteer('probe-door-one-writer.mjs')
const session = JSON.parse(readFileSync('session-ref.json', 'utf8'))
const REF = new URL(process.env.SUPABASE_URL).hostname.split('.')[0]
const db = admin()

const owned = await freshOpportunity(TAG, { pricingMethod: 'commercials' })
const unowned = await freshOpportunity(`${TAG}x`, { pricingMethod: 'commercials' })
// Another real auth user, never a fabricated uuid: owner_id carries a foreign key.
const { data: seat, error: seatErr } = await db.from('track_approvers').select('user_id')
  .eq('record_type', 'opportunity').neq('user_id', session.user.id).limit(1).maybeSingle()
if (seatErr) throw new Error(`track_approvers: ${seatErr.message}`)
if (!seat?.user_id) { console.log('STOP: no second user to hand the D4 record to'); process.exit(3) }
await handOver(unowned.oppId, seat.user_id)

// Self contained: shipped to the page as source. Every control in the view the
// sweep's selectors can reach, with the facts both writers need.
const census = () => {
  const view = document.getElementById('view-opportunity-detail')
  // No record ids in any report: kc-record-<id> is named by its family.
  const name = (el) => (el.dataset?.testid || el.id || `${el.tagName.toLowerCase()}:${(el.textContent ?? '').trim().slice(0, 30)}`).replace(/^kc-record-.+$/, 'kc-record-*')
  window.__doorName = name
  const reactProps = (el) => { const k = Object.keys(el).find((x) => x.startsWith('__reactProps$')); return k ? el[k] : null }
  // Wrap the setter for ONE sweep(true) on this owned record, and restore it.
  const written = new Set()
  const protos = [HTMLButtonElement, HTMLInputElement, HTMLSelectElement, HTMLTextAreaElement].map((C) => C.prototype)
  const saved = protos.map((p) => Object.getOwnPropertyDescriptor(p, 'disabled'))
  protos.forEach((p, i) => Object.defineProperty(p, 'disabled', {
    configurable: true, enumerable: saved[i].enumerable, get: saved[i].get,
    set(v) { written.add(this); saved[i].set.call(this, v) },
  }))
  const before = new Map([...view.querySelectorAll('button, a[href], input, select, textarea')].map((el) => [el, el.disabled]))
  window.__doorEls = [...before.keys()]
  try { window.applyReadOnlyControls('view-opportunity-detail', true) } finally {
    protos.forEach((p, i) => Object.defineProperty(p, 'disabled', saved[i]))
  }
  // REACHED: the sweep treated it as an action, whether or not it had to write
  // `disabled` (a button already disabled by its own render is not written).
  const reached = new Set([...before.keys()].filter((el) => el.classList.contains('is-inert-action')))
  window.applyReadOnlyControls('view-opportunity-detail', false)
  const rows = []
  for (const [el, wasDisabled] of before) {
    const props = reactProps(el)
    const field = el.matches('input, select, textarea')
    rows.push({
      name: name(el),
      tag: el.tagName.toLowerCase(),
      field,
      react: !!props,
      reactHasDisabled: !!props && Object.prototype.hasOwnProperty.call(props, 'disabled'),
      reactDisabled: !!props?.disabled,
      sweepWrote: written.has(el),
      reached: reached.has(el),
      marked: el.hasAttribute('data-react-door'),
      wasDisabled,
      endDisabled: el.disabled,
      tab: el.closest('[id^="opp-tab-"], #opp-band-root')?.id ?? null,
    })
  }
  return rows
}

let browser
try {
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
    // Both React surfaces this census covers, mounted: the Reference panel's
    // switch and the version card's actions. Waited on by the CONTROL, which
    // the previous record's view cannot satisfy because each wait names
    // controls that only exist once this record's panels have rendered.
    await page.waitForFunction(() => !!document.querySelector('#opp-tab-reference [data-testid="pm-commercials"]')
      && !!document.querySelector('#opp-tab-commercial #btn-save-version'), { timeout: 30000 })
    // Two frames, so React has committed what the load set.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  }

  // ── OWNED: D1, D2, D3 ──
  await open(owned.oppId)
  const canEditOwned = await page.evaluate(() => window.canEditFields())
  check('precondition: the shell\'s door says the owned record is editable', canEditOwned === true, String(canEditOwned))
  const rows = await page.evaluate(census)
  // Let any frame the sweep scheduled run, then re-read the end state: a
  // re-sweep queued by the observer before sweep(false) disarmed it would land
  // here, and that is part of what the control ends as.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  const endNow = await page.evaluate(() => window.__doorEls.map((el) => el.disabled))
  rows.forEach((r, i) => { r.endDisabled = endNow[i] })

  const swept = rows.filter((r) => r.sweepWrote)
  const both = rows.filter((r) => r.sweepWrote && r.reactHasDisabled)
  const group1 = rows.filter((r) => r.react && r.reactHasDisabled)
  // An action the sweep reaches is one it treats as an action, measured by the
  // setter in sweep(true): a button it skipped (navigation) is not one.
  const group2 = rows.filter((r) => r.react && !r.field && !r.reactHasDisabled && r.sweepWrote)
  console.log(`READ  ${rows.length} controls in the view; the sweep wrote ${swept.length}; React renders ${rows.filter((r) => r.react).length}`)
  console.log(`READ  group 1 (React has a disabled prop): ${group1.length} (brief: 10)  ${group1.map((r) => r.name).join(', ')}`)
  console.log(`READ  group 2 (React action, no disabled prop, the sweep writes it): ${group2.length} (brief: 11)  ${group2.map((r) => r.name).join(', ')}`)

  // D1
  check('D1: the census reached the view (controls, sweep writes and React props all present)',
    rows.length > 0 && swept.length > 0 && group1.length > 0, `${rows.length} / ${swept.length} / ${group1.length}`)
  check('D1: no control in the Opportunity view is written `disabled` by both the sweep and React',
    both.length === 0, both.map((r) => r.name).join(', '))
  check('D1: every control React renders a `disabled` prop for carries data-react-door',
    group1.every((r) => r.marked), group1.filter((r) => !r.marked).map((r) => r.name).join(', '))

  // D7, the other side: on an owned record no marked control is classed inert.
  const d7own = await page.evaluate(() => [...document.querySelectorAll('#view-opportunity-detail [data-react-door].is-inert-action')].map((el) => window.__doorName(el)))
  check('D7: on an owned record no data-react-door control carries is-inert-action', d7own.length === 0, d7own.join(', '))

  // D2
  const d2bad = group1.filter((r) => r.endDisabled !== r.reactDisabled)
  check('D2: after sweep(true) then sweep(false) on an owned record, every group 1 control ends as React rendered it',
    group1.length > 0 && d2bad.length === 0,
    d2bad.map((r) => `${r.name} dom ${r.endDisabled} react ${r.reactDisabled}`).join(', '))
  const pm = group1.find((r) => r.name === 'pm-commercials')
  check('D2: pm-commercials is in group 1 and ends as React rendered it', !!pm && pm.endDisabled === pm.reactDisabled,
    pm ? `dom ${pm.endDisabled} react ${pm.reactDisabled}` : 'absent')

  // D3
  const d3bad = group2.filter((r) => r.endDisabled !== false)
  check('D3: after sweep(true) then sweep(false) on an owned record, every group 2 action ends enabled',
    group2.length > 0 && d3bad.length === 0, d3bad.map((r) => r.name).join(', '))

  // D5 (the departure's guard: the sweep re-enables only what it disabled
  // itself): vanilla actions the sweep writes, whose own render also writes
  // `disabled` (the Next Stage button's gate), end the forced drive in the state
  // they had before it. Read on the same elements, by position.
  const vanilla = rows.filter((r) => !r.react && !r.field && (r.sweepWrote || r.reached))
  console.log(`READ  vanilla actions the sweep reaches: ${vanilla.length}  ${vanilla.map((r) => `${r.name}=${r.wasDisabled}`).join(', ')}`)
  const d5bad = vanilla.filter((r) => r.endDisabled !== r.wasDisabled)
  check('D5: after sweep(true) then sweep(false) on an owned record, every vanilla action ends as it was before the drive',
    vanilla.some((r) => r.name === 'opp-next-stage-btn') && d5bad.length === 0, d5bad.map((r) => `${r.name} was ${r.wasDisabled} now ${r.endDisabled}`).join(', '))

  // ── UNOWNED: D4 ──
  await open(unowned.oppId)
  const canEditOther = await page.evaluate(() => window.canEditFields())
  check('precondition: the shell\'s door says the unowned record is not editable', canEditOther === false, String(canEditOther))
  const names = [...new Set([...group1, ...group2].map((r) => r.name))]
  const d4 = await page.evaluate((list) => {
    const out = []
    for (const el of document.querySelectorAll('#view-opportunity-detail button, #view-opportunity-detail a[href], #view-opportunity-detail input, #view-opportunity-detail select, #view-opportunity-detail textarea')) {
      const n = window.__doorName ? window.__doorName(el) : null
      if (n && list.includes(n)) out.push({ name: n, disabled: el.disabled })
    }
    return out
  }, names)
  const d4names = new Set(d4.map((r) => r.name))
  // D7 (John 2026-12-10, departure 5: the screen looks exactly as before). The
  // sweep used to class every action button of an unowned record inert; the
  // data-react-door buttons now carry the class from their own render whenever
  // the door is closed. Fields never carried it from the sweep, so the marked
  // select must not carry it either.
  const d7 = await page.evaluate(() => [...document.querySelectorAll('#view-opportunity-detail [data-react-door]')]
    .map((el) => ({ name: window.__doorName(el), button: el.tagName === 'BUTTON', inert: el.classList.contains('is-inert-action') })))
  const d7bad = d7.filter((r) => r.button !== r.inert)
  check('D7: on a record the user does not own, every data-react-door button carries is-inert-action and no marked field does',
    d7.filter((r) => r.button).length >= 9 && d7bad.length === 0, `${d7.length} marked; wrong: ${d7bad.map((r) => `${r.name} inert ${r.inert}`).join(', ')}`)
  const d4open = d4.filter((r) => !r.disabled)
  check('D4: on a record the user does not own, the group 1 and 2 controls are present', names.every((n) => d4names.has(n)), names.filter((n) => !d4names.has(n)).join(', '))
  check('D4: on a record the user does not own, every group 1 and 2 control is disabled', d4open.length === 0,
    d4open.map((r) => r.name).join(', '))

  // D6: back to the owned record after the unowned one. A mark the sweep left
  // on the unowned record's pass must not decide the owned record's controls:
  // each vanilla action reads as it did on the first open, before any drive.
  await open(owned.oppId)
  const reread = await page.evaluate((list) => {
    const out = {}
    for (const el of document.querySelectorAll('#view-opportunity-detail button, #view-opportunity-detail a[href]')) {
      const n = window.__doorName(el)
      if (list.includes(n)) out[n] = el.disabled
    }
    return out
  }, vanilla.map((r) => r.name))
  const d6bad = vanilla.filter((r) => reread[r.name] !== r.wasDisabled)
  check('D6: reopened after an unowned record, every vanilla action on the owned record reads as on its first open',
    vanilla.length > 0 && d6bad.length === 0, d6bad.map((r) => `${r.name} first ${r.wasDisabled} now ${reread[r.name]}`).join(', '))
  const g1again = await page.evaluate(() => {
    const els = [...document.querySelectorAll('#view-opportunity-detail [data-react-door]')]
    return { n: els.length, bad: els.filter((el) => { const k = Object.keys(el).find((x) => x.startsWith('__reactProps$')); return el.disabled !== !!el[k]?.disabled }).map((el) => window.__doorName(el)) }
  })
  check('D6: reopened after an unowned record, every data-react-door control reads as React renders it',
    g1again.n > 0 && g1again.bad.length === 0, `${g1again.n} marked; ${g1again.bad.join(', ')}`)

  check('no uncaught page error', pageErrors.length === 0, pageErrors.join(' | '))
} finally {
  await browser?.close()
  // R (John 2026-12-10, the browser probe self-purge): the run leaves NO rows
  // of its records behind in any table, not merely none live.
  const td = await tearDown([TAG, `${TAG}x`], { purge: true })
  const ids = td.removed.map((r) => r.id)
  const left = await residueOf(ids)
  check('R: this run leaves no row of its own records in any table (records, revisions, children, audit)',
    ids.length > 0 && Object.keys(left).length === 0, `${ids.length} records; left ${JSON.stringify(left)}`)
}
const failed = results.filter((x) => !x).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(failed ? 1 : 0)
