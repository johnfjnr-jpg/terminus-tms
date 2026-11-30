#!/usr/bin/env node
// TIDY_1 R1 (John, 2026-11-26): the PROPOSED removal of the live
// fixture-shaped opportunity the TQ_RESTORE X2 census found. A DATA CHANGE,
// so it does nothing without John's approval:
//
//   R1_APPROVED=1 node --env-file=.env scripts/tidy-1/r1-soft-delete.mjs
//
// WHAT IT WRITES, and nothing else: records.deleted_at = now() on ONE row.
// A SOFT delete (Verification 11): its revisions, details, contact link,
// freshness row and audit row stay, because they are history and the foreign
// keys onto records are ON DELETE RESTRICT. Its reference code stays on the
// soft-deleted row, and no reference_number_counters row is touched.
//
// R1 is RE-DERIVED here, never typed: the one record carrying the X2
// census's 2026-09-06 exact candidates. Before writing it must still be:
// an opportunity, live, named "R5WALK Opportunity", at revision 5, with no
// deal_sheet_versions, approvals or transition_requests (the Phase 0
// inventory). Any difference stops it. Afterwards deleted_at is RE-QUERIED,
// never read from the update's own answer.
import { admin } from '../fixtures.mjs'
import { readFileSync } from 'node:fs'

if (process.env.R1_APPROVED !== '1') {
  console.error('refused: R1 is a data change and needs John\'s approval (R1_APPROVED=1).')
  process.exit(2)
}
const db = admin()
const must = ({ data, error, count }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return count ?? data }
const stop = (why) => { console.error(`STOPPED, nothing written: ${why}`); process.exit(3) }

const x2 = JSON.parse(readFileSync('.verify/tq-restore/x2-census.json', 'utf8'))
const ids = [...new Set(x2.exact.filter((c) => c.at.startsWith('2026-09-06')).map((c) => c.record))]
if (ids.length !== 1) stop(`expected one R1 record, found ${ids.length}`)
const R1 = ids[0]

const rec = must(await db.from('records').select('record_type, deleted_at').eq('id', R1).single(), 'record')
if (rec.record_type !== 'opportunity') stop(`not an opportunity: ${rec.record_type}`)
if (rec.deleted_at) stop('already soft-deleted')
const last = must(await db.from('record_revisions').select('revision_number, payload->>name').eq('record_id', R1)
  .order('revision_number', { ascending: false }).limit(1), 'latest revision')[0]
if (last?.name !== 'R5WALK Opportunity') stop('its name is not the fixture name the inventory read')
if (last?.revision_number !== 5) stop(`it has moved since the inventory: revision ${last?.revision_number}`)
for (const t of ['deal_sheet_versions', 'approvals', 'transition_requests']) {
  const n = must(await db.from(t).select('*', { count: 'exact', head: true }).eq('record_id', R1), t)
  if (n !== 0) stop(`${t} now holds ${n} row(s)`)
}

must(await db.from('records').update({ deleted_at: new Date().toISOString() }).eq('id', R1).is('deleted_at', null), 'soft delete')
const after = must(await db.from('records').select('deleted_at').eq('id', R1).single(), 're-query')
if (!after.deleted_at) { console.error('FAILED: deleted_at is still null on re-query'); process.exit(4) }
const live = must(await db.from('records').select('id', { count: 'exact', head: true }).eq('record_type', 'opportunity').is('deleted_at', null), 'live count')
console.log(`R1 soft-deleted; re-query confirms deleted_at is set. Live opportunities now: ${live}.`)
