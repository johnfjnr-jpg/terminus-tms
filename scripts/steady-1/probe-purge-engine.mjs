#!/usr/bin/env node
// STEADY_1 (John's ruling 5, 2026-12-11): the real purge's ENGINE, exercised on
// fixtures this probe makes, before the real run ever meets 100,000 rows. A
// delete path whose first execution is the real purge is a recovery plan
// nobody has run (Verification 25's corollary). The real script is NOT run
// here, except to prove it refuses (R4).
//
// The fixture is made through the API the way the system makes it (a contact
// linked to an account, qualified, an Opportunity created from it: records,
// revisions, a contact link, audit rows) and soft deleted by tearDown WITHOUT a
// purge, so it is exactly the state the real purge meets. Its scope is the
// probe account, with a cutoff just after the teardown, and the manifest is
// built for exactly these records by the same buildManifest the dry run uses.
//
//   R1 a child row added after the manifest STOPS the chunk; nothing deleted,
//      nothing exported.
//   R2 a record restored after the manifest STOPS on the both-filters
//      re-derivation; nothing deleted, nothing exported.
//   R3 a clean run: every row deleted was exported first (the export's line
//      counts equal the manifest's, table by table), no row of the set is left
//      anywhere, and the census reads 0 in scope with the keep set unchanged.
//      The fixture includes a Test Bed with a DOCUMENT and its
//      document_details row (2026-12-11, the real purge's exit 1):
//      document_details carries the freshness trigger and is a cascade child
//      of records, so the engine deletes it explicitly before the records, and
//      R3 asserts the purge of such a set COMPLETES (no 409 on
//      record_freshness_record_id_fkey).
//   R4 the real script refuses without PURGE_APPROVED=1, refuses without
//      John's sign-off marker (PURGE_SIGNED_OFF), and, with the marker in
//      place, refuses when manifest.json is absent: the state a run leaves
//      after it consumes (renames) the manifest, so a stopped run's manifest
//      is never used twice. The rename itself is in the real script, after the
//      re-enumeration, and is read, not executed, here.
//
// Limit, stated: this fixture has no approvals, transition requests or
// versions, so those tables' paths run with empty sets here. They were
// exercised on the same shapes by purgeRun (probe-purge-run.mjs) only in the
// sense that the order is the same; the engine's handling of them is read, not
// measured.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { freshOpportunity, freshDocument, tearDown, residueOf, purgeRun, admin } from '../fixtures.mjs'
import { buildManifest, purgeFromManifest, censusAfter, manifestTotals, PurgeStop, walk, PTRS, SIGN_OFF_MARKER } from './purge-lib.mjs'

