#!/usr/bin/env node
// STEADY_2 item 2d: the harness residue purge, THE DRY RUN ONLY (John's rulings
// of 2026-12-15, WIDENED 2026-12-17). THIS SCRIPT CANNOT DELETE. Every database
// call it makes is a select; the only thing it writes is two local files: its
// own output (.verify/, gitignored) and the MANIFEST outside the repository
// (~/terminus-tms-backups/<date>/purge-harness/manifest.json), which names,
// chunk by chunk, every row the real run (purge-harness-residue-real.mjs,
// John's to run) may delete.
//
// SCOPE: harness-scope.mjs, the one definition both scripts import. Harness
// records soft deleted before the fixed cutoff, AND (widened) soft-deleted
// records before the cutoff whose parent chain reaches one. Never filtered by
// owner. Live records are never in scope. reference_number_counters is never
// read or written.
//
// THE KEEP SET is the STEADY_1 one, read from the same code (purge-lib's
// enumerate, given this scope). A live child keeps its parents ("pointed at by
// parent_record_id"), and everything under a kept record is kept too.
//
// THE STOPS: S1 the walk saw every record; S2 every chunk re-counts SERVER
// SIDE with both filters to its own size (harness: type AND age; a child: age
// AND not-harness AND its enumerated parent, which must itself be in the set);
// S3 after the closure nothing joins the set to anything outside it; and the
// harness part of the scope agrees with a server-side count of it.
//
// THE 23 stage_gate_rules of the 2026-09-13 harness type: a step of their own
// AFTER the records, in the manifest by id, with their count checked. The dry
// run STOPS if that type's rules are not exactly what the ruling names, or if
// any of the type's records would survive the purge.
//
// Read only: every error throws (Verification 8), and no record id or email is
// printed.
//
//   node --env-file=.env scripts/steady-2/purge-harness-residue.mjs
import { createClient } from '@supabase/supabase-js'
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PurgeStop, CHUNK, count, chunksOf, mapLimit, enumerate, buildManifest, manifestTotals, backupDir, MANIFEST } from '../steady-1/purge-lib.mjs'
import { CUTOFF, HARNESS_LIKE, isHarness, inScope, rederiveHarness, harnessRules, RULE_TYPE_DAY } from './harness-scope.mjs'

export { CUTOFF }
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
const OUT = process.env.DRY_OUT ?? '.verify/steady-2/purge-harness-dry-run.txt'
const lines = []
const say = (s = '') => { lines.push(s); console.log(s) }
const flush = () => { mkdirSync(OUT.replace(/\/[^/]+$/, ''), { recursive: true }); writeFileSync(OUT, `${lines.join('\n')}\n`) }
const stop = (why) => { say(`\nSTOP: ${why}`); flush(); process.exit(2) }

