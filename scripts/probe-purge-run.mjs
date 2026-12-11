#!/usr/bin/env node
// STEADY_1 (John 2026-12-10, the browser probe self-purge): purgeRun, now the
// one definition in scripts/fixtures.mjs, DELETES rows, so each of its stops is
// a claim of its own and is driven here, on fixtures made through the API the
// way the system makes them (a contact, linked to an account, qualified, an
// Opportunity created from it: records, revisions, a contact link, audit rows).
//
//   P1 floor: a set holding a record created before the floor STOPS, and
//      nothing is deleted.
//   P2 inward: a set that leaves out a record pointing INTO it (the
//      Opportunity's link to its contact) STOPS, and nothing is deleted.
//   P3 the whole run, purged through tearDown({ purge: true }): no row of its
//      records is left in any table.
//
// "Nothing is deleted" is read as the residue BEFORE and AFTER the refused
// call being equal and non-empty (Verification 14: both sides exist).
import { freshOpportunity, tearDown, purgeRun, residueOf, admin } from './fixtures.mjs'
import { readFileSync } from 'node:fs'

const TAG = process.argv[2] ?? 'purgerun'
const results = []
const check = (label, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`) }
const owner = JSON.parse(readFileSync('session-ref.json', 'utf8')).user.id
const db = admin()

const fx = await freshOpportunity(TAG)
const ids = [fx.contactId, fx.oppId]
try {
  const before = await residueOf(ids)
  check('precondition: the fixture has rows in several tables', Object.keys(before).length >= 4, JSON.stringify(before))

  // P1
  let msg = null
  try { await purgeRun(db, owner, [TAG], ids, { mode: 'floor', floor: '2999-01-01T00:00:00.000Z' }) } catch (e) { msg = e.message }
  const afterP1 = await residueOf(ids)
  check('P1: a set holding a record created before the floor STOPS', /purge STOPPED: .*created before this run/.test(msg ?? ''), msg ?? 'no stop')
  check('P1: and nothing was deleted', JSON.stringify(afterP1) === JSON.stringify(before), JSON.stringify(afterP1))

  // P2
  msg = null
  try { await purgeRun(db, owner, [TAG], [fx.contactId], { mode: 'floor', floor: '2000-01-01T00:00:00.000Z' }) } catch (e) { msg = e.message }
  const afterP2 = await residueOf(ids)
  check('P2: a set that leaves out a record pointing into it STOPS', /purge STOPPED: rows outside this run point into it/.test(msg ?? ''), msg ?? 'no stop')
  check('P2: and nothing was deleted', JSON.stringify(afterP2) === JSON.stringify(before), JSON.stringify(afterP2))
} finally {
  // P3
  const td = await tearDown(TAG, { purge: true })
  // A half-run purge (only ever under a calibration that removes a stop) can
  // delete a record's revisions and then fail on the record, which leaves it
  // LIVE and nameless, so the tag can no longer find it. Found 2026-12-11: one
  // live contact from calibrate-purge-run's J2. The fixture's own ids are
  // therefore checked directly, and anything still live is soft deleted and
  // reported, never left.
  const { data: stillLive, error: slErr } = await db.from('records').select('id').in('id', ids).is('deleted_at', null).range(0, ids.length)
  if (slErr) throw new Error(`still-live check: ${slErr.message}`)
  if (stillLive.length) {
    const { error: sdErr } = await db.from('records').update({ deleted_at: new Date().toISOString() }).in('id', stillLive.map((r) => r.id)).eq('owner_id', owner)
    if (sdErr) throw new Error(`soft delete of the stragglers: ${sdErr.message}`)
  }
  check('P3: no fixture record outlived the teardown live', stillLive.length === 0, `${stillLive.length} soft deleted by id`)
  const left = await residueOf(ids)
  check('P3: tearDown({ purge: true }) purges the run: no row of its records in any table',
    td.purged === ids.length && Object.keys(left).length === 0, `purged ${td.purged} of ${ids.length}; left ${JSON.stringify(left)}`)
}
const failed = results.filter((x) => !x).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(failed ? 1 : 0)
