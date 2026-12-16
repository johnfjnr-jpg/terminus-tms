#!/usr/bin/env node
// STEADY_2 item 2d: the harness residue purge, THE DRY RUN ONLY (John's ruling
// of 2026-12-15). THIS SCRIPT CANNOT DELETE. It has no delete path and no
// switch that adds one: every database call it makes is a select. John runs
// any real run.
//
// SCOPE (ruled), applied to every row and re-applied server side per chunk:
//   record_type LIKE 'harness_%' AND deleted_at < CUTOFF (a fixed instant,
//   below). NEVER filtered by owner: the Phase 0 census found these records
//   under 8 accounts, because the harness owned its fixtures by "the first
//   listed user" (resolveOwnerId, pinned in item 2a). Live harness records are
//   never in scope. reference_number_counters is never read or written.
//
// THE KEEP SET is the STEADY_1 one, read from the same code (purge-lib's
// enumerate, given this scope): an in-scope record anything outside the set
// points at, either side of a contact link crossing the boundary, the record
// of a request an approval outside names, of a version a request outside
// freezes, a test bed a details row outside names; closed to a fixed point,
// and everything under a kept record kept too.
//
// THE STOPS: S1 the walk saw every record; S2 every chunk re-counts SERVER
// SIDE with both filters (harness type AND deleted before the cutoff) to its
// own size; S3 after the closure nothing joins the set to anything outside it.
//
// THE 23 LIVE stage_gate_rules of the 2026-09-13 harness type are listed on a
// line of their own: they are config rows, not records, and no record purge
// reaches them. Every harness-typed stage_gate_rule is counted by type.
//
// Read only: every error throws (Verification 8), and no record id or email
// is printed.
import { createClient } from '@supabase/supabase-js'
import { writeFileSync, mkdirSync } from 'node:fs'
import { PurgeStop, CHUNK, count, chunksOf, mapLimit, enumerate, walk } from '../steady-1/purge-lib.mjs'

// FIXED, not "now minus N days": the start of 2026-12-15 UTC, the day of the
// ruling. Harness runs after item 2a own their fixtures by the probe account
// and purge their own rows (item 2b), so nothing this round writes is in scope.
export const CUTOFF = '2026-12-15T00:00:00.000Z'
export const inScope = (r) => !!r && typeof r.record_type === 'string'
  && r.record_type.startsWith('harness_') && r.deleted_at !== null && r.deleted_at < CUTOFF

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
const OUT = process.env.DRY_OUT ?? '.verify/steady-2/purge-harness-dry-run.txt'
const lines = []
const say = (s = '') => { lines.push(s); console.log(s) }
const flush = () => { mkdirSync(OUT.replace(/\/[^/]+$/, ''), { recursive: true }); writeFileSync(OUT, `${lines.join('\n')}\n`) }
const stop = (why) => { say(`\nSTOP: ${why}`); flush(); process.exit(2) }

try {
  const t0 = Date.now()
  say(`harness residue purge DRY RUN, read only, ${new Date().toISOString()}`)
  say(`scope: record_type LIKE 'harness_%' AND deleted_at < ${CUTOFF} (fixed); no owner filter`)

  const { recs, byId, S0, links, apprs, reqs, vers, stances, keep, del } =
    await enumerate(db, { P: new Set(), cutoff: CUTOFF, say, scope: inScope })

  // S2: both filters, server side, per chunk.
  const ids = chunksOf([...del])
  const recheck = await mapLimit(ids, 4, async (c) => count(db.from('records').select('id', { count: 'exact', head: true })
    .in('id', c).like('record_type', 'harness\\_%').lt('deleted_at', CUTOFF), 'S2 recheck'))
  const bad = recheck.findIndex((n, i) => n !== ids[i].length)
  if (bad >= 0) stop(`S2: chunk ${bad + 1} of ${ids.length} re-counted ${recheck[bad]} of ${ids[bad].length} with both filters`)
  say(`S2 all ${ids.length} chunks of ${CHUNK} re-count with both filters to their own size`)

  // The same population, counted a second way, server side: the scope's own
  // count must equal the walk's S0 (two instruments, one claim).
  const serverScope = await count(db.from('records').select('id', { count: 'exact', head: true })
    .like('record_type', 'harness\\_%').lt('deleted_at', CUTOFF), 'scope count')
  if (serverScope !== S0.size) stop(`the walk found ${S0.size} in scope and the server counts ${serverScope}`)
  say(`scope agrees: walk ${S0.size} = server count ${serverScope}`)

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

  const types = new Set([...del].map((id) => byId.get(id).record_type))
  const owners = {}
  for (const id of del) { const o = byId.get(id).owner_id; owners[o] = (owners[o] ?? 0) + 1 }
  say(`  across ${types.size} synthetic harness types, under ${Object.keys(owners).length} accounts (sizes: ${Object.values(owners).sort((a, b) => b - a).join(', ')}; not named)`)
  const months = {}
  for (const id of del) { const m = String(byId.get(id).deleted_at).slice(0, 7); months[m] = (months[m] ?? 0) + 1 }
  say(`  by month soft deleted: ${Object.entries(months).sort().map(([m, n]) => `${m} ${n}`).join(', ')}`)

  const reasons = {}
  for (const why of keep.values()) reasons[why] = (reasons[why] ?? 0) + 1
  say('\nKEEP SET')
  say(`  in scope before the keep set: ${S0.size}`)
  say(`  kept: ${keep.size}`)
  for (const [why, n] of Object.entries(reasons).sort((a, b) => b[1] - a[1])) say(`    ${why.padEnd(48)} ${String(n).padStart(6)}`)
  const harness = recs.filter((r) => String(r.record_type).startsWith('harness_'))
  const live = harness.filter((r) => r.deleted_at === null).length
  const recent = harness.filter((r) => r.deleted_at !== null && r.deleted_at >= CUTOFF).length
  say(`  harness records out of scope: live ${live} (never touched); soft deleted on or after the cutoff ${recent}`)

  // The config rows, on their own line.
  const rules = await walk(db, 'stage_gate_rules', 'id, record_type', (q) => q.like('record_type', 'harness\\_%'))
  const ruleTypes = {}
  for (const r of rules) ruleTypes[r.record_type] = (ruleTypes[r.record_type] ?? 0) + 1
  say('\nSTAGE GATE RULES of harness types (config rows; no record purge reaches them; NOT in the counts above)')
  say(`  ${rules.length} rows across ${Object.keys(ruleTypes).length} harness type(s)`)
  for (const [t, n] of Object.entries(ruleTypes)) {
    const own = harness.filter((r) => r.record_type === t)
    const firstRow = await db.from('records').select('created_at').eq('record_type', t)
      .order('created_at', { ascending: true }).limit(1)
    if (firstRow.error) throw new Error(`first record of a rule's type: ${firstRow.error.message}`)
    const first = firstRow.data?.[0]?.created_at ?? null
    say(`  ${n} rules on one harness type whose records: ${own.length} (${own.filter((r) => r.deleted_at === null).length} live)${first ? `, first created ${first.slice(0, 16)}` : ''}`)
  }

  say(`\ndry run complete in ${Date.now() - t0} ms; nothing was deleted`)
  flush()
} catch (e) {
  if (e instanceof PurgeStop) stop(e.message)
  say(`\nFAILED: ${e.message}`); flush(); process.exit(1)
}
