#!/usr/bin/env node
// TIDY_1 DF calibration (Verification 9): the re-pointed decision probe must
// FIRE on the rule the product replaced. ONE injection, in the served source
// (frontend/app.js is served from disk, no build): put the BANNER-WIDE
// disable back, right after the in-flight guard admits a decide. Read by the
// named checks, never the exit code (Verification 9's clause):
//   must FAIL  "...the second click is told, by the in-flight guard"
//   must FAIL  "...the other track stays live"
//   must PASS  "...the clicked control says what it is doing"  (the injection
//              does not break the surface, so a fail is the rule, not a crash)
// Then the reverted run must read every check passed.
//
// Verification 44: snapshot by full path, refuse a non-unique anchor or a
// dirty file, restore after the run and compare bytes, stop on a mismatch,
// and every stop restores first (process.exit runs no finally).
//
//   PUPPETEER_PATH=... node --env-file=.env scripts/tidy-1/calibrate-df.mjs
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const REPO = '/Users/johnfryatt/terminus-tms'
const F = `${REPO}/frontend/app.js`
const MARKER = `${REPO}/.verify/tidy-1/DF-CALIBRATION-IN-FLIGHT`
const md5 = (b) => createHash('md5').update(b).digest('hex')
if (existsSync(MARKER)) { console.error(`refused: ${MARKER} exists; restore app.js from git HEAD first`); process.exit(2) }
if (execFileSync('git', ['-C', REPO, 'status', '--porcelain', '--', 'frontend/app.js']).toString().trim()) { console.error('refused: frontend/app.js is not clean'); process.exit(2) }
const orig = readFileSync(F); const H = md5(orig)
if (!orig.length) { console.error('refused: no snapshot'); process.exit(2) }
const ANCHOR = '  decisionsInFlight.add(flightKey)\n'
const src = orig.toString()
if (src.split(ANCHOR).length !== 2) { console.error('refused: the anchor does not occur exactly once'); process.exit(2) }
const served = () => execFileSync('curl', ['-s', 'http://localhost:3000/app.js']).toString()
const restore = () => { writeFileSync(F, orig); return md5(readFileSync(F)) === H && md5(served()) === H }
writeFileSync(MARKER, String(Date.now()))
const run = (tag) => {
  const r = spawnSync(process.execPath, ['--env-file=.env', 'scripts/probe-decision-feedback.mjs', tag], { cwd: REPO, encoding: 'utf8', env: process.env })
  return { code: r.status, text: `${r.stdout}${r.stderr}` }
}
const has = (t, verdict, frag) => t.split('\n').some((l) => l.startsWith(`${verdict}  `) && l.includes(frag))
let injected
try {
  writeFileSync(F, src.replace(ANCHOR, `${ANCHOR}  ;[...(document.querySelectorAll('[data-decision-banner] button'))].forEach((b) => { b.disabled = true })\n`))
  if (md5(served()) === H) throw new Error('the served app.js did not change, so the injection is not live')
  injected = run('TIDYDFCAL')
} finally {
  if (!restore()) { console.error(`STOPPED: app.js did not restore byte for byte. Marker left at ${MARKER}.`); process.exit(4) }
}
writeFileSync(`${REPO}/.verify/tidy-1/df-cal-injected.txt`, injected.text)
const fired = has(injected.text, 'FAIL', 'the second click is told') && has(injected.text, 'FAIL', 'the other track stays live')
const surfaceUp = has(injected.text, 'PASS', 'the clicked control says what it is doing')
const reverted = run('TIDYDFREV')
writeFileSync(`${REPO}/.verify/tidy-1/df-cal-reverted.txt`, reverted.text)
const clean = reverted.code === 0 && /^(\d+)\/\1 checks passed$/m.test(reverted.text)
rmSync(MARKER)
console.log(`BANNER_WIDE  ${fired ? 'FIRED' : 'SILENT'} (second click told, other track live), surface up: ${surfaceUp}`)
for (const l of injected.text.split('\n').filter((x) => /^FAIL|checks passed/.test(x))) console.log(`             ${l.slice(0, 160)}`)
console.log(`reverted     ${clean ? 'every check passed' : 'NOT CLEAN'}: ${(reverted.text.match(/\d+\/\d+ checks passed/) ?? ['no result'])[0]}`)
process.exit(fired && surfaceUp && clean ? 0 : 1)
