#!/usr/bin/env node
// STEADY_1 purge of probe residue: THE DRY RUN ONLY (John's rulings of
// 2026-12-10). THIS SCRIPT CANNOT DELETE. It has no delete path and no
// PURGE_APPROVED switch: every database call it makes is a select. The real run
// is purge-probe-residue-real.mjs (written on John's ruling 5 of 2026-12-11),
// which deletes only what this script's manifest names.
//
// SCOPE (ruled):
//   - owners: the two probe accounts, +test and +test2 on the probe session's
//     own domain. Found by that pattern in auth.users; no address is printed.
//   - records soft deleted more than 7 days ago: deleted_at < now() - 7 days.
//   - live records are never in scope; reference_number_counters is never read
//     or written.
//
// THE KEEP SET (ruled: "records that live or other-owner records point at,
// everything under them, and the contact links"). Built as a closure, because
// keeping one record keeps every in-scope record IT points at too:
//   seeds  an in-scope record that any record OUTSIDE the deletion set points at
//          through parent_record_id, account_id, parent_account_id or
//          installer_account_id; either side of a record_contacts link whose
//          other side is outside; the record of a transition request an
//          approval outside points at through request_id; the record of a
//          version a request outside freezes; a test bed an opportunity_details
//          row outside names in converted_from_test_bed_id (ON DELETE SET NULL,
//          so a purge would WRITE to a live Opportunity's row).
//   closure  repeated until nothing moves, with "outside" re-read each pass.
//   under    an in-scope record whose parent, account, parent account or
//            installer is kept is kept too (the conservative reading of
//            "everything under them"), also to a fixed point.
//
// THE STOPS ("a STOP on any row outside the enumerated set"):
//   S1 the records walked equal the exact count (the walk saw every row);
//   S2 every chunk of the deletion set re-counts, SERVER SIDE, with both filters
//      (owner in the probe accounts AND deleted_at before the cutoff) to the
//      chunk's own size - a record that changed owner or was restored since
//      the walk stops the run;
//   S3 after the closure, no record_contacts link, approval, request, version
//      or details row joins the deletion set to anything outside it.
//
// MOVED 2026-12-11 (John's ruling 5, the real run): the enumeration, the keep
// set and the stops now live in purge-lib.mjs, unchanged, so the real run
// deletes the set this dry run reports by construction rather than by a second
// copy agreeing. This script still has NO delete path; its only new write is
// the MANIFEST, a local file outside the repository
// (~/terminus-tms-backups/<date>/purge/manifest.json) naming, chunk by chunk,
// every row the real run may delete. The manifest's totals are checked against
// the would-delete counts below, which are computed a different way (whole
// table walks and per-chunk counts), so the two instruments must agree.
//
//   PURGE_CUTOFF=<iso>  fix the cutoff instead of now minus 7 days (used to
//                       prove the move changed nothing against 2850b50's run)
//   DRY_MANIFEST=0      skip the manifest
//
// Read only: every error throws (Verification 8), and no record id is printed.
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { PurgeStop, CHUNK, count, chunksOf, mapLimit, probeAccounts, enumerate, recheckChunks, buildManifest, manifestTotals, backupDir, MANIFEST } from './purge-lib.mjs'

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
const OUT = process.env.DRY_OUT ?? '.verify/steady-1/purge-dry-run.txt'
const lines = []
const say = (s = '') => { lines.push(s); console.log(s) }
const flush = () => { mkdirSync(OUT.replace(/\/[^/]+$/, ''), { recursive: true }); writeFileSync(OUT, `${lines.join('\n')}\n`) }
const stop = (why) => { say(`\nSTOP: ${why}`); flush(); process.exit(2) }

