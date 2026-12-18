// STEADY_2 item 2d: THE HARNESS RESIDUE SCOPE, defined ONCE (John's rulings of
// 2026-12-15 and, widened, 2026-12-17). The dry run and the real run both
// import it, so the set the dry run reports is the set the real run deletes by
// construction (Verification 20).
//
// SCOPE, two filters, both always:
//   AGE    deleted_at is set and before CUTOFF (a fixed instant). Live records
//          are never in scope.
//   KIND   EITHER record_type LIKE 'harness_%' (the ruled harness residue),
//          OR (widened 2026-12-17) a record whose parent_record_id chain
//          reaches such a record. CONSERVATIVE READING, stated: every record
//          on the chain between it and the harness ancestor must itself be in
//          scope (soft deleted before the cutoff). A child under a live or
//          recently deleted intermediate is not in scope.
// Never filtered by owner: the census found these under 8 accounts.
// A live child keeps its parents through the STEADY_1 keep set (purge-lib's
// enumerate: "pointed at by parent_record_id"), and everything under a kept
// record is kept too.
//
// THE STAGE GATE RULES: the harness-typed stage_gate_rules are config rows,
// not records. Ruled: the 23 of the 2026-09-13 harness type are deleted as
// their own explicit step, AFTER the records, with their count checked.
import { PurgeStop, stopWith, count, walk, chunksOf, mapLimit, deleteRecovering } from '../steady-1/purge-lib.mjs'

export const CUTOFF = '2026-12-15T00:00:00.000Z'
export const HARNESS_LIKE = 'harness\\_%'
export const isHarness = (r) => typeof r?.record_type === 'string' && r.record_type.startsWith('harness_')
const aged = (r) => !!r && r.deleted_at !== null && r.deleted_at !== undefined && r.deleted_at < CUTOFF
export const harnessInScope = (r) => isHarness(r) && aged(r)

// The widened scope. `byId` is the full records walk.
export function inScope(r, byId) {
  if (!aged(r)) return false
  if (isHarness(r)) return true
  const seen = new Set([r.id])
  let p = r.parent_record_id ? byId.get(r.parent_record_id) : null
  while (p) {
    if (seen.has(p.id)) return false            // a cycle reaches no harness record
    seen.add(p.id)
    if (!aged(p)) return false                  // the chain passes a record out of scope
    if (isHarness(p)) return true
    p = p.parent_record_id ? byId.get(p.parent_record_id) : null
  }
  return false
}

// THE TWO FILTERS, SERVER SIDE, for a set of ids. `parentOf` maps each
// non-harness id to its parent, as enumerated; `inSet` is the whole deletion
// set. Harness ids must re-count with type AND age; every other id must
// re-count with age AND not-harness AND its enumerated parent, and that parent
// must be in the deletion set too (so its own chain is checked by its own
// row). Returns { harness, children } id lists for the delete.
export async function splitByKind(ids, parentOf, inSet, what) {
  const harness = [], children = []
  for (const id of ids) {
    if (parentOf[id] === undefined) harness.push(id)
    else {
      if (!inSet.has(parentOf[id])) stopWith(`${what}: a child's parent is not in the deletion set`)
      children.push(id)
    }
  }
  return { harness, children }
}
export async function rederiveHarness(db, ids, { parentOf, inSet, cutoff, what }) {
  const { harness, children } = await splitByKind(ids, parentOf, inSet, what)
  let got = 0
  for (const c of chunksOf(harness)) {
    got += await count(db.from('records').select('id', { count: 'exact', head: true })
      .in('id', c).like('record_type', HARNESS_LIKE).lt('deleted_at', cutoff), `${what} harness filters`)
  }
  for (const c of chunksOf(children, 100)) {
    const parents = [...new Set(c.map((id) => parentOf[id]))]
    got += await count(db.from('records').select('id', { count: 'exact', head: true })
      .in('id', c).not('record_type', 'like', HARNESS_LIKE).lt('deleted_at', cutoff).in('parent_record_id', parents), `${what} child filters`)
  }
  if (got !== ids.length) stopWith(`${what}: re-derived ${got} of ${ids.length} records with both filters; the set differs from the dry run's`)
}

// The records delete, with both filters ON THE DELETE ITSELF.
export async function deleteHarnessRecords(db, ids, { parentOf, inSet, cutoff, what }) {
  const { harness, children } = await splitByKind(ids, parentOf, inSet, what)
  let n = 0
  const del = async (c, extra, label) => deleteRecovering(
    () => extra(db.from('records').delete().in('id', c)).select('id'),
    () => count(db.from('records').select('id', { count: 'exact', head: true }).in('id', c), `re-read ${label}`), c.length, `delete ${label}`)
  for (const c of chunksOf(harness)) n += await del(c, (q) => q.like('record_type', HARNESS_LIKE).lt('deleted_at', cutoff), 'harness records')
  for (const c of chunksOf(children, 100)) {
    const parents = [...new Set(c.map((id) => parentOf[id]))]
    n += await del(c, (q) => q.not('record_type', 'like', HARNESS_LIKE).lt('deleted_at', cutoff).in('parent_record_id', parents), 'child records')
  }
  if (n !== ids.length) throw new Error(`${what}: deleted ${n} of ${ids.length} records`)
  return n
}

// The harness-typed stage_gate_rules, by type, with the first record of each
// type (to name the 2026-09-13 one by date, never by tag).
export async function harnessRules(db) {
  const rules = await walk(db, 'stage_gate_rules', 'id, record_type', (q) => q.like('record_type', HARNESS_LIKE))
  const byType = new Map()
  for (const r of rules) (byType.get(r.record_type) ?? byType.set(r.record_type, []).get(r.record_type)).push(r.id)
  const types = []
  for (const [t, ids] of byType) {
    const recs = await walk(db, 'records', 'id, created_at, deleted_at', (q) => q.eq('record_type', t))
    const first = recs.map((r) => r.created_at).sort()[0] ?? null
    types.push({ type: t, ruleIds: [...ids].sort(), records: recs.length, live: recs.filter((r) => r.deleted_at === null).length, first })
  }
  return { rules, types }
}
export const RULE_TYPE_DAY = '2026-09-13'

export { PurgeStop, mapLimit }
