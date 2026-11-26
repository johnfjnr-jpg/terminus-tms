#!/usr/bin/env node
// TIDY_1 NEW (John, 2026-11-26): a READ-ONLY census of records handed over
// before the handover ledger (b5268aa, 2026-09-09). Nothing here writes.
//
//   node --env-file=.env scripts/tidy-1/handover-census.mjs
//
// THE SIGNATURE OF A HANDOVER, read from the data: a LIVE record whose owner
// is not the author of its own revision 1. The system never produces that on
// its own: every create path writes owner_id = auth.uid() and the first
// revision as the same caller. A record whose owner changed after creation
// is either a fixture handed away (an admin write) or a real reassignment,
// and the census separates them by evidence rather than by guessing:
//   - who wrote revision 1 (the probe session account, or someone else);
//   - whether the name carries a fixture tag shape (an uppercase run with
//     digits, as the fixture ledger mints them, or a known walk prefix);
//   - when it was created (before or after 2026-09-09).
//
// Two populations, both with exact counts asserted (Verification 17):
//   A. every live record created before 2026-09-09 with the handover
//      signature, any owner;
//   B. every live record R1's owner holds (the brief's 4, 8 and 5), each with
//      its signature, so the brief's count is checked rather than assumed.
//
// A calibration (Verification 13): R1 itself, now soft-deleted, is read with
// the same classifier and must read "handover, session author, tagged". A
// zero in population A means nothing until the classifier fires on R1.
import { admin } from '../fixtures.mjs'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const db = admin()
const must = ({ data, error, count }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return count ?? data }
mkdirSync('.verify/tidy-1', { recursive: true })
const LEDGER = '2026-09-09T00:00:00Z'
const SESSION = JSON.parse(readFileSync('session-ref.json', 'utf8')).user?.id
if (!SESSION) throw new Error('no session user id')
const R1 = JSON.parse(readFileSync('.verify/tidy-1/p4-r1.json', 'utf8'))

async function paged(build, what) {
  const out = []
  for (let from = 0; ; from += 1000) {
    const page = must(await build().order('id').range(from, from + 999), what)
    out.push(...page); if (page.length < 1000) break
  }
  return out
}
async function firstRevisions(ids) {
  const first = new Map()
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200)
    const n = must(await db.from('record_revisions').select('id', { count: 'exact', head: true }).in('record_id', chunk).eq('revision_number', 1), 'rev1 count')
    const rows = await paged(() => db.from('record_revisions').select('record_id, created_by, payload->>name').in('record_id', chunk).eq('revision_number', 1), 'rev1')
    if (rows.length !== n) throw new Error(`walked ${rows.length} first revisions of ${n}`)
    for (const r of rows) first.set(r.record_id, r)
  }
  return first
}
const TAGGED = (name) => /\b[A-Z][A-Z0-9]*\d[A-Z0-9]*\b/.test(name ?? '') || /R5WALK|harness|probe|fixture|calib/i.test(name ?? '')
const classify = (rec, rev1) => ({
  handover: !!rev1 && rev1.created_by !== rec.owner_id,
  sessionAuthor: rev1?.created_by === SESSION,
  tagged: TAGGED(rev1?.name),
  beforeLedger: rec.created_at < LEDGER,
  noRevision1: !rev1,
})

// ── A ─────────────────────────────────────────────────────────────────────
const live = await paged(() => db.from('records').select('id, record_type, owner_id, created_at').is('deleted_at', null), 'live records')
const liveN = must(await db.from('records').select('id', { count: 'exact', head: true }).is('deleted_at', null), 'live count')
if (live.length !== liveN) throw new Error(`walked ${live.length} live records of ${liveN}`)
const first = await firstRevisions(live.map((r) => r.id))
const owners = new Map(); const ownerLabel = (id) => { if (!owners.has(id)) owners.set(id, id === SESSION ? 'session' : `owner-${owners.size + 1}`); return owners.get(id) }
const A = []
for (const r of live) {
  const c = classify(r, first.get(r.id))
  if (c.handover && c.beforeLedger) A.push({ id: r.id, type: r.record_type, owner: ownerLabel(r.owner_id), ...c })
}
const tally = (rows, f) => rows.reduce((m, x) => { const k = f(x); m[k] = (m[k] ?? 0) + 1; return m }, {})

// ── B ─────────────────────────────────────────────────────────────────────
const held = live.filter((r) => r.owner_id === R1.owner)
const B = held.map((r) => ({ id: r.id, type: r.record_type, ...classify(r, first.get(r.id)) }))

// ── calibration on R1 ─────────────────────────────────────────────────────
const r1rec = must(await db.from('records').select('id, owner_id, created_at, deleted_at').eq('id', R1.id).single(), 'R1')
const r1c = classify(r1rec, (await firstRevisions([R1.id])).get(R1.id))
const calibrated = r1c.handover && r1c.sessionAuthor && r1c.tagged && r1c.beforeLedger

const result = {
  population: { liveRecords: live.length, withRevision1: first.size, liveWithoutRevision1: live.length - first.size },
  calibration: { r1: r1c, r1SoftDeleted: !!r1rec.deleted_at, fired: calibrated },
  A: { handedOverBeforeLedger: A.length,
    byTypeAndEvidence: tally(A, (x) => `${x.type} | ${x.sessionAuthor ? 'session author' : 'other author'} | ${x.tagged ? 'tagged name' : 'plain name'}`),
    byOwner: tally(A, (x) => x.owner) },
  B: { r1OwnerLive: B.length, byType: tally(B, (x) => x.type),
    byTypeAndEvidence: tally(B, (x) => `${x.type} | ${x.handover ? 'handover' : 'own creation'} | ${x.sessionAuthor ? 'session author' : 'other author'} | ${x.tagged ? 'tagged' : 'plain'} | ${x.beforeLedger ? 'before 09-09' : 'after 09-09'}`) },
}
writeFileSync('.verify/tidy-1/handover-census.json', JSON.stringify({ ...result, Adetail: A, Bdetail: B }, null, 2))
console.log(JSON.stringify(result, null, 2))
if (!calibrated) { console.error('CALIBRATION DID NOT FIRE on R1: the counts above are not evidence'); process.exit(3) }