try {
  const fixed = process.env.PURGE_CUTOFF
  const cutoff = fixed ? new Date(fixed).toISOString() : new Date(Date.now() - 7 * 86400000).toISOString()
  say(`purge DRY RUN, read only, ${new Date().toISOString()}`)
  say(`cutoff: deleted_at < ${cutoff} (${fixed ? 'PURGE_CUTOFF, fixed' : 'now minus 7 days'})`)

  const session = JSON.parse(readFileSync('session-ref.json', 'utf8'))
  const { PROBES, P, tagOf, userCount } = await probeAccounts(db, session.user.id)
  say(`probe accounts: ${PROBES.map((u) => `+${tagOf(u)}`).join(', ')} (${userCount} auth users in all)`)

  const { recs, byId, S0, links, apprs, reqs, vers, stances, keep, del } = await enumerate(db, { P, cutoff, say })
  const ids = chunksOf([...del])
  await recheckChunks(db, { P, cutoff, ids })
  say(`S2 all ${ids.length} chunks of ${CHUNK} re-count with both filters to their own size`)

  const reasons = {}
  for (const why of keep.values()) reasons[why] = (reasons[why] ?? 0) + 1
  const sumBy = async (table, col) => (await mapLimit(ids, 4, async (c) => count(db.from(table).select(col, { count: 'exact', head: true }).in(col, c), `${table}.${col}`))).reduce((a, b) => a + b, 0)
  const delReqs = new Set(reqs.filter((q) => del.has(q.record_id)).map((q) => q.id))
  const delLinks = new Set(links.filter((l) => del.has(l.record_id) || del.has(l.contact_id)).map((l) => l.id))
  const WOULD = [
    ['1 approvals (by record_id)', apprs.filter((a) => del.has(a.record_id)).length, 'approvals'],
    ['1 approvals (by request_id, not already counted)', apprs.filter((a) => !del.has(a.record_id) && a.request_id && delReqs.has(a.request_id)).length, null],
    ['2 transition_requests', delReqs.size, 'transition_requests'],
    ['3 deal_sheet_versions', vers.filter((v) => del.has(v.record_id)).length, 'deal_sheet_versions'],
    ['4 record_contacts', delLinks.size, 'record_contacts'],
    ['4 record_contact_stances (cascade)', stances.filter((s) => delLinks.has(s.record_contact_id)).length, 'record_contact_stances'],
    ['5 audit_log', await sumBy('audit_log', 'record_id'), 'audit_log'],
    ['6 record_revisions', await sumBy('record_revisions', 'record_id'), 'record_revisions'],
    ['7 record_freshness (cascade)', await sumBy('record_freshness', 'record_id'), 'record_freshness (cascade)'],
    ['7 opportunity_details (cascade)', await sumBy('opportunity_details', 'record_id'), 'opportunity_details (cascade)'],
    ['7 document_details (cascade)', await sumBy('document_details', 'record_id'), 'document_details (cascade)'],
    ['7 roles (cascade)', await sumBy('roles', 'record_id'), 'roles (cascade)'],
    ['7 track_approvers (cascade)', await sumBy('track_approvers', 'record_id'), 'track_approvers (cascade)'],
    ['7 records', del.size, 'records'],
  ]
  say('\nWOULD DELETE (nothing was deleted), in the purge order')
  for (const [t, n] of WOULD) say(`  ${t.padEnd(52)} ${String(n).padStart(8)}`)
  const byType = {}
  const harnessTypes = new Set()
  for (const id of del) {
    const t0 = byId.get(id).record_type
    if (t0.startsWith('harness_')) harnessTypes.add(t0)
    const t = t0.startsWith('harness_') ? 'harness_*' : t0
    byType[t] = (byType[t] ?? 0) + 1
  }
  say(`  records by type: ${Object.entries(byType).sort().map(([t, n]) => `${t} ${n}`).join(', ')} (harness_* spans ${harnessTypes.size} synthetic types)`)
  const byOwner = {}
  for (const id of del) { const o = byId.get(id).owner_id; const tag = `+${tagOf(PROBES.find((u) => u.id === o))}`; byOwner[tag] = (byOwner[tag] ?? 0) + 1 }
  say(`  records by account: ${Object.entries(byOwner).map(([t, n]) => `${t} ${n}`).join(', ')}`)

  say('\nKEEP SET')
  say(`  in scope before the keep set (probe-owned, soft deleted before the cutoff): ${S0.size}`)
  say(`  kept: ${keep.size}`)
  for (const [why, n] of Object.entries(reasons).sort((a, b) => b[1] - a[1])) say(`    ${why.padEnd(48)} ${String(n).padStart(6)}`)
  const linksKept = links.filter((l) => keep.has(l.record_id) || keep.has(l.contact_id)).length
  say(`  record_contacts links touching a kept record (kept with it): ${linksKept}`)
  const probeSoftRecent = recs.filter((r) => P.has(r.owner_id) && r.deleted_at !== null && r.deleted_at >= cutoff).length
  const probeLive = recs.filter((r) => P.has(r.owner_id) && r.deleted_at === null).length
  say(`  out of scope by the age rule (soft deleted within 7 days): ${probeSoftRecent}; probe-owned live records (never touched): ${probeLive}`)
  say(`\nreference_number_counters: not read, not written.`)

  if (process.env.DRY_MANIFEST !== '0') {
    const manifest = await buildManifest(db, { P, cutoff, del, keep, byId })
    const totals = manifestTotals(manifest)
    const off = WOULD.filter(([, n, k]) => k && totals[k] !== n).map(([t, n, k]) => `${t}: counted ${n}, manifest ${totals[k] ?? 0}`)
    if (off.length) stop(`the manifest disagrees with the counts above: ${off.join('; ')}`)
    const dir = join(backupDir(), 'purge')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, MANIFEST)
    if (existsSync(file)) say(`manifest: replacing the one already in this date's folder`)
    writeFileSync(file, JSON.stringify(manifest))
    const back = JSON.parse(readFileSync(file, 'utf8'))
    if (back.deleteCount !== del.size || back.keep.length !== keep.size) stop('the manifest did not read back')
    say(`manifest written outside the repository (~/terminus-tms-backups/<date>/purge/${MANIFEST}): ${manifest.chunks.length} chunks, ${manifest.layers.length} record layers; its totals agree with every count above`)
  }
  say('DRY RUN COMPLETE. Nothing was deleted.')
  flush()
} catch (e) {
  if (e instanceof PurgeStop) stop(e.message)
  throw e
}
