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
//   P4 (2026-12-11, the real purge's exit 1) the run includes a Test Bed with a
//      document and its document_details row, and the purge COMPLETES: no 409
//      on record_freshness_record_id_fkey. document_details carries the
//      freshness trigger and is a cascade child of records, so purgeRun must
//      delete it explicitly before the records.
//
// "Nothing is deleted" is read as the residue BEFORE and AFTER the refused
// call being equal and non-empty (Verification 14: both sides exist).
import { freshOpportunity, freshDocument, tearDown, purgeRun, residueOf, admin } from './fixtures.mjs'
import { readFileSync } from 'node:fs'

const TAG = process.argv[2] ?? 'purgerun'
const results = []
const check = (label, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`) }
const owner = JSON.parse(readFileSync('session-ref.json', 'utf8')).user.id
const db = admin()

const fx = await freshOpportunity(TAG)
const ids = [fx.contactId, fx.oppId]
const doc = await freshDocument(TAG)
const allIds = [...ids, doc.accountId, doc.bedId, doc.documentId]
try {
  const before = await residueOf(ids)
  check('precondition: the fixture has rows in several tables', Object.keys(before).length >= 4, JSON.stringify(before))
  const docBefore = await residueOf([doc.documentId])
  check('precondition: the run holds a document with its document_details row', docBefore['document_details.record_id'] === 1, JSON.stringify(docBefore))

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
  // P3, P4
  let td = { purged: 0 }, tdErr = null
  try { td = await tearDown(TAG, { purge: true }) } catch (e) { tdErr = e.message }
  check('P4: the purge of a run holding a document COMPLETES (no 409 on record_freshness_record_id_fkey)', tdErr === null, tdErr ?? 'completed')
  // A half-run purge (only ever under a calibration that removes a stop) can
  // delete a record's revisions and then fail on the record, which leaves it
  // LIVE and nameless, so the tag can no longer find it. Found 2026-12-11: one
  // live contact from calibrate-purge-run's J2. The fixture's own ids are
  // therefore checked directly, and anything still live is soft deleted and
  // reported, never left.
  const { data: stillLive, error: slErr } = await db.from('records').select('id').in('id', allIds).is('deleted_at', null).range(0, allIds.length)
  if (slErr) throw new Error(`still-live check: ${slErr.message}`)
  if (stillLive.length) {
    const { error: sdErr } = await db.from('records').update({ deleted_at: new Date().toISOString() }).in('id', stillLive.map((r) => r.id)).eq('owner_id', owner)
    if (sdErr) throw new Error(`soft delete of the stragglers: ${sdErr.message}`)
  }
  check('P3: no fixture record outlived the teardown live', stillLive.length === 0, `${stillLive.length} soft deleted by id`)
  const left = await residueOf(allIds)
  check('P3: tearDown({ purge: true }) purges the run: no row of its records in any table',
    td.purged === allIds.length && Object.keys(left).length === 0, `purged ${td.purged} of ${allIds.length}; left ${JSON.stringify(left)}`)
}
const failed = results.filter((x) => !x).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
process.exit(failed ? 1 : 0)
