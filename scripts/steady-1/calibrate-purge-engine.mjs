#!/usr/bin/env node
// Calibration of scripts/steady-1/probe-purge-engine.mjs (STEADY_1 ruling 5,
// the real purge's engine): each injection alone, read by its NAMED check, then
// a reverted run that must pass every check. Snapshots by full path, an
// in-flight marker, restored bytes proved by sha256 after every injection and
// on every stop (Verification 44).
//   K1 phase 1 exports nothing           -> R3 "every row deleted was exported first"
//   K2 the both-filters re-derivation off -> R2 must fire
//   K3 the child-row comparison off       -> R1 must fire
//   K4 the real script's marker check off -> R4 "refuses without the sign-off marker"
//      (it still refuses, on the missing manifest, so nothing can run: the fake
//      date's folder does not exist, which the probe asserts before spawning)
//   K5 the real script's manifest-absent refusal off -> R4 "refuses when the
//      manifest has been consumed" (it then fails reading the absent file, so
//      nothing can run)
//   K6 the explicit document_details delete off (2026-12-11, fix A) -> R3 "the
//      purge of a set holding a document COMPLETES" (the records delete then
//      fails with the real run's 409 on record_freshness_record_id_fkey)
//   K7..K10 (2026-12-12, the retry layer after the second real run's exit 1):
//   K7 nothing counts as a transport failure -> R5a "a cascade count with no
//      response ... is retried"
//   K8 every error counts as one, a 409 included -> R5d "a 409 on a read is NOT
//      retried"
//   K9 a delete with no response is treated as done without the re-read ->
//      R5c "a records delete never sent is ... sent again"
//   K10 a delete with no response is sent again without the re-read -> R5b "a
//      records delete whose response was lost is ... treated as done"
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const OUT = '.verify/steady-1/cal-purge-engine'
const LIB = 'scripts/steady-1/purge-lib.mjs'
const REAL = 'scripts/steady-1/purge-probe-residue-real.mjs'
const MARK = join(OUT, 'IN-FLIGHT')
const sha = (b) => createHash('sha256').update(b).digest('hex')
if (existsSync(MARK)) { console.log(`REFUSED: ${MARK} exists; restore from the snapshots in ${OUT}`); process.exit(4) }
mkdirSync(OUT, { recursive: true })
const orig = {}
for (const f of [LIB, REAL]) {
  orig[f] = readFileSync(f)
  const snap = join(OUT, f.replaceAll('/', '__'))
  writeFileSync(snap, orig[f])
  if (sha(readFileSync(snap)) !== sha(orig[f])) { console.log(`STOP: snapshot of ${f}`); process.exit(4) }
}
writeFileSync(MARK, new Date().toISOString())
const restore = () => {
  for (const f of [LIB, REAL]) {
    writeFileSync(f, orig[f])
    if (sha(readFileSync(f)) !== sha(orig[f])) { console.log(`RESTORE FAILED for ${f}; marker left`); process.exit(5) }
  }
}
const INJ = [
  ['K1', 'phase 1 exports nothing', LIB,
    "    for (const { table } of CHILDREN) exportRows(join(exportDir, '1-children', table)",
    "    for (const { table } of []) exportRows(join(exportDir, '1-children', table)",
    'FAIL  R3: every row deleted was exported first'],
  ['K2', 'the both-filters re-derivation off', LIB,
    "    if (!sameList(got, ids)) stopWith(`${what}: re-derived",
    "    if (false) stopWith(`${what}: re-derived",
    'FAIL  R2: a record restored after the manifest STOPS'],
  ['K3', 'the child-row comparison off', LIB,
    "      if (!sameList(got, c.children[table])) stopWith(",
    "      if (false) stopWith(",
    'FAIL  R1: a child row added after the manifest STOPS'],
  ['K4', "the real script's marker check off", REAL,
    "if (!existsSync(join(dir, SIGN_OFF_MARKER))) refuse(",
    "if (false) refuse(",
    'FAIL  R4: and refuses without the sign-off marker'],
  ['K5', 'the manifest-absent refusal off', REAL,
    "if (!existsSync(mfile)) refuse(",
    "if (false) refuse(",
    'FAIL  R4: and, signed off, refuses when the manifest has been consumed'],
  ['K6', 'the explicit document_details delete off', LIB,
    "      if (wantDocs) {",
    "      if (false) {",
    'FAIL  R3: the purge of a set holding a document COMPLETES'],
  ['K7', 'nothing is a transport failure', LIB,
    'export const isTransport = (r) => !!r.error && (r.status === 0 || r.error.status === 0)',
    'export const isTransport = (r) => false',
    'FAIL  R5a: a cascade count with no response'],
  ['K8', 'every error is a transport failure, a 409 included', LIB,
    'export const isTransport = (r) => !!r.error && (r.status === 0 || r.error.status === 0)',
    'export const isTransport = (r) => !!r.error',
    'FAIL  R5d: a 409 on a read is NOT retried'],
  ['K9', 'a delete with no response is done without the re-read', LIB,
    '    if (left === 0) { RETRY.log(',
    '    if (true) { RETRY.log(',
    'FAIL  R5c: a records delete never sent'],
  ['K10', 'a delete with no response is resent without the re-read', LIB,
    '    const left = await present()',
    '    const left = expected',
    'FAIL  R5b: a records delete whose response was lost'],
]
const out = []
const stopNow = (why) => { restore(); rmSync(MARK); console.log(`STOP: ${why}`); process.exit(4) }
const run = (label) => {
  const t0 = Date.now()
  const r = spawnSync('node', ['--env-file=.env', 'scripts/steady-1/probe-purge-engine.mjs', `purgeengcal${label.toLowerCase()}`], { encoding: 'utf8' })
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`
  writeFileSync(join(OUT, `${label}.txt`), text)
  if (!/checks passed/.test(text)) stopNow(`${label} produced no result (exit ${r.status}, ${Date.now() - t0}ms)`)
  return { text, status: r.status, ms: Date.now() - t0 }
}
try {
  for (const [label, what, file, from, to, named] of INJ) {
    const s = orig[file].toString()
    if (s.split(from).length !== 2) stopNow(`anchor for ${label} is not unique in ${file}`)
    writeFileSync(file, s.replace(from, to))
    if (readFileSync(file, 'utf8') === s) stopNow(`${label} did not land`)
    const { text, ms } = run(label)
    const fails = text.split('\n').filter((l) => l.startsWith('FAIL'))
    out.push(`${label} ${text.includes(named) ? 'FIRED ' : 'SILENT'}  ${what}  (${named.slice(6)}; ${fails.length} FAIL lines; ${ms}ms)`)
    restore()
  }
  const { text, status, ms } = run('REVERTED')
  out.push(`REVERTED ${status === 0 ? 'PASS' : 'FAIL'}  ${/(\d+\/\d+) checks passed/.exec(text)?.[1]} (${ms}ms)`)
} finally { restore(); if (existsSync(MARK)) rmSync(MARK) }
for (const l of out) console.log(l)
for (const f of [LIB, REAL]) console.log(`restored ${f} sha256 ${sha(readFileSync(f)).slice(0, 16)} = original ${sha(orig[f]).slice(0, 16)}`)