const TAG = process.argv[2] ?? 'purgeengine'
const results = []
const check = (label, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? `  [${detail}]` : ''}`) }
const owner = JSON.parse(readFileSync('session-ref.json', 'utf8')).user.id
const db = admin()
const P = new Set([owner])
const OUT = `.verify/steady-1/purge-engine/${new Date().toISOString().replace(/[:.]/g, '-')}`
const must = ({ data, error }, w) => { if (error) throw new Error(`${w}: ${error.message}`); return data }
const filesIn = (d) => (existsSync(d) ? readdirSync(d, { recursive: true }).filter((f) => String(f).endsWith('.jsonl')) : [])
const linesIn = (d, sub) => filesIn(join(d, sub)).reduce((n, f) => n + readFileSync(join(d, sub, f), 'utf8').split('\n').filter(Boolean).length, 0)

const fx = await freshOpportunity(TAG)
const doc = await freshDocument(TAG)
const td = await tearDown(TAG)
const ids = td.removed.map((r) => r.id)
const cutoff = new Date(Date.now() + 1000).toISOString()
const manifestFor = async () => {
  // Only the records still there: under a calibration that disables a stop,
  // R1 or R2 can delete part of the fixture, and R3 then works on the rest.
  const recs = await walk(db, 'records', `id, ${PTRS.join(', ')}`, (q) => q.in('id', ids))
  return buildManifest(db, { P, cutoff, del: new Set(recs.map((r) => r.id)), keep: new Map(), byId: new Map(recs.map((r) => [r.id, r])), concurrency: 1 })
}
let purged = false
try {
  const before = await residueOf(ids)
  check('precondition: the soft-deleted fixture has rows in several tables', ids.length >= 2 && Object.keys(before).length >= 4, `${ids.length} records; ${JSON.stringify(before)}`)
  check('precondition: the set holds the document and its document_details row', ids.includes(doc.documentId) && before['document_details.record_id'] === 1, `document in set: ${ids.includes(doc.documentId)}; document_details ${before['document_details.record_id'] ?? 0}`)
  let m = await manifestFor()

  // R1
  const inj = must(await db.from('audit_log').insert({ record_id: fx.oppId, record_type: 'opportunity', action: 'steady1_purge_engine_injection', actor_id: owner, detail: {} }).select('id'), 'inject audit')[0]
  let msg = null
  try { await purgeFromManifest(db, m, { exportDir: join(OUT, 'r1') }) } catch (e) { msg = e instanceof PurgeStop ? e.message : `NOT A STOP: ${e.message}` }
  check('R1: a child row added after the manifest STOPS the chunk', /audit_log re-derived .* the set differs/.test(msg ?? ''), msg ?? 'no stop')
  const afterR1 = await residueOf(ids)
  afterR1['audit_log.record_id'] -= 1  // the injected row, which is still there
  check('R1: and nothing was deleted or exported', JSON.stringify(afterR1) === JSON.stringify(before) && filesIn(join(OUT, 'r1')).length === 0, JSON.stringify(afterR1))
  must(await db.from('audit_log').delete().eq('id', inj.id).select('id'), 'remove injection')

  // R2
  const was = must(await db.from('records').select('deleted_at').eq('id', fx.oppId), 'read deleted_at')[0].deleted_at
  must(await db.from('records').update({ deleted_at: null }).eq('id', fx.oppId).select('id'), 'restore one')
  msg = null
  try { await purgeFromManifest(db, m, { exportDir: join(OUT, 'r2') }) } catch (e) { msg = e instanceof PurgeStop ? e.message : `NOT A STOP: ${e.message}` }
  must(await db.from('records').update({ deleted_at: was }).eq('id', fx.oppId).select('id'), 'soft delete again')
  check('R2: a record restored after the manifest STOPS on the both-filters re-derivation', /re-derived .* with both filters; the set differs/.test(msg ?? ''), msg ?? 'no stop')
  const afterR2 = await residueOf(ids)
  check('R2: and nothing was deleted or exported', JSON.stringify(afterR2) === JSON.stringify(before) && filesIn(join(OUT, 'r2')).length === 0, JSON.stringify(afterR2))

  // R3
  m = await manifestFor()
  const want = manifestTotals(m)
  let deleted = {}, r3err = null
  try { deleted = await purgeFromManifest(db, m, { exportDir: join(OUT, 'r3'), recordChunk: 1 }); purged = true } catch (e) { r3err = e.message }
  check('R3: the purge of a set holding a document COMPLETES (no 409 on record_freshness_record_id_fkey)', r3err === null, r3err ?? 'completed')
  const exported = { records: linesIn(join(OUT, 'r3'), '2-records/records') }
  for (const t of Object.keys(m.chunks[0].children)) exported[t] = linesIn(join(OUT, 'r3'), `1-children/${t}`)
  for (const t of Object.keys(m.chunks[0].cascades)) exported[`${t} (cascade)`] = linesIn(join(OUT, 'r3'), `2-records/${t}`)
  const agree = Object.keys(want).every((k) => want[k] === exported[k] && want[k] === (deleted[k] ?? 0))
  check('R3: every row deleted was exported first, table by table, as the manifest named', agree && want.records > 0 && want.audit_log > 0 && want.record_revisions > 0 && want['document_details (cascade)'] === 1,
    `manifest ${JSON.stringify(want)}; exported ${JSON.stringify(exported)}; deleted ${JSON.stringify(deleted)}`)
  const left = await residueOf(ids)
  check('R3: no row of the set is left in any table', Object.keys(left).length === 0, JSON.stringify(left))
  const c = await censusAfter(db, m, { within: ids })
  check('R3: the census reads 0 in scope and the keep set unchanged', c.remaining === 0 && c.keepOk && Object.keys(c.residue).length === 0, JSON.stringify(c))
} finally {
  if (!purged) {
    const left = await residueOf(ids)
    const still = (await walk(db, 'records', 'id', (q) => q.in('id', ids))).map((r) => r.id)
    if (Object.keys(left).length && still.length) {
      try {
        const r = await purgeRun(db, owner, [TAG], still, { mode: 'floor', floor: new Date(Date.now() - 3600000).toISOString() })
        console.log(`cleanup: purgeRun removed ${r.purged} records after an early stop`)
      } catch (e) { console.log(`cleanup: purgeRun FAILED, ${still.length} soft-deleted fixture records left: ${e.message}`) }
    }
  }
}

// R4
const run = (env) => spawnSync('node', ['--env-file=.env', 'scripts/steady-1/purge-probe-residue-real.mjs'], { env: { ...process.env, PURGE_APPROVED: '', ...env }, encoding: 'utf8' })
const FAKE = '1999-01-01'
if (existsSync(join(homedir(), 'terminus-tms-backups', FAKE))) throw new Error(`refusing to run R4: a ${FAKE} backup folder exists`)
const a = run({})
check('R4: the real script refuses without PURGE_APPROVED=1', a.status === 3 && /PURGE_APPROVED=1 is not set/.test(a.stderr), `exit ${a.status}: ${a.stderr.trim()}`)
const b = run({ PURGE_APPROVED: '1', PURGE_DATE: FAKE })
check('R4: and refuses without the sign-off marker', b.status === 3 && /no sign-off marker/.test(b.stderr), `exit ${b.status}: ${b.stderr.trim()}`)
const fakeDir = join(homedir(), 'terminus-tms-backups', FAKE)
try {
  mkdirSync(join(fakeDir, 'purge'), { recursive: true })
  writeFileSync(join(fakeDir, SIGN_OFF_MARKER), 'probe-purge-engine R4, removed at once\n')
  const c = run({ PURGE_APPROVED: '1', PURGE_DATE: FAKE })
  check('R4: and, signed off, refuses when the manifest has been consumed (absent)', c.status === 3 && /no manifest at/.test(c.stderr), `exit ${c.status}: ${c.stderr.trim()}`)
} finally { rmSync(fakeDir, { recursive: true, force: true }) }
check('R4: the fake date folder is gone again', !existsSync(fakeDir))

const failed = results.filter((x) => !x).length
console.log(`\n${results.length - failed}/${results.length} checks passed`)
if (!failed) rmSync(join(OUT, 'r1'), { recursive: true, force: true })
process.exit(failed ? 1 : 0)
