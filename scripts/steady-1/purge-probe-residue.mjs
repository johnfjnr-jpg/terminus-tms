#!/usr/bin/env node
// STEADY_1 purge of probe residue: THE DRY RUN ONLY (John's rulings of
// 2026-12-10). THIS SCRIPT CANNOT DELETE. It has no delete path and no
// PURGE_APPROVED switch: every database call below is a select. The real run is
// a separate change, written only after John approves it, once his advisor has
// reviewed this dry run's output.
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
// Read only: every error throws (Verification 8), and no record id is printed.
import { createClient } from '@supabase/supabase-js'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
const OUT = process.env.DRY_OUT ?? '.verify/steady-1/purge-dry-run.txt'
const CHUNK = 200
const lines = []
const say = (s = '') => { lines.push(s); console.log(s) }
const stop = (why) => { say(`\nSTOP: ${why}`); flush(); process.exit(2) }
const flush = () => { mkdirSync(OUT.replace(/\/[^/]+$/, ''), { recursive: true }); writeFileSync(OUT, `${lines.join('\n')}\n`) }
const must = ({ data, error, status }, what) => { if (error) throw new Error(`${what}: status ${status} ${error.message}`); return data }
const count = async (q, what) => {
  const { count: n, error, status } = await q
  if (error) throw new Error(`${what}: status ${status} ${error.message}`)
  if (typeof n !== 'number') throw new Error(`${what}: no count`)
  return n
}
const chunks = (xs) => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, i) => xs.slice(i * CHUNK, i * CHUNK + CHUNK))
// Keyset paging by id: OFFSET over 140k rows grows with every page.
async function walk(table, cols, filter = (q) => q) {
  const rows = []
  let last = null
  for (;;) {
    let q = filter(db.from(table).select(cols)).order('id', { ascending: true }).limit(1000)
    if (last) q = q.gt('id', last)
    const page = must(await q, `walk ${table}`)
    rows.push(...page)
    if (page.length < 1000) break
    last = page.at(-1).id
  }
  return rows
}
// Bounded concurrency over chunk counts, so the run does not hammer Nano.
async function mapLimit(items, n, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]) } }))
  return out
}

const cutoff = new Date(Date.now() - 7 * 86400000).toISOString()
say(`purge DRY RUN, read only, ${new Date().toISOString()}`)
say(`cutoff: deleted_at < ${cutoff} (now minus 7 days)`)

// ── The two probe accounts ──────────────────────────────────────────────
const session = JSON.parse(readFileSync('session-ref.json', 'utf8'))
const { data: ul, error: uErr } = await db.auth.admin.listUsers({ perPage: 1000 })
if (uErr) throw new Error(`listUsers: ${uErr.message}`)
const domain = String(ul.users.find((u) => u.id === session.user.id)?.email ?? '').split('@')[1]
const tagOf = (u) => { const [local, d] = String(u.email ?? '').split('@'); return d === domain && local.includes('+') ? local.split('+')[1] : null }
const PROBES = ul.users.filter((u) => ['test', 'test2'].includes(tagOf(u)))
if (PROBES.length !== 2) stop(`expected exactly the +test and +test2 accounts, found ${PROBES.length}`)
const P = new Set(PROBES.map((u) => u.id))
say(`probe accounts: ${PROBES.map((u) => `+${tagOf(u)}`).join(', ')} (${ul.users.length} auth users in all)`)

// ── Enumerate ──────────────────────────────────────────────────────────
const recs = await walk('records', 'id, owner_id, deleted_at, record_type, parent_record_id, account_id, parent_account_id, installer_account_id')
const total = await count(db.from('records').select('id', { count: 'exact', head: true }), 'records count')
if (recs.length !== total) stop(`S1: walked ${recs.length} records, the table holds ${total}`)
say(`S1 records walked ${recs.length} = exact count ${total}`)
const byId = new Map(recs.map((r) => [r.id, r]))
const inScope = (r) => r && P.has(r.owner_id) && r.deleted_at !== null && r.deleted_at < cutoff
const S0 = new Set(recs.filter(inScope).map((r) => r.id))

const links = await walk('record_contacts', 'id, record_id, contact_id')
const apprs = await walk('approvals', 'id, record_id, request_id')
const reqs = await walk('transition_requests', 'id, record_id, frozen_version_id, status')
const vers = await walk('deal_sheet_versions', 'id, record_id')
const stances = await walk('record_contact_stances', 'id, record_contact_id')
const odConv = must(await db.from('opportunity_details').select('record_id, converted_from_test_bed_id')
  .not('converted_from_test_bed_id', 'is', null).range(0, 9999), 'opportunity_details conversions')
if (odConv.length >= 10000) stop('opportunity_details conversions reached the 10,000 read; page it')
const reqById = new Map(reqs.map((q) => [q.id, q]))
const verById = new Map(vers.map((v) => [v.id, v]))
say(`enumerated: record_contacts ${links.length}, approvals ${apprs.length}, transition_requests ${reqs.length}, versions ${vers.length}, contact stances ${stances.length}, conversions named ${odConv.length}`)

