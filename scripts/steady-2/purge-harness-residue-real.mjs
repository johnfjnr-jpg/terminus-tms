#!/usr/bin/env node
// STEADY_2 item 2d: the harness residue purge, THE REAL RUN (John's ruling of
// 2026-12-17). NOT RUN BY CLAUDE CODE. John runs it himself.
//
// It deletes nothing the dry run (purge-harness-residue.mjs) did not name, with
// STEADY_1's safeguards. Every step is a stop if it fails:
//
//   1. PURGE_APPROVED=1 must be set.
//   2. ~/terminus-tms-backups/<date>/PURGE_HARNESS_SIGNED_OFF must exist:
//      John's deliberate sign-off, created by hand; this script never creates
//      it. Its own name, so a sign-off for the STEADY_1 purge
//      (PURGE_SIGNED_OFF) cannot authorise this one. <date> is today (local),
//      or PURGE_DATE.
//   3. ~/terminus-tms-backups/<date>/purge-harness/PURGE_IN_FLIGHT must NOT
//      exist. Written before the first delete, removed only after the census
//      passes. After a stop: John deletes it by hand, re-runs the dry run for a
//      fresh manifest, and runs this again. A stop leaves test data part
//      cleaned, which is harmless; the foreign keys enforce the order.
//   4. The manifest (purge-harness/manifest.json, version 'harness-1', written
//      by the dry run that day) is read, and the WHOLE enumeration is re-run
//      with the same scope (harness-scope.mjs) and cutoff. The deletion set,
//      the keep set, each child's parent and the 23 rule ids must equal the
//      manifest's exactly, and S1, S2 and S3 must pass again. Then, before the
//      first delete, the manifest is renamed manifest.consumed-<time>.json, so
//      it is used by at most one run.
//   5. Phase 1, chunk by chunk (200 records): the chunk re-derives with BOTH
//      filters (harness: type AND deleted before the cutoff; a child: deleted
//      before the cutoff AND not harness AND its enumerated parent, itself in
//      the set); every child table's rows re-derive equal to the manifest's;
//      all are exported as JSON lines (fsynced, read back); only then deleted.
//   6. Phase 2, the records, a record before any record in the set it points
//      at, 25 at a time: re-derived with both filters, exported with their
//      cascade rows, document_details deleted explicitly first (fix A, which
//      STAYS), then the records deleted with both filters ON THE DELETE; the
//      cascades asserted empty.
//   7. Phase 3, THE 23 stage_gate_rules of the 2026-09-13 harness type, as
//      their own step after the records: re-read by id AND type, must be
//      exactly the manifest's 23; exported; deleted by id AND type; the count
//      deleted must be 23; a re-read must find 0.
//   8. The census: the scope re-enumerates to exactly the keep set, no row of
//      a deleted record is left in any table, and no rule of the type remains.
//      Only then is the in-flight marker removed.
//
// A request that gets no HTTP response (status 0) is retried with backoff;
// a delete is retried only when a re-read proves it was not applied
// (purge-lib's settle and deleteRecovering). Every line carries its time.
// reference_number_counters is never read or written. Live records are never
// in scope. No record id is printed; the export holds the rows, outside the
// repository.
//
//   PURGE_APPROVED=1 node --env-file=.env scripts/steady-2/purge-harness-residue-real.mjs
//
// CHECK ONLY: PURGE_CHECK_ONLY=1 runs step 4 (the re-enumeration against the
// manifest) and EXITS before the manifest is consumed, the marker written, or
// anything deleted. It needs no approval or sign-off, because it reaches no
// write: the exit sits directly after step 4's last read.
//
//   PURGE_CHECK_ONLY=1 node --env-file=.env scripts/steady-2/purge-harness-residue-real.mjs
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, existsSync, unlinkSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { PurgeStop, chunksOf, count, walk, enumerate, purgeFromManifest, residueOfManifest, exportRows, deleteRecovering, mapLimit, backupDir, MANIFEST, IN_FLIGHT } from '../steady-1/purge-lib.mjs'
import { CUTOFF, isHarness, inScope, rederiveHarness, deleteHarnessRecords, harnessRules, RULE_TYPE_DAY } from './harness-scope.mjs'

