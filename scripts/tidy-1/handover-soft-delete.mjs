#!/usr/bin/env node
// TIDY_1 L (John, 2026-11-26, APPROVED): soft-delete the four pre-ledger
// handover fixtures the handover census found, each the way R1 was.
//
//   L_APPROVED=1 node --env-file=.env scripts/tidy-1/handover-soft-delete.mjs
//
// RE-DERIVED, never typed: the census's population A
// (.verify/tidy-1/handover-census.json), which must hold exactly the four
// approved names and nothing else. Each record is then STATE-CHECKED live
// before any write, and the run stops with NOTHING written if any one fails:
//   - an opportunity, still live;
//   - its latest name is the approved one, and it is at revision 1;
//   - still the handover signature: its owner is not the author of revision 1,
//     and that author is the probe session account;
//   - no deal_sheet_versions, approvals or transition_requests.
// The write is records.deleted_at on those four rows only, with
// deleted_at is null in the update (the same write as tearDown and R1).
// Afterwards each deleted_at is RE-QUERIED. A soft delete keeps every child.
import { admin } from '../fixtures.mjs'
import { readFileSync, writeFileSync } from 'node:fs'

if (process.env.L_APPROVED !== '1') { console.error('refused: a data change; needs John\'s approval (L_APPROVED=1).'); process.exit(2) }
const db = admin()
const must = ({ data, error, count }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return count ?? data }
const stop = (why) => { console.error(`STOPPED, nothing written: ${why}`); process.exit(3) }

const APPROVED = ['R5DBG6 Opportunity', 'R41SWB Opportunity', 'R41SWEEPB Opportunity', 'R41CLICK Opportunity']
const SESSION = JSON.parse(readFileSync('session-ref.json', 'utf8')).user?.id
const census = JSON.parse(readFileSync('.verify/tidy-1/handover-census.json', 'utf8'))
const ids = census.Adetail.map((a) => a.id)
if (ids.length !== APPROVED.length) stop(`the census names ${ids.length} records, the approval names ${APPROVED.length}`)

const before = []
for (const id of ids) {
  const rec = must(await db.from('records').select('record_type, owner_id, deleted_at').eq('id', id).single(), 'record')
  const revs = must(await db.from('record_revisions').select('revision_number, created_by, payload->>name').eq('record_id', id).order('revision_number'), 'revisions')
  const name = revs.at(-1)?.name
  if (rec.record_type !== 'opportunity') stop(`${name}: not an opportunity`)
  if (rec.deleted_at) stop(`${name}: already deleted`)
  if (!APPROVED.includes(name)) stop(`a census record is named ${JSON.stringify(name)}, which is not approved`)
  if (revs.length !== 1) stop(`${name}: at revision ${revs.length}, not 1`)
  if (revs[0].created_by === rec.owner_id || revs[0].created_by !== SESSION) stop(`${name}: no longer the handover signature`)
  for (const t of ['deal_sheet_versions', 'approvals', 'transition_requests']) {
    const n = must(await db.from(t).select('*', { count: 'exact', head: true }).eq('record_id', id), t)
    if (n) stop(`${name}: ${t} holds ${n}`)
  }
  before.push({ id, name, deleted_at: rec.deleted_at })
}
if (new Set(before.map((b) => b.name)).size !== APPROVED.length) stop('the four approved names are not each matched once')

const liveBefore = must(await db.from('records').select('id', { count: 'exact', head: true }).eq('record_type', 'opportunity').is('deleted_at', null), 'live before')
must(await db.from('records').update({ deleted_at: new Date().toISOString() }).in('id', ids).is('deleted_at', null), 'soft delete')
const after = []
for (const b of before) {
  const r = must(await db.from('records').select('deleted_at').eq('id', b.id).single(), 're-query')
  after.push({ name: b.name, before: b.deleted_at, after: r.deleted_at })
}
const liveAfter = must(await db.from('records').select('id', { count: 'exact', head: true }).eq('record_type', 'opportunity').is('deleted_at', null), 'live after')
writeFileSync('.verify/tidy-1/l-result.json', JSON.stringify({ after, liveBefore, liveAfter }, null, 2))
for (const a of after) console.log(`${a.name.padEnd(24)} deleted_at ${a.before} -> ${a.after}`)
console.log(`live opportunities ${liveBefore} -> ${liveAfter}`)
if (after.some((a) => !a.after)) { console.error('FAILED: a deleted_at is still null on re-query'); process.exit(4) }
