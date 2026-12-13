#!/usr/bin/env node
// Calibration of scripts/probe-purge-run.mjs (STEADY_1, the browser probe
// self-purge): each injection alone in scripts/fixtures.mjs, read by its NAMED
// check, then a reverted run that must pass every check. Snapshot by full
// path, an in-flight marker, restored bytes proved by sha256 after every
// injection and on every stop (Verification 44).
//   J1 the floor stop removed          -> P1 must fire
//   J2 the inward contact-link stop removed -> P2 must fire
//   J3 tearDown ignores { purge }      -> P3 must fire
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const OUT = '.verify/steady-1/i2/cal-purge'
const F = 'scripts/fixtures.mjs'
const SNAP = join(OUT, F.replaceAll('/', '__')), MARK = join(OUT, 'IN-FLIGHT')
const sha = (b) => createHash('sha256').update(b).digest('hex')
if (existsSync(MARK)) { console.log(`REFUSED: ${MARK} exists; restore ${F} from ${SNAP}`); process.exit(4) }
mkdirSync(OUT, { recursive: true })
const orig = readFileSync(F); writeFileSync(SNAP, orig)
if (sha(readFileSync(SNAP)) !== sha(orig)) { console.log('STOP: snapshot'); process.exit(4) }
writeFileSync(MARK, new Date().toISOString())
const restore = () => { writeFileSync(F, orig); if (sha(readFileSync(F)) !== sha(orig)) { console.log('RESTORE FAILED; marker left'); process.exit(5) } }
const s = orig.toString()
const INJ = [
  ['J1', 'the floor stop removed', "    if (early.length) throw new Error(", "    if (false && early.length) throw new Error(", 'FAIL  P1: a set holding a record created before the floor STOPS'],
  ['J2', 'the inward contact-link stop removed', "  if (links.some((l) => !set.has(l.record_id))) inward.push('record_contacts.contact_id')", '', 'FAIL  P2: a set that leaves out a record pointing into it STOPS'],
  ['J3', 'tearDown ignores { purge }', '  const purged = purge ? (await purgeRun(', '  const purged = false ? (await purgeRun(', 'FAIL  P3: tearDown({ purge: true }) purges the run'],
]
const out = []
const run = (label) => {
  const t0 = Date.now()
  const r = spawnSync('node', ['--env-file=.env', 'scripts/probe-purge-run.mjs', `purgecal${label.toLowerCase()}`], { encoding: 'utf8' })
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`
  writeFileSync(join(OUT, `${label}.txt`), text)
  if (!/checks passed/.test(text)) { restore(); rmSync(MARK); console.log(`STOP: ${label} produced no result (exit ${r.status}, ${Date.now() - t0}ms)`); process.exit(4) }
  return { text, status: r.status, ms: Date.now() - t0 }
}
try {
  for (const [label, what, from, to, named] of INJ) {
    if (s.split(from).length !== 2) { restore(); rmSync(MARK); console.log(`STOP: anchor for ${label} is not unique`); process.exit(4) }
    writeFileSync(F, s.replace(from, to))
    if (readFileSync(F, 'utf8') === s) { restore(); rmSync(MARK); console.log(`STOP: ${label} did not land`); process.exit(4) }
    const { text, ms } = run(label)
    out.push(`${label} ${text.includes(named) ? 'FIRED ' : 'SILENT'}  ${what}  (${named.slice(6)}; ${text.split('\n').filter((l) => l.startsWith('FAIL')).length} FAIL lines; ${ms}ms)`)
    restore()
  }
  const { text, status, ms } = run('REVERTED')
  out.push(`REVERTED ${status === 0 ? 'PASS' : 'FAIL'}  ${/(\d+\/\d+) checks passed/.exec(text)?.[1]} (${ms}ms)`)
} finally { restore(); if (existsSync(MARK)) rmSync(MARK) }
for (const l of out) console.log(l)
console.log(`restored ${F} sha256 ${sha(readFileSync(F)).slice(0, 16)} = original ${sha(orig).slice(0, 16)}`)