export const SIGN_OFF = 'PURGE_HARNESS_SIGNED_OFF'
const say = (s = '') => console.log(s ? `${new Date().toISOString()}  ${s}` : '')
const refuse = (why) => { console.error(`${new Date().toISOString()}  REFUSED: ${why}`); process.exit(3) }
const stop = (why) => { console.error(`\n${new Date().toISOString()}  STOP: ${why}`); process.exit(2) }
const sameSet = (a, b) => a.length === b.length && (() => { const x = [...a].sort(), y = [...b].sort(); return x.every((v, i) => v === y[i]) })()

const CHECK_ONLY = process.env.PURGE_CHECK_ONLY === '1'
if (CHECK_ONLY && process.env.PURGE_APPROVED === '1') refuse('PURGE_CHECK_ONLY=1 and PURGE_APPROVED=1 together: choose one')
if (!CHECK_ONLY && process.env.PURGE_APPROVED !== '1') refuse('PURGE_APPROVED=1 is not set. This is the real harness purge; it runs only on John\'s approval.')
const dir = backupDir()
if (!CHECK_ONLY && !existsSync(join(dir, SIGN_OFF))) refuse(`no sign-off marker. John creates ${join(dir, SIGN_OFF)} by hand when he means to purge.`)
const purgeDir = join(dir, 'purge-harness')
const flight = join(purgeDir, IN_FLIGHT)
if (existsSync(flight)) refuse(`${flight} exists: an earlier run stopped part way. Delete it by hand, re-run the dry run for a fresh manifest, then run this again.`)
const mfile = join(purgeDir, MANIFEST)
if (!existsSync(mfile)) refuse(`no manifest at ${mfile}. Run the dry run first, the same day (a manifest is consumed by the run that uses it).`)

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
try {
  const manifest = JSON.parse(readFileSync(mfile, 'utf8'))
  if (manifest.version !== 'harness-1') refuse('the manifest is not a harness-1 manifest')
  if (manifest.cutoff !== CUTOFF) refuse(`the manifest's cutoff ${manifest.cutoff} is not the ruled ${CUTOFF}`)
  if (manifest.rules?.ids?.length !== 23 || manifest.rules.day !== RULE_TYPE_DAY) refuse('the manifest does not name the 23 rules of the ruled type')
  say(`harness purge REAL RUN; manifest of ${manifest.created}, cutoff ${CUTOFF}`)

  // 4. The whole enumeration again, same scope, same cutoff.
  const { del, keep, byId } = await enumerate(db, { P: new Set(), cutoff: CUTOFF, say, scope: inScope })
  const mDel = manifest.chunks.flatMap((c) => c.records)
  if (!sameSet([...del], mDel)) stop(`the deletion set re-enumerates to ${del.size} records; the manifest names ${mDel.length}. The set differs from the dry run's.`)
  if (!sameSet([...keep.keys()], manifest.keep)) stop(`the keep set re-enumerates to ${keep.size}; the manifest names ${manifest.keep.length}. The set differs from the dry run's.`)
  const parentOf = {}
  for (const id of del) { const r = byId.get(id); if (!isHarness(r)) parentOf[id] = r.parent_record_id }
  const pKeys = Object.keys(parentOf)
  if (!sameSet(pKeys, Object.keys(manifest.parentOf)) || pKeys.some((k) => parentOf[k] !== manifest.parentOf[k])) stop('a child\'s parent re-enumerates differently from the manifest\'s')
  const opts = { parentOf, inSet: del, cutoff: CUTOFF }
  await mapLimit(chunksOf(mDel.slice().sort()), 4, (c, i) => rederiveHarness(db, c, { ...opts, what: `S2 chunk ${i + 1}` }))
  const { types } = await harnessRules(db)
  const R = types.find((t) => t.type === manifest.rules.type)
  if (!R || !sameSet(R.ruleIds, manifest.rules.ids)) stop(`the ${RULE_TYPE_DAY} type's rules re-read as ${R?.ruleIds.length ?? 0}; the manifest names 23`)
  if (R.live) stop(`the ${RULE_TYPE_DAY} type now has ${R.live} live records; its rules gate them`)
  say(`re-enumerated: ${del.size} to delete and ${keep.size} kept, both equal to the manifest; S1, S2 and S3 pass; the 23 rules re-read equal`)
  if (CHECK_ONLY) { say('CHECK ONLY: stopping before the manifest is consumed. Nothing was written or deleted.'); process.exit(0) }

  mkdirSync(purgeDir, { recursive: true })
  const consumed = join(purgeDir, `manifest.consumed-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  renameSync(mfile, consumed)
  if (existsSync(mfile) || !existsSync(consumed)) stop('the manifest could not be marked consumed; nothing was deleted')
  writeFileSync(flight, `started ${new Date().toISOString()}; manifest of ${manifest.created}, now ${consumed}\n`)
  const exportDir = join(purgeDir, `export-${new Date().toISOString().replace(/[:.]/g, '-')}`)

  // 5 and 6. The engine, with this scope's two filters.
  const deleted = await purgeFromManifest(db, manifest, {
    exportDir, log: say,
    rederive: (ids, what) => rederiveHarness(db, ids, { ...opts, what }),
    deleteRecords: (ids) => deleteHarnessRecords(db, ids, { ...opts, what: 'records' }),
  })

  // 7. The rules, after the records, by id AND type, count checked.
  const T = manifest.rules.type
  const ruleRows = await walk(db, 'stage_gate_rules', '*', (q) => q.in('id', manifest.rules.ids).eq('record_type', T))
  if (!sameSet(ruleRows.map((r) => r.id), manifest.rules.ids)) stop(`the rules re-read as ${ruleRows.length} by id and type; the manifest names 23`)
  exportRows(join(exportDir, '3-rules'), 'stage_gate_rules.jsonl', ruleRows)
  const gone = await deleteRecovering(() => db.from('stage_gate_rules').delete().in('id', manifest.rules.ids).eq('record_type', T).select('id'),
    () => count(db.from('stage_gate_rules').select('id', { count: 'exact', head: true }).in('id', manifest.rules.ids), 're-read stage_gate_rules'), 23, 'delete stage_gate_rules')
  if (gone !== 23) throw new Error(`deleted ${gone} stage_gate_rules; the manifest names 23`)
  const rulesLeft = await count(db.from('stage_gate_rules').select('id', { count: 'exact', head: true }).eq('record_type', T), 'stage_gate_rules after')
  if (rulesLeft) throw new Error(`${rulesLeft} stage_gate_rules of the type remain after the delete`)
  deleted.stage_gate_rules = gone
  say('phase 3: 23 stage_gate_rules exported and deleted; 0 of the type remain')

  say('\nDELETED, every row exported first:')
  for (const [t, n] of Object.entries(deleted)) say(`  ${t.padEnd(40)} ${String(n).padStart(8)}`)

  // 8. The census.
  const after = await enumerate(db, { P: new Set(), cutoff: CUTOFF, say, scope: inScope })
  const keepOk = sameSet([...after.S0], manifest.keep)
  const residue = await residueOfManifest(db, manifest)
  say(`\nCENSUS: in scope remaining ${after.S0.size}, keep set ${manifest.keep.length}, ${keepOk ? 'identical' : 'DIFFERENT'}; residue of deleted records: ${JSON.stringify(residue)}; rules of the type: ${rulesLeft}`)
  if (!keepOk || Object.keys(residue).length) stop('the census did not come back clean. The in-flight marker is left in place.')
  unlinkSync(flight)
  say(`HARNESS PURGE COMPLETE. Export: ${exportDir}`)
  say('Next (John, SQL Editor): analyze public.records, public.record_revisions, public.record_freshness;')
} catch (e) {
  if (e instanceof PurgeStop) stop(e.message)
  console.error(e)
  process.exit(1)
}
