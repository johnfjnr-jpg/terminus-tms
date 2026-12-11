#!/usr/bin/env node
// STEADY_1 purge of probe residue: THE REAL RUN (John's ruling 5, 2026-12-11).
// NOT RUN BY CLAUDE CODE. It runs only when John runs it, after his backup.
//
// It deletes nothing the dry run did not name. The sequence, and every step is
// a stop if it fails:
//
//   1. PURGE_APPROVED=1 must be set.
//   2. ~/terminus-tms-backups/<date>/BACKUP_TAKEN_AND_CHECKED must exist. John
//      creates it by hand after taking and checking the backup; this script
//      never creates it. <date> is today (local), or PURGE_DATE=YYYY-MM-DD.
//   3. ~/terminus-tms-backups/<date>/purge/PURGE_IN_FLIGHT must NOT exist. It
//      is written before the first delete and removed only after the census
//      passes, so its presence means an earlier run stopped part way: restore
//      from that run's export, or re-run the dry run, before trying again.
//   4. The manifest (~/terminus-tms-backups/<date>/purge/manifest.json, written
//      by the dry run that day) is read, and the WHOLE enumeration is re-run
//      with the manifest's own cutoff. The deletion set and the keep set must
//      equal the manifest's exactly, and S1, S2 and S3 must pass again.
//   5. Phase 1, chunk by chunk (200 records): the chunk's records re-derive
//      with BOTH filters (owner in the two probe accounts AND deleted_at before
//      the cutoff); every child table's rows re-derive and must equal the
//      manifest's; all of them are exported as JSON lines
//      (purge/1-children/<table>/chunk-NNNN.jsonl), fsynced and read back; only
//      then are they deleted, by id, in the order approvals, transition
//      requests, versions, contact stances, contact links, audit, revisions.
//   6. Phase 2, the records, a record before any record in the set it points
//      at, 25 at a time: re-derived with both filters, exported with their
//      cascade rows (purge/2-records/...), then deleted with both filters on
//      the delete itself; the cascade tables are asserted empty for them.
//   7. The census: nothing in scope remains but the keep set, unchanged, and no
//      row of a deleted record is left in any table. Only then is the in-flight
//      marker removed.
//
// reference_number_counters is never read or written. Live records are never
// in scope (the filters require deleted_at before the cutoff). No record id is
// printed; the export holds the rows, outside the repository.
//
//   PURGE_APPROVED=1 node --env-file=.env scripts/steady-1/purge-probe-residue-real.mjs
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, existsSync, unlinkSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { PurgeStop, chunksOf, probeAccounts, enumerate, recheckChunks, purgeFromManifest, censusAfter, backupDir, BACKUP_MARKER, MANIFEST, IN_FLIGHT } from './purge-lib.mjs'

const say = (s = '') => console.log(s)
const refuse = (why) => { console.error(`REFUSED: ${why}`); process.exit(3) }
const stop = (why) => { console.error(`\nSTOP: ${why}`); process.exit(2) }

if (process.env.PURGE_APPROVED !== '1') refuse('PURGE_APPROVED=1 is not set. This is the real purge; it runs only on John\'s approval.')
const dir = backupDir()
if (!existsSync(join(dir, BACKUP_MARKER))) refuse(`no backup marker. John creates ${join(dir, BACKUP_MARKER)} by hand once the backup is taken and checked.`)
const purgeDir = join(dir, 'purge')
const flight = join(purgeDir, IN_FLIGHT)
if (existsSync(flight)) refuse(`${flight} exists: an earlier run stopped part way. Restore from its export or re-run the dry run before trying again.`)
const mfile = join(purgeDir, MANIFEST)
if (!existsSync(mfile)) refuse(`no manifest at ${mfile}. Run the dry run first, the same day.`)

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
try {
  const manifest = JSON.parse(readFileSync(mfile, 'utf8'))
  if (manifest.version !== 1) refuse('the manifest is not version 1')
  const { cutoff } = manifest
  say(`purge REAL RUN, ${new Date().toISOString()}; manifest of ${manifest.created}, cutoff ${cutoff}`)

  // 4. The whole enumeration again, against the manifest's cutoff.
  const session = JSON.parse(readFileSync('session-ref.json', 'utf8'))
  const { P } = await probeAccounts(db, session.user.id)
  const sameSet = (a, b) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i])
  if (!sameSet([...P], manifest.probeAccounts)) stop('the probe accounts differ from the manifest\'s')
  const { del, keep } = await enumerate(db, { P, cutoff, say })
  const mDel = manifest.chunks.flatMap((c) => c.records)
  if (del.size !== mDel.length || !mDel.every((id) => del.has(id))) stop(`the deletion set re-enumerates to ${del.size} records; the manifest names ${mDel.length}. The set differs from the dry run's.`)
  if (keep.size !== manifest.keep.length || !manifest.keep.every((id) => keep.has(id))) stop(`the keep set re-enumerates to ${keep.size}; the manifest names ${manifest.keep.length}. The set differs from the dry run's.`)
  await recheckChunks(db, { P, cutoff, ids: chunksOf(mDel) })
  say(`re-enumerated: ${del.size} to delete and ${keep.size} kept, both equal to the manifest; S1, S2 and S3 pass`)

  mkdirSync(purgeDir, { recursive: true })
  writeFileSync(flight, `started ${new Date().toISOString()}\n`)
  const exportDir = join(purgeDir, `export-${new Date().toISOString().replace(/[:.]/g, '-')}`)
  const deleted = await purgeFromManifest(db, manifest, { exportDir, log: say })
  say('\nDELETED, every row exported first:')
  for (const [t, n] of Object.entries(deleted)) say(`  ${t.padEnd(40)} ${String(n).padStart(8)}`)

  const c = await censusAfter(db, manifest)
  say(`\nCENSUS: in scope remaining ${c.remaining}, keep set ${c.keep}, ${c.keepOk ? 'identical' : 'DIFFERENT'}; residue of deleted records: ${JSON.stringify(c.residue)}`)
  if (!c.keepOk || Object.keys(c.residue).length) stop('the census did not come back clean. The in-flight marker is left in place.')
  unlinkSync(flight)
  say(`PURGE COMPLETE. Export: ${exportDir}`)
  say('Next (John, SQL Editor): analyze public.records, public.record_revisions, public.audit_log;')
} catch (e) {
  if (e instanceof PurgeStop) stop(e.message)
  console.error(e)
  process.exit(1)
}