// ── The keep set, to a fixed point ─────────────────────────────────────
const PTRS = ['parent_record_id', 'account_id', 'parent_account_id', 'installer_account_id']
const keep = new Map()  // id -> first reason
const D = () => new Set([...S0].filter((id) => !keep.has(id)))
const mark = (id, why) => { if (S0.has(id) && !keep.has(id)) { keep.set(id, why); return true } return false }
let moved = true, passes = 0
while (moved) {
  moved = false; passes++
  const d = D()
  const outside = (id) => !d.has(id)
  for (const r of recs) {
    if (!outside(r.id)) continue
    for (const c of PTRS) if (r[c] && mark(r[c], `pointed at by ${c}`)) moved = true
  }
  for (const l of links) {
    if (d.has(l.record_id) !== d.has(l.contact_id)) {
      if (mark(l.record_id, 'contact link') | mark(l.contact_id, 'contact link')) moved = true
    }
  }
  for (const a of apprs) {
    const q = a.request_id ? reqById.get(a.request_id) : null
    if (q && outside(a.record_id) && mark(q.record_id, 'request named by an approval outside')) moved = true
  }
  for (const q of reqs) {
    const v = q.frozen_version_id ? verById.get(q.frozen_version_id) : null
    if (v && outside(q.record_id) && mark(v.record_id, 'version frozen by a request outside')) moved = true
  }
  for (const o of odConv) if (outside(o.record_id) && mark(o.converted_from_test_bed_id, 'conversion named by details outside')) moved = true
  // "Everything under them": an in-scope record whose pointer reaches a kept one.
  for (const id of D()) {
    const r = byId.get(id)
    for (const c of PTRS) if (r[c] && keep.has(r[c]) && mark(id, `under a kept record (${c})`)) moved = true
  }
}
const del = D()
const reasons = {}
for (const why of keep.values()) reasons[why] = (reasons[why] ?? 0) + 1

// ── S3: nothing joins the deletion set to anything outside it ─────────
const strays = []
for (const r of recs) if (!del.has(r.id)) for (const c of PTRS) if (r[c] && del.has(r[c])) strays.push(`records.${c}`)
for (const l of links) if (del.has(l.record_id) !== del.has(l.contact_id)) strays.push('record_contacts')
for (const a of apprs) { const q = a.request_id ? reqById.get(a.request_id) : null; if (q && del.has(q.record_id) !== del.has(a.record_id)) strays.push('approvals.request_id') }
for (const q of reqs) { const v = q.frozen_version_id ? verById.get(q.frozen_version_id) : null; if (v && del.has(v.record_id) !== del.has(q.record_id)) strays.push('transition_requests.frozen_version_id') }
for (const o of odConv) if (del.has(o.converted_from_test_bed_id) && !del.has(o.record_id)) strays.push('opportunity_details.converted_from_test_bed_id')
const openReqs = reqs.filter((q) => del.has(q.record_id) && q.status === 'open').length
if (strays.length) stop(`S3: ${strays.length} rows join the deletion set to rows outside it: ${[...new Set(strays)].join(', ')}`)
if (openReqs) stop(`S3: ${openReqs} OPEN transition requests on records in the deletion set (they freeze the children against delete)`)
say(`S3 no row joins the deletion set to anything outside it (closure in ${passes} passes); open requests in it: 0`)

// ── S2: every chunk re-counts server side with both filters ───────────
const delIds = [...del]
const ids = chunks(delIds)
const recheck = await mapLimit(ids, 4, async (c) => count(db.from('records').select('id', { count: 'exact', head: true })
  .in('id', c).in('owner_id', [...P]).lt('deleted_at', cutoff), 'S2 recheck'))
const bad = recheck.findIndex((n, i) => n !== ids[i].length)
if (bad >= 0) stop(`S2: chunk ${bad + 1} of ${ids.length} re-counted ${recheck[bad]} of ${ids[bad].length} with both filters`)
say(`S2 all ${ids.length} chunks of ${CHUNK} re-count with both filters to their own size`)

// ── Would-delete, per table, in the purge order ───────────────────────
const sumBy = async (table, col) => (await mapLimit(ids, 4, async (c) => count(db.from(table).select(col, { count: 'exact', head: true }).in(col, c), `${table}.${col}`))).reduce((a, b) => a + b, 0)
const delReqs = new Set(reqs.filter((q) => del.has(q.record_id)).map((q) => q.id))
const delLinks = new Set(links.filter((l) => del.has(l.record_id) || del.has(l.contact_id)).map((l) => l.id))
const WOULD = [
  ['1 approvals (by record_id)', apprs.filter((a) => del.has(a.record_id)).length],
  ['1 approvals (by request_id, not already counted)', apprs.filter((a) => !del.has(a.record_id) && a.request_id && delReqs.has(a.request_id)).length],
  ['2 transition_requests', delReqs.size],
  ['3 deal_sheet_versions', vers.filter((v) => del.has(v.record_id)).length],
  ['4 record_contacts', delLinks.size],
  ['4 record_contact_stances (cascade)', stances.filter((s) => delLinks.has(s.record_contact_id)).length],
  ['5 audit_log', await sumBy('audit_log', 'record_id')],
  ['6 record_revisions', await sumBy('record_revisions', 'record_id')],
  ['7 record_freshness (cascade)', await sumBy('record_freshness', 'record_id')],
  ['7 opportunity_details (cascade)', await sumBy('opportunity_details', 'record_id')],
  ['7 document_details (cascade)', await sumBy('document_details', 'record_id')],
  ['7 roles (cascade)', await sumBy('roles', 'record_id')],
  ['7 track_approvers (cascade)', await sumBy('track_approvers', 'record_id')],
  ['7 records', del.size],
]
say('\nWOULD DELETE (nothing was deleted), in the purge order')
for (const [t, n] of WOULD) say(`  ${t.padEnd(52)} ${String(n).padStart(8)}`)
const byType = {}
// The verify harness mints a synthetic record_type per run (harness_*), so
// those are grouped: one line, with how many distinct types they span.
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
say('DRY RUN COMPLETE. Nothing was deleted.')
flush()
