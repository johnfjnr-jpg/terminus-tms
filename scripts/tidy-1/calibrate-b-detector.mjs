#!/usr/bin/env node
// TIDY_1 close: the B detector read in both directions, on the live database.
//
//   node --env-file=.env scripts/tidy-1/calibrate-b-detector.mjs
//
// B is applied, so the NOT APPLIED verdict is produced the only way a live
// database can produce it: by asking for a signature that does not exist.
// Main's names are that signature now (B dropped it), and they are exactly
// what a pre-B database lacked in B's place. The old three-name call is asked
// too, to show the fault the gate hit.
import { admin } from '../fixtures.mjs'
import { detectB, B_ARGS } from './b-detector.mjs'

const db = admin()
const cases = [
  ['B\'s four names (what the probe asks)', B_ARGS, true],
  ['main\'s four names (absent since B)', ['p_contact_id', 'p_payload', 'p_reference_code', 'p_probability_pct'], false],
  ['the old three-name call (the gate\'s fault)', ['p_contact_id', 'p_payload', 'p_country_code'], false],
]
let bad = 0
for (const [label, names, expect] of cases) {
  const got = await detectB(db, names)
  const ok = got === expect
  if (!ok) bad++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}: reads ${got ? 'APPLIED' : 'NOT APPLIED'} (expected ${expect ? 'APPLIED' : 'NOT APPLIED'})`)
}
console.log(`${cases.length - bad}/${cases.length} as expected`)
process.exit(bad ? 1 : 0)
