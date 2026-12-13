#!/usr/bin/env node
// Calibration of scripts/probe-door-one-writer.mjs (STEADY_1 item 2, John's
// rulings of 2026-11-30). Each injection alone in the SERVED source, read by
// its NAMED check (Verification 9's clause: which assertion failed, not
// whether the run failed), then a reverted run that must pass every check.
//
//   I1 the census (the ruling's own calibration): data-react-door removed from
//      the pricing switch. D1 must fire naming pm-commercials.
//   I2 the departure: the sweep restores `disabled` unconditionally
//      (`el.disabled = notMine`) instead of only what it disabled itself. D5
//      must fire on opp-next-stage-btn, whose gate its own render writes.
//   I3 the door: Save version loses `|| !canEdit`. D4 must fire on
//      btn-save-version, on a record the user does not own.
//
// Snapshots by full path with an in-flight marker; restored bytes compared
// after every injection and on every stop; the bundle rebuilt after each
// change (the server serves frontend-react/dist from disk). Run from the repo
// root with PUPPETEER_PATH set and a live session.
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const OUT = process.env.CAL_OUT ?? '.verify/steady-1/i2/cal'
const SNAP = join(OUT, 'snapshots')
const MARK = join(OUT, 'IN-FLIGHT')
const FILES = ['frontend-react/src/reference/ReferencePanel.tsx', 'frontend/app.js', 'frontend-react/src/versions/VersionCard.tsx', 'frontend-react/src/reference/KeyContacts.tsx']
const key = (f) => f.replaceAll('/', '__')
const sha = (b) => createHash('sha256').update(b).digest('hex')

if (existsSync(MARK)) { console.log(`REFUSED: ${MARK} exists. A previous run did not finish; restore from ${SNAP} first.`); process.exit(4) }
mkdirSync(SNAP, { recursive: true })
const orig = new Map()
for (const f of FILES) {
  const b = readFileSync(f); orig.set(f, b)
  writeFileSync(join(SNAP, key(f)), b)
  if (sha(readFileSync(join(SNAP, key(f)))) !== sha(b)) { console.log(`STOP: snapshot of ${f} does not match`); process.exit(4) }
}
writeFileSync(MARK, new Date().toISOString())

const restoreAll = () => {
  for (const f of FILES) writeFileSync(f, orig.get(f))
  const bad = FILES.filter((f) => sha(readFileSync(f)) !== sha(orig.get(f)))
  return bad
}
const stop = (why, code = 4) => {
  const bad = restoreAll()
  if (bad.length) { console.log(`STOP: ${why}; RESTORE FAILED for ${bad.join(', ')}. Marker left; restore from ${SNAP}.`); process.exit(5) }
  build()
  rmSync(MARK)
  console.log(`STOP: ${why} (restored byte-identical, bundle rebuilt)`)
  process.exit(code)
}
function build() {
  const r = spawnSync('npm', ['run', 'build:react'], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`build failed: ${r.stdout}${r.stderr}`.slice(-800))
}
const inject = (f, from, to) => {
  const s = orig.get(f).toString('utf8')
  const n = s.split(from).length - 1
  if (n < 1) stop(`anchor not found in ${f}: ${from.slice(0, 60)}`)
  const next = s.split(from).join(to)
  writeFileSync(f, next)
  if (readFileSync(f, 'utf8') !== next || next === s) stop(`injection did not land in ${f}`)
}
const runProbe = (label) => {
  const t0 = Date.now()
  const r = spawnSync('node', ['--env-file=.env', 'scripts/probe-door-one-writer.mjs', `doorcal${label.toLowerCase()}`], { encoding: 'utf8', env: process.env })
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`
  writeFileSync(join(OUT, `${label}.txt`), out)
  const ms = Date.now() - t0
  if (!/checks passed/.test(out)) stop(`${label}: the probe produced no result (exit ${r.status}, ${ms}ms); see ${join(OUT, `${label}.txt`)}`)
  return { out, status: r.status, ms }
}
const fired = (out, check, name) => out.split('\n').some((l) => l.startsWith(`FAIL  ${check}`) && l.includes(name))

const INJ = [
  { label: 'I1', what: 'data-react-door removed from the pricing switch', f: FILES[0],
    from: ' data-react-door=""\n', to: '\n', check: 'D1: no control in the Opportunity view is written', name: 'pm-commercials' },
  { label: 'I2', what: 'the sweep restores disabled unconditionally', f: FILES[1],
    from: "    if (notMine) {\n      if (!el.disabled) { el.disabled = true; el.setAttribute(DOOR_DISABLED_ATTR, '') }\n    } else if (el.hasAttribute(DOOR_DISABLED_ATTR)) {\n      el.disabled = false\n      el.removeAttribute(DOOR_DISABLED_ATTR)\n    }\n",
    to: '    el.disabled = notMine\n', check: 'D5:', name: 'opp-next-stage-btn' },
  { label: 'I3', what: 'Save version loses its door term', f: FILES[2],
    from: 'disabled={saving || !canEdit}', to: 'disabled={saving}', check: 'D4: on a record the user does not own, every group 1 and 2 control is disabled', name: 'btn-save-version' },
  // Departure 5 (John 2026-12-10): the inert class on the marked buttons.
  { label: 'I4', what: 'Save version loses its inert class when the door is closed', f: FILES[2],
    from: "className={`btn-primary${canEdit ? '' : ' is-inert-action'}`}", to: 'className="btn-primary"',
    check: 'D7: on a record the user does not own, every data-react-door button', name: 'btn-save-version inert false' },
  { label: 'I5', what: 'the marked contact picker gains the inert class (the sweep never classed a field)', f: FILES[3],
    from: '<select data-testid="kc-add-contact" value={addContact} data-react-door=""', to: '<select data-testid="kc-add-contact" value={addContact} data-react-door="" className={canEdit ? undefined : \'is-inert-action\'}',
    check: 'D7: on a record the user does not own, every data-react-door button', name: 'kc-add-contact inert true' },
]

const verdicts = []
try {
  for (const i of INJ) {
    inject(i.f, i.from, i.to)
    build()
    const { out, ms } = runProbe(i.label)
    const ok = fired(out, i.check, i.name)
    const fails = out.split('\n').filter((l) => l.startsWith('FAIL')).length
    verdicts.push(`${i.label} ${ok ? 'FIRED ' : 'SILENT'}  ${i.what}  (named check "${i.check}" naming ${i.name}; ${fails} FAIL lines; ${ms}ms)`)
    const bad = restoreAll()
    if (bad.length) stop(`restore after ${i.label} did not match for ${bad.join(', ')}`, 5)
  }
  build()
  const { out, status, ms } = runProbe('REVERTED')
  const all = /(\d+)\/(\d+) checks passed/.exec(out)
  verdicts.push(`REVERTED ${status === 0 && all && all[1] === all[2] ? 'PASS' : 'FAIL'}  ${all ? all[0] : 'no count'} (${ms}ms)`)
} catch (e) {
  stop(`threw: ${e.message}`)
}
const bad = restoreAll()
if (bad.length) { console.log(`RESTORE FAILED: ${bad.join(', ')}; marker left`); process.exit(5) }
rmSync(MARK)
for (const v of verdicts) console.log(v)
for (const f of FILES) console.log(`restored ${f} sha256 ${sha(readFileSync(f)).slice(0, 16)} = original ${sha(orig.get(f)).slice(0, 16)}`)
process.exit(verdicts.every((v) => /FIRED|REVERTED PASS/.test(v)) ? 0 : 1)
