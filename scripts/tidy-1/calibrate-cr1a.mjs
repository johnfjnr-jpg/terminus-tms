#!/usr/bin/env node
// TIDY_1 CR1a calibration (John, 2026-11-26). Each injection removes one part
// of the accent-and-case fold or the listed-spelling write, and must make the
// NAMED tests fail (scored by test name, never by exit code alone). One
// injection (I8) goes the other way: it makes the check ACCEPT too much, which
// is the verdict a proxy hides behind (build discipline 3).
//
// Harness rules (Verification 44): snapshots keyed on the full path, asserted
// to exist before injecting; an in-flight marker refuses a second run over a
// killed one; every injection's anchor must be unique and must change the
// file; restored bytes are compared after every injection and a mismatch is
// a hard stop; a final reverted run must be green.
//
//   node scripts/tidy-1/calibrate-cr1a.mjs
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const OUT = '.verify/tidy-1/cr1a/cal'
const SNAP = join(OUT, 'snap')
const MARK = join(OUT, 'IN-FLIGHT')
const key = (p) => p.replace(/\//g, '__')
if (existsSync(MARK)) { console.error(`refused: ${MARK} exists; a previous run did not finish. Restore from ${SNAP} first.`); process.exit(3) }

const TA = 'src/lib/type-ahead.js'
const CR = 'src/lib/country-regions.js'
const RT = 'src/routes/opportunities.js'
const FILES = [TA, CR, RT]

const P = {
  named: 'CR1a: the three named examples, unaccented and lower case, each find their country first',
  query: 'CR1a: case and accents in the QUERY are ignored as well as in the name',
  order: 'CR1a: the starts-first, then-contains order holds over folded names',
  marker: "CR1a: the screen's starts-with marker folds the same way",
  listed: 'CR1a: the listed-country check ignores accents and case, and still refuses what is not listed',
  stored: 'CR1a: a listed country sent without its accents is STORED as the listed spelling',
  route: 'CR1a: the PATCH route stores the listed spelling (it calls the shared helper after the refusal)',
}
const R = {
  cote: '"cote" lists Côte d\'Ivoire, marked as a starts-with match',
  cura: '"curacao" and "REUNION" each list their accented country',
  enter: 'Enter on "reunion" picks the LISTED spelling and sets its Region',
  comm: 'the customer address Country folds the same way',
}

const INJ = [
  { id: 'I1 no fold at all in foldName', file: TA,
    from: ".normalize('NFD').replace(/\\p{M}/gu, '').trim()", to: '.trim()',
    pure: [P.named, P.order, P.marker, P.listed, P.stored], react: [R.cote, R.cura, R.enter, R.comm] },
  { id: 'I2 decomposed but marks kept', file: TA,
    from: ".replace(/\\p{M}/gu, '')", to: '',
    pure: [P.named, P.listed], react: [R.cote] },
  { id: 'I3 the country module keeps its own unfolded match', file: CR,
    from: 'const fold = foldName', to: "const fold = (s) => String(s ?? '').trim().toLowerCase()",
    pure: [P.listed, P.stored], react: [] },
  { id: 'I4 the starts-with marker unfolded', file: TA,
    from: 'export const startsWithQuery = (name, query) => fold(name).startsWith(fold(query))',
    to: 'export const startsWithQuery = (name, query) => String(name).toLowerCase().startsWith(String(query).toLowerCase())',
    pure: [P.marker], react: [R.cote] },
  { id: 'I5 the listed spelling not written', file: CR,
    from: '    if (row) out[key] = row.country', to: '    if (row) out[key] = out[key]',
    pure: [P.stored], react: [] },
  { id: 'I6 the request body mutated', file: CR,
    from: '  const out = { ...(payload ?? {}) }', to: '  const out = payload ?? {}',
    pure: [P.stored], react: [] },
  { id: 'I7 the route skips the rewrite', file: RT,
    from: '      Object.assign(payload, withListedSpelling(countries, payload))\n', to: '',
    pure: [P.route], react: [] },
  { id: 'I8 WRONGLY ACCEPTS: a prefix counts as listed', file: CR,
    from: '  return (list ?? []).find((r) => fold(r.country) === want) ?? null',
    to: '  return (list ?? []).find((r) => fold(r.country).startsWith(want)) ?? null',
    pure: [P.listed], react: [] },
]

const run = (cmd, args, cwd = '.') => spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
function suites(tag) {
  const t0 = Date.now()
  const pure = run('node', ['--test', '--test-reporter=tap', 'scripts/tests/tidy-1-cr1a.test.mjs'])
  writeFileSync(join(OUT, `${tag}-pure.txt`), pure.stdout + pure.stderr)
  const pureFailed = [...(pure.stdout ?? '').matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1].trim())
  const pureTotal = Number((pure.stdout.match(/^# tests (\d+)/m) ?? [])[1] ?? NaN)
  const jf = join('..', OUT, `${tag}-react.json`)
  const react = run('npx', ['vitest', 'run', 'src/__tests__/tidy-1-cr1a.test.tsx', '--reporter=json', `--outputFile=${jf}`], 'frontend-react')
  writeFileSync(join(OUT, `${tag}-react.txt`), react.stdout + react.stderr)
  let reactFailed = []; let reactTotal = NaN
  try {
    const j = JSON.parse(readFileSync(join(OUT, `${tag}-react.json`), 'utf8'))
    const all = j.testResults.flatMap((f) => f.assertionResults)
    reactTotal = all.length
    reactFailed = all.filter((a) => a.status === 'failed').map((a) => a.title)
  } catch { /* scored as no result below */ }
  return { pureFailed, pureTotal, reactFailed, reactTotal, ms: Date.now() - t0 }
}

mkdirSync(SNAP, { recursive: true })
const orig = {}
for (const f of FILES) { orig[f] = readFileSync(f); writeFileSync(join(SNAP, key(f)), orig[f]) }
for (const f of FILES) if (!existsSync(join(SNAP, key(f))) || !readFileSync(join(SNAP, key(f))).equals(orig[f])) { console.error(`refused: snapshot of ${f} missing or wrong`); process.exit(3) }
writeFileSync(MARK, new Date().toISOString())

const restoreAll = () => { for (const f of FILES) writeFileSync(f, readFileSync(join(SNAP, key(f)))) }
const verifyAll = () => FILES.every((f) => readFileSync(f).equals(orig[f]))
const stop = (msg, code = 4) => {
  restoreAll()
  if (verifyAll()) { rmSync(MARK); console.error(`STOP (restored, byte-identical): ${msg}`) }
  else console.error(`STOP, RESTORE FAILED, marker kept: ${msg}`)
  process.exit(code)
}

const lines = []
let fired = 0, expected = 0
try {
  for (const inj of INJ) {
    const src = readFileSync(inj.file, 'utf8')
    const n = src.split(inj.from).length - 1
    if (n !== 1) stop(`${inj.id}: anchor occurs ${n} times in ${inj.file}`)
    writeFileSync(inj.file, src.replace(inj.from, inj.to))
    if (readFileSync(inj.file).equals(orig[inj.file])) stop(`${inj.id}: the injection did not change ${inj.file}`)
    const r = suites(inj.id.split(' ')[0])
    if (!Number.isFinite(r.pureTotal) || !Number.isFinite(r.reactTotal)) stop(`${inj.id}: a suite produced no result (${r.ms}ms)`)
    restoreAll()
    if (!verifyAll()) stop(`${inj.id}: restore is not byte-identical`, 5)
    const want = [...inj.pure.map((t) => ['pure', t]), ...inj.react.map((t) => ['react', t])]
    for (const [s, t] of want) {
      expected++
      const ok = (s === 'pure' ? r.pureFailed : r.reactFailed).includes(t)
      if (ok) fired++
      lines.push(`${ok ? 'FIRED ' : 'SILENT'}  ${inj.id}  [${s}] ${t}`)
    }
    lines.push(`        ${inj.id}: pure failed ${r.pureFailed.length}/${r.pureTotal}, react failed ${r.reactFailed.length}/${r.reactTotal}, ${r.ms}ms, restore byte-identical`)
  }
} catch (e) { stop(`threw: ${e.message}`) }

const fin = suites('reverted')
const green = fin.pureFailed.length === 0 && fin.reactFailed.length === 0 && Number.isFinite(fin.pureTotal) && Number.isFinite(fin.reactTotal)
rmSync(MARK)
console.log(lines.join('\n'))
console.log(`${fired}/${expected} expected failures fired across ${INJ.length} injections`)
console.log(`reverted run: pure ${fin.pureTotal - fin.pureFailed.length}/${fin.pureTotal}, react ${fin.reactTotal - fin.reactFailed.length}/${fin.reactTotal} ${green ? 'GREEN' : 'NOT GREEN'}; files byte-identical: ${verifyAll()}`)
process.exit(fired === expected && green && verifyAll() ? 0 : 1)