try {
  const t0 = Date.now()
  say(`harness residue purge DRY RUN (widened scope), read only, ${new Date().toISOString()}`)
  say(`scope: deleted_at < ${CUTOFF} (fixed) AND (record_type LIKE 'harness_%' OR a parent chain, every link in scope, reaching one); no owner filter`)

  const { recs, byId, S0, links, keep, del } = await enumerate(db, { P: new Set(), cutoff: CUTOFF, say, scope: inScope })

  // The two parts of the scope, and the widened part measured against the
  // population the ruling named (soft-deleted children under in-scope harness).
  const harnessS0 = [...S0].filter((id) => isHarness(byId.get(id)))
  const childS0 = [...S0].filter((id) => !isHarness(byId.get(id)))
  const kind = (ids) => { const k = {}; for (const id of ids) { const t = byId.get(id).record_type; const n = t.startsWith('harness_') ? 'harness_*' : t; k[n] = (k[n] ?? 0) + 1 } return Object.entries(k).sort().map(([t, n]) => `${t} ${n}`).join(', ') }
  say(`in scope: ${S0.size} (harness ${harnessS0.length}; children by chain ${childS0.length}: ${kind(childS0)})`)
  const harnessSet = new Set(harnessS0)
  const direct = recs.filter((r) => !isHarness(r) && r.parent_record_id && harnessSet.has(r.parent_record_id))
  const directOut = direct.filter((r) => !S0.has(r.id))
  const why = {}
  for (const r of directOut) { const k = r.deleted_at === null ? 'live' : 'soft deleted on or after the cutoff'; why[k] = (why[k] ?? 0) + 1 }
  say(`direct children of in-scope harness records: ${direct.length}; in scope ${direct.length - directOut.length}; out of scope ${directOut.length}${directOut.length ? ` (${Object.entries(why).map(([k, n]) => `${k} ${n}`).join(', ')})` : ''}`)

  // The server agrees with the walk about the harness part.
  const serverHarness = await count(db.from('records').select('id', { count: 'exact', head: true })
    .like('record_type', HARNESS_LIKE).lt('deleted_at', CUTOFF), 'harness scope count')
  if (serverHarness !== harnessS0.length) stop(`the walk found ${harnessS0.length} harness records in scope and the server counts ${serverHarness}`)
  say(`harness scope agrees: walk ${harnessS0.length} = server count ${serverHarness}`)

  // S2: both filters, server side, per chunk.
  const parentOf = {}
  for (const id of del) { const r = byId.get(id); if (!isHarness(r)) parentOf[id] = r.parent_record_id }
  const ids = chunksOf([...del].sort())
  await mapLimit(ids, 4, (c, i) => rederiveHarness(db, c, { parentOf, inSet: del, cutoff: CUTOFF, what: `S2 chunk ${i + 1}` }))
  say(`S2 all ${ids.length} chunks of ${CHUNK} re-count with both filters to their own size`)

  // The rules, checked before the counts so a wrong premise stops early.
  const { rules, types } = await harnessRules(db)
  const ruled = types.filter((t) => t.first && t.first.startsWith(RULE_TYPE_DAY))
  if (ruled.length !== 1) stop(`expected exactly one harness type with rules first created on ${RULE_TYPE_DAY}; found ${ruled.length}`)
  const R = ruled[0]
  if (R.ruleIds.length !== 23) stop(`the ${RULE_TYPE_DAY} harness type has ${R.ruleIds.length} rules; the ruling names 23`)
  const Rrecs = recs.filter((r) => r.record_type === R.type)
  const RrecsGoing = Rrecs.filter((r) => del.has(r.id)).length
  // Measured 2026-12-18: the type's 3 records are soft deleted and KEPT, each
  // under the keep set's "pointed at by parent_record_id" because live
  // document children hang under them. The ruling deletes the 23 rules anyway,
  // after the records: nothing references stage_gate_rules (no foreign key, no
  // rule_id column in any migration), and a rule only gates a transition of a
  // LIVE record of its type. So the stop is on a live record of the type.
  if (R.live) stop(`the ${RULE_TYPE_DAY} type has ${R.live} live records; its rules gate them, so they are not deleted`)
  const RrecsKept = Rrecs.filter((r) => keep.has(r.id)).length

  const sumBy = async (table, col) => (await mapLimit(ids, 4, async (c) => count(db.from(table).select(col, { count: 'exact', head: true }).in(col, c), `${table}.${col}`))).reduce((a, b) => a + b, 0)
  const m = await buildManifest(db, { P: new Set(), cutoff: CUTOFF, del, keep, byId })
  const totals = manifestTotals(m)
  const WOULD = [
    ['1 approvals', totals.approvals ?? 0],
    ['2 transition_requests', totals.transition_requests ?? 0],
    ['3 deal_sheet_versions', totals.deal_sheet_versions ?? 0],
    ['4 record_contact_stances', totals.record_contact_stances ?? 0],
    ['4 record_contacts', totals.record_contacts ?? 0],
    ['5 audit_log', await sumBy('audit_log', 'record_id'), 'audit_log'],
    ['6 record_revisions', await sumBy('record_revisions', 'record_id'), 'record_revisions'],
    ['7 record_freshness (cascade)', await sumBy('record_freshness', 'record_id'), 'record_freshness (cascade)'],
    ['7 opportunity_details (cascade)', await sumBy('opportunity_details', 'record_id'), 'opportunity_details (cascade)'],
    ['7 document_details (explicit, then cascade)', await sumBy('document_details', 'record_id'), 'document_details (cascade)'],
    ['7 roles (cascade)', await sumBy('roles', 'record_id'), 'roles (cascade)'],
    ['7 track_approvers (cascade)', await sumBy('track_approvers', 'record_id'), 'track_approvers (cascade)'],
    ['7 records', del.size, 'records'],
    ['8 stage_gate_rules of the 2026-09-13 harness type', R.ruleIds.length],
  ]
  const off = WOULD.filter(([, n, k]) => k && (totals[k] ?? 0) !== n).map(([t, n, k]) => `${t}: counted ${n}, manifest ${totals[k] ?? 0}`)
  if (off.length) stop(`the manifest disagrees with the server counts: ${off.join('; ')}`)
  say('\nWOULD DELETE (nothing was deleted), in the purge order; every count above agrees with the manifest')
  for (const [t, n] of WOULD) say(`  ${t.padEnd(52)} ${String(n).padStart(8)}`)
  say(`  records by kind: ${kind(del)}`)
  const types2 = new Set([...del].map((id) => byId.get(id).record_type).filter((t) => t.startsWith('harness_')))
  const owners = {}
  for (const id of del) { const o = byId.get(id).owner_id; owners[o] = (owners[o] ?? 0) + 1 }
  say(`  across ${types2.size} synthetic harness types, under ${Object.keys(owners).length} accounts (sizes: ${Object.values(owners).sort((a, b) => b - a).join(', ')}; not named)`)
  const months = {}
  for (const id of del) { const mo = String(byId.get(id).deleted_at).slice(0, 7); months[mo] = (months[mo] ?? 0) + 1 }
  say(`  by month soft deleted: ${Object.entries(months).sort().map(([mo, n]) => `${mo} ${n}`).join(', ')}`)
  const RliveKids = recs.filter((r) => r.deleted_at === null && Rrecs.some((p) => p.id === r.parent_record_id)).length
  say(`  stage_gate_rules: ${R.ruleIds.length} on the ${RULE_TYPE_DAY} type, after the records. Its ${Rrecs.length} records: 0 live, ${RrecsGoing} deleted, ${RrecsKept} kept (${RliveKids} live children under them); ${rules.length - R.ruleIds.length} harness-typed rules on other types, untouched`)

  const reasons = {}
  for (const w of keep.values()) reasons[w] = (reasons[w] ?? 0) + 1
  say('\nKEEP SET')
  say(`  in scope before the keep set: ${S0.size}`)
  say(`  kept: ${keep.size} (${kind([...keep.keys()])})`)
  for (const [w, n] of Object.entries(reasons).sort((a, b) => b[1] - a[1])) say(`    ${w.padEnd(48)} ${String(n).padStart(6)}`)
  const liveUnder = recs.filter((r) => r.deleted_at === null && r.parent_record_id && keep.has(r.parent_record_id))
  say(`  live records whose parent is kept: ${liveUnder.length} (${kind(liveUnder.map((r) => r.id))})`)
  const linksKept = links.filter((l) => keep.has(l.record_id) || keep.has(l.contact_id)).length
  say(`  record_contacts links touching a kept record: ${linksKept}`)
  const harness = recs.filter(isHarness)
  say(`  harness records out of scope: live ${harness.filter((r) => r.deleted_at === null).length} (never touched); soft deleted on or after the cutoff ${harness.filter((r) => r.deleted_at !== null && r.deleted_at >= CUTOFF).length}`)

  // The manifest, outside the repository, for the real run.
  const manifest = { ...m, version: 'harness-1', scope: 'STEADY_2 item 2d widened 2026-12-17', parentOf, rules: { type: R.type, day: RULE_TYPE_DAY, ids: R.ruleIds } }
  const dir = join(backupDir(), 'purge-harness')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, MANIFEST)
  if (existsSync(file)) say('\nmanifest: replacing the one already in this date\'s folder')
  writeFileSync(file, JSON.stringify(manifest))
  const back = JSON.parse(readFileSync(file, 'utf8'))
  if (back.deleteCount !== del.size || back.keep.length !== keep.size || back.rules.ids.length !== 23) stop('the manifest did not read back')
  say(`manifest written outside the repository (~/terminus-tms-backups/<date>/purge-harness/${MANIFEST}): ${m.chunks.length} chunks, ${m.layers.length} record layers, 23 rules`)
  say(`reference_number_counters: not read, not written.`)
  say(`\ndry run complete in ${Date.now() - t0} ms; nothing was deleted`)
  flush()
} catch (e) {
  if (e instanceof PurgeStop) stop(e.message)
  say(`\nFAILED: ${e.message}`); flush(); process.exit(1)
}
