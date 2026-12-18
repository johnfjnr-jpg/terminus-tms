// STEADY_1 purge of probe residue: the ONE enumeration, the manifest, and the
// deletion engine (John's rulings of 2026-12-10 and 2026-12-11).
//
// Two scripts use this file and neither decides anything on its own:
//   purge-probe-residue.mjs  the DRY RUN. Enumerates, prints the would-delete
//                            counts, and writes the manifest. No delete.
//   purge-probe-residue-real.mjs  the REAL RUN. Refuses without
//                            PURGE_APPROVED=1 and John's sign-off marker,
//                            re-enumerates, STOPS unless it matches the
//                            manifest exactly, then deletes chunk by chunk,
//                            exporting every row first.
// The enumeration lives here once because a second copy of it in the real run
// would be a second reader of the same set (Verification 20): the dry run John's
// advisor reviewed must be the set the real run deletes, by construction.
//
// SCOPE (ruled 2026-12-10): records owned by the +test and +test2 accounts,
// soft deleted before the cutoff (now minus 7 days at the dry run; the real
// run uses the MANIFEST's cutoff, never its own clock). Live records are never
// in scope. reference_number_counters is never read or written.
//
// The keep set is a closure; see enumerate() below. The stops:
//   S1 the records walked equal the exact count;
//   S2 every chunk re-counts SERVER SIDE with both filters to its own size;
//   S3 nothing joins the deletion set to anything outside it, and no open
//      transition request is in it.
// Every Supabase error throws (Verification 8). No record id is printed.
import { readFileSync, writeFileSync, mkdirSync, openSync, fsyncSync, closeSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const CHUNK = 200
export const PTRS = ['parent_record_id', 'account_id', 'parent_account_id', 'installer_account_id']
// Children deleted per chunk, in this order (block E, 2026-12-10, confirmed the
// live foreign keys match it). `key` is the column the chunk is selected by.
export const CHILDREN = [
  { table: 'approvals', key: 'record_id' },
  { table: 'transition_requests', key: 'record_id' },
  { table: 'deal_sheet_versions', key: 'record_id' },
  { table: 'record_contact_stances', key: 'record_contact_id' },  // ON DELETE CASCADE from record_contacts; exported and deleted explicitly
  { table: 'record_contacts', key: 'record_id' },
  { table: 'audit_log', key: 'record_id' },
  { table: 'record_revisions', key: 'record_id' },
]
// ON DELETE CASCADE from records: exported before the record goes, and
// asserted empty after.
export const CASCADES = ['record_freshness', 'opportunity_details', 'document_details', 'roles', 'track_approvers']

export class PurgeStop extends Error {}
export const stopWith = (why) => { throw new PurgeStop(why) }
export const must = ({ data, error, status }, what) => { if (error) throw new Error(`${what}: status ${status} ${error.message}`); return data }

// ── Transport failures (John 2026-12-12, after the second real run's exit 1:
// "track_approvers after: status 0 TypeError: fetch failed"). A request that
// got NO HTTP response at all (status 0: fetch failed, ECONNRESET, a DNS or
// connect failure, a timeout at the network layer) is retried with backoff:
// 5 attempts over about 2 minutes, each retry logged with its time. A request
// the server ANSWERED is never retried here, whatever the status: a 409, a 4xx
// or a 5xx carrying a Postgres error is a refusal and stops the run as before.
// postgrest-js already retries a GET or HEAD three times over about 7 seconds
// on a fetch failure; the overnight failure outlasted that, and a DELETE it
// never retries. A delete is retried only through deleteRecovering below.
export const RETRY = { delays: [5000, 15000, 30000, 60000], log: (s) => console.error(s) }
export const isTransport = (r) => !!r.error && (r.status === 0 || r.error.status === 0)
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms))
const stamp = () => new Date().toISOString()
// `q` is a query builder (awaiting it again sends it again) or a function
// returning a fresh promise.
export async function settle(q, what) {
  for (let attempt = 1; ; attempt++) {
    const r = await (typeof q === 'function' ? q() : q)
    if (!isTransport(r) || attempt > RETRY.delays.length) return r
    const wait = RETRY.delays[attempt - 1]
    RETRY.log(`${stamp()} RETRY ${what}: attempt ${attempt} of ${RETRY.delays.length + 1} got no response (status 0, ${r.error.message}); retrying in ${wait / 1000}s`)
    await sleep(wait)
  }
}
export const count = async (q, what) => {
  const { count: n, error, status } = await settle(q, what)
  if (error) throw new Error(`${what}: status ${status} ${error.message}`)
  if (typeof n !== 'number') throw new Error(`${what}: no count`)
  return n
}
// A DELETE whose response never arrived may or may not have been applied.
// It is retried ONLY when a re-read proves every row it targets is still
// there; when the re-read finds them all gone, the delete went through and is
// treated as done (the caller then verifies the cascades as for any chunk).
// Anything in between is not a state one statement can leave, and stops.
export async function deleteRecovering(mk, present, expected, what) {
  for (let attempt = 1; ; attempt++) {
    const r = await mk()
    if (!isTransport(r)) return must(r, what).length
    if (attempt > RETRY.delays.length) must(r, what)
    const wait = RETRY.delays[attempt - 1]
    RETRY.log(`${stamp()} RETRY ${what}: attempt ${attempt} got no response (status 0, ${r.error.message}); re-reading in ${wait / 1000}s to see whether it was applied`)
    await sleep(wait)
    const left = await present()
    if (left === 0) { RETRY.log(`${stamp()} RETRY ${what}: the re-read finds all ${expected} rows gone, so the delete was applied; treated as done`); return expected }
    if (left !== expected) throw new Error(`${what}: no response, and a re-read finds ${left} of ${expected} rows still present; one statement cannot leave that, so nothing is retried`)
    RETRY.log(`${stamp()} RETRY ${what}: the re-read finds all ${expected} rows still present, so the delete was not applied; sending it again`)
  }
}
export const chunksOf = (xs, n = CHUNK) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))
// Keyset paging by id: OFFSET over 140k rows grows with every page.
export async function walk(db, table, cols, filter = (q) => q) {
  const rows = []
  let last = null
  for (;;) {
    let q = filter(db.from(table).select(cols)).order('id', { ascending: true }).limit(1000)
    if (last) q = q.gt('id', last)
    const page = must(await settle(q, `walk ${table}`), `walk ${table}`)
    rows.push(...page)
    if (page.length < 1000) break
    last = page.at(-1).id
  }
  return rows
}
// Bounded concurrency, so a run does not hammer Nano.
export async function mapLimit(items, n, fn) {
  const out = new Array(items.length)
  let i = 0
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k) } }))
  return out
}

// The backup folder for a date: ~/terminus-tms-backups/<YYYY-MM-DD>/, outside
// the repository. The date is the local calendar date unless PURGE_DATE names
// one.
export const localDate = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
export const backupDir = (date = process.env.PURGE_DATE ?? localDate()) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`PURGE_DATE must be YYYY-MM-DD, got ${date}`)
  return join(homedir(), 'terminus-tms-backups', date)
}
// The file John creates, by hand, as his deliberate sign-off that he means to
// purge (ruled 2026-12-11; it was BACKUP_TAKEN_AND_CHECKED until a backup
// became John's discretion). The scripts never create it.
export const SIGN_OFF_MARKER = 'PURGE_SIGNED_OFF'
export const MANIFEST = 'manifest.json'
export const IN_FLIGHT = 'PURGE_IN_FLIGHT'

// ── The two probe accounts ──────────────────────────────────────────────
export async function probeAccounts(db, sessionUserId) {
  const { data: ul, error: uErr } = await settle(() => db.auth.admin.listUsers({ perPage: 1000 }), 'listUsers')
  if (uErr) throw new Error(`listUsers: ${uErr.message}`)
  const domain = String(ul.users.find((u) => u.id === sessionUserId)?.email ?? '').split('@')[1]
  const tagOf = (u) => { const [local, d] = String(u?.email ?? '').split('@'); return d === domain && local.includes('+') ? local.split('+')[1] : null }
  const PROBES = ul.users.filter((u) => ['test', 'test2'].includes(tagOf(u)))
  if (PROBES.length !== 2) stopWith(`expected exactly the +test and +test2 accounts, found ${PROBES.length}`)
  return { PROBES, P: new Set(PROBES.map((u) => u.id)), tagOf, userCount: ul.users.length }
}

// ── The enumeration and the keep set, moved here unchanged from the dry run
// of 2850b50 so both scripts read one definition. `say` receives the same
// progress lines the dry run printed.
//
// `scope` (STEADY_2 item 2d) replaces the in-scope test for a different
// population: the harness dry run scopes by record_type and age and never by
// owner. Omitted, it is the probe-account test below, unchanged, so the
// STEADY_1 scripts read exactly what they read before. It is called as
// scope(r, byId), so a scope can follow parent_record_id (STEADY_2 item 2d,
// widened 2026-12-17); the default ignores the second argument.
export async function enumerate(db, { P, cutoff, say = () => {}, scope = null }) {
  const recs = await walk(db, 'records', 'id, owner_id, deleted_at, record_type, parent_record_id, account_id, parent_account_id, installer_account_id')
  const total = await count(db.from('records').select('id', { count: 'exact', head: true }), 'records count')
  if (recs.length !== total) stopWith(`S1: walked ${recs.length} records, the table holds ${total}`)
  say(`S1 records walked ${recs.length} = exact count ${total}`)
  const byId = new Map(recs.map((r) => [r.id, r]))
  const inScope = scope ?? ((r) => r && P.has(r.owner_id) && r.deleted_at !== null && r.deleted_at < cutoff)
  const S0 = new Set(recs.filter((r) => inScope(r, byId)).map((r) => r.id))

  const links = await walk(db, 'record_contacts', 'id, record_id, contact_id')
  const apprs = await walk(db, 'approvals', 'id, record_id, request_id')
  const reqs = await walk(db, 'transition_requests', 'id, record_id, frozen_version_id, status')
  const vers = await walk(db, 'deal_sheet_versions', 'id, record_id')
  const stances = await walk(db, 'record_contact_stances', 'id, record_contact_id')
  const odConv = must(await settle(db.from('opportunity_details').select('record_id, converted_from_test_bed_id')
    .not('converted_from_test_bed_id', 'is', null).range(0, 9999), 'opportunity_details conversions'), 'opportunity_details conversions')
  if (odConv.length >= 10000) stopWith('opportunity_details conversions reached the 10,000 read; page it')
  const reqById = new Map(reqs.map((q) => [q.id, q]))
  const verById = new Map(vers.map((v) => [v.id, v]))
  say(`enumerated: record_contacts ${links.length}, approvals ${apprs.length}, transition_requests ${reqs.length}, versions ${vers.length}, contact stances ${stances.length}, conversions named ${odConv.length}`)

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
    for (const id of D()) {
      const r = byId.get(id)
      for (const c of PTRS) if (r[c] && keep.has(r[c]) && mark(id, `under a kept record (${c})`)) moved = true
    }
  }
  const del = D()

  // S3
  const strays = []
  for (const r of recs) if (!del.has(r.id)) for (const c of PTRS) if (r[c] && del.has(r[c])) strays.push(`records.${c}`)
  for (const l of links) if (del.has(l.record_id) !== del.has(l.contact_id)) strays.push('record_contacts')
  for (const a of apprs) { const q = a.request_id ? reqById.get(a.request_id) : null; if (q && del.has(q.record_id) !== del.has(a.record_id)) strays.push('approvals.request_id') }
  for (const q of reqs) { const v = q.frozen_version_id ? verById.get(q.frozen_version_id) : null; if (v && del.has(v.record_id) !== del.has(q.record_id)) strays.push('transition_requests.frozen_version_id') }
  for (const o of odConv) if (del.has(o.converted_from_test_bed_id) && !del.has(o.record_id)) strays.push('opportunity_details.converted_from_test_bed_id')
  const openReqs = reqs.filter((q) => del.has(q.record_id) && q.status === 'open').length
  if (strays.length) stopWith(`S3: ${strays.length} rows join the deletion set to rows outside it: ${[...new Set(strays)].join(', ')}`)
  if (openReqs) stopWith(`S3: ${openReqs} OPEN transition requests on records in the deletion set (they freeze the children against delete)`)
  say(`S3 no row joins the deletion set to anything outside it (closure in ${passes} passes); open requests in it: 0`)

  return { recs, byId, S0, links, apprs, reqs, vers, stances, odConv, keep, del, passes }
}

// S2: every chunk re-counts server side with both filters.
export async function recheckChunks(db, { P, cutoff, ids }) {
  const recheck = await mapLimit(ids, 4, async (c) => count(db.from('records').select('id', { count: 'exact', head: true })
    .in('id', c).in('owner_id', [...P]).lt('deleted_at', cutoff), 'S2 recheck'))
  const bad = recheck.findIndex((n, i) => n !== ids[i].length)
  if (bad >= 0) stopWith(`S2: chunk ${bad + 1} of ${ids.length} re-counted ${recheck[bad]} of ${ids[bad].length} with both filters`)
}

// ── Server-side reads of one chunk's rows, shared by the manifest and the
// real run so the two cannot select differently.
async function rowsBy(db, table, key, ids, cols) {
  if (!ids.length) return []
  const out = []
  for (const c of chunksOf(ids)) {
    if (CASCADES.includes(table)) {
      // The cascade tables are keyed by record_id and may have no `id`; one
      // bounded read per chunk, refused if it could truncate.
      const d = must(await settle(db.from(table).select(cols).in(key, c).range(0, 9999), `${table} by ${key}`), `${table} by ${key}`)
      if (d.length >= 10000) stopWith(`${table}: a chunk read reached 10,000 rows`)
      out.push(...d)
    } else {
      out.push(...await walk(db, table, cols, (q) => q.in(key, c)))
    }
  }
  return out
}
const sortIds = (xs) => [...xs].sort()
const sameList = (a, b) => { if (a.length !== b.length) return false; const x = sortIds(a), y = sortIds(b); return x.every((v, i) => v === y[i]) }

// One chunk's expected rows: child ids per table, and per cascade table the
// record ids its rows belong to (with multiplicity).
export async function chunkManifest(db, recIds) {
  const m = { records: sortIds(recIds), children: {}, cascades: {} }
  for (const { table, key } of CHILDREN) {
    const keys = key === 'record_contact_id' ? null : recIds
    if (keys) m.children[table] = sortIds((await rowsBy(db, table, key, keys, 'id')).map((r) => r.id))
  }
  // Stances hang off the chunk's links, so they are read after them.
  m.children.record_contact_stances = sortIds((await rowsBy(db, 'record_contact_stances', 'record_contact_id', m.children.record_contacts, 'id')).map((r) => r.id))
  for (const t of CASCADES) m.cascades[t] = sortIds((await rowsBy(db, t, 'record_id', recIds, 'record_id')).map((r) => r.record_id))
  return m
}

// The manifest: what the dry run says will go, chunk by chunk, plus the keep
// set and the deletion order of the records themselves (a record before any
// record in the set it points at, so no foreign key between two of them
// refuses).
export async function buildManifest(db, { P, cutoff, del, keep, byId, concurrency = 4 }) {
  const delIds = sortIds(del)
  const ids = chunksOf(delIds)
  const chunks = await mapLimit(ids, concurrency, (c) => chunkManifest(db, c))
  const layers = []
  let left = delIds.map((id) => byId.get(id))
  while (left.length) {
    const pointedAt = new Set(left.flatMap((r) => PTRS.map((c) => r[c])).filter(Boolean))
    const leaves = left.filter((r) => !pointedAt.has(r.id))
    if (!leaves.length) stopWith('the deletion set\'s records point at each other in a cycle')
    layers.push(sortIds(leaves.map((r) => r.id)))
    const done = new Set(leaves.map((r) => r.id))
    left = left.filter((r) => !done.has(r.id))
  }
  return { version: 1, created: new Date().toISOString(), cutoff, probeAccounts: sortIds(P), chunkSize: CHUNK, keep: sortIds(keep.keys()), deleteCount: delIds.length, chunks, layers }
}
export const manifestTotals = (m) => {
  const t = { records: 0 }
  for (const c of m.chunks) {
    t.records += c.records.length
    for (const [k, v] of Object.entries(c.children)) t[k] = (t[k] ?? 0) + v.length
    for (const [k, v] of Object.entries(c.cascades)) t[`${k} (cascade)`] = (t[`${k} (cascade)`] ?? 0) + v.length
  }
  return t
}

// ── The export: JSON lines, one file per table per chunk, written, fsynced
// and READ BACK before anything in that chunk is deleted.
export function exportRows(dir, name, rows) {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  if (existsSync(file)) stopWith(`export ${file} already exists; an earlier run reached this chunk`)
  writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''))
  const fd = openSync(file, 'r'); fsyncSync(fd); closeSync(fd)
  const back = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  if (back.length !== rows.length) stopWith(`export ${file} read back ${back.length} of ${rows.length} rows`)
  return file
}
const idOf = (table, r) => (CASCADES.includes(table) ? r.record_id : r.id)

async function deleteIds(db, table, ids, extra = (q) => q) {
  let n = 0
  for (const c of chunksOf(ids)) {
    n += await deleteRecovering(() => extra(db.from(table).delete().in('id', c)).select('id'),
      () => count(db.from(table).select('id', { count: 'exact', head: true }).in('id', c), `re-read ${table}`), c.length, `delete ${table}`)
  }
  if (n !== ids.length) throw new Error(`delete ${table}: deleted ${n} of ${ids.length}`)
  return n
}

// ── THE ENGINE. Phase 1 deletes every chunk's children; phase 2 deletes the
// records layer by layer. Per chunk, EVERYTHING is re-derived and compared
// with the manifest and EXPORTED before the chunk's first delete, so a stop
// leaves that chunk exactly as it found it.
//
// `rederive` and `deleteRecords` (STEADY_2 item 2d) let a different scope
// supply its own two filters, for the re-derivation of every chunk and for the
// records delete itself. Omitted, they are STEADY_1's owner-and-cutoff
// filters, unchanged.
export async function purgeFromManifest(db, manifest, { exportDir, log = () => {}, recordChunk = 25, rederive = null, deleteRecords = null }) {
  const P = new Set(manifest.probeAccounts)
  const { cutoff } = manifest
  const deleted = {}
  const add = (t, n) => { deleted[t] = (deleted[t] ?? 0) + n }
  const bothFilters = rederive ?? (async (ids, what) => {
    const got = (await walk(db, 'records', 'id', (q) => q.in('id', ids).in('owner_id', [...P]).lt('deleted_at', cutoff))).map((r) => r.id)
    if (!sameList(got, ids)) stopWith(`${what}: re-derived ${got.length} of ${ids.length} records with both filters; the set differs from the dry run's`)
  })
  const removeRecords = deleteRecords ?? ((ids) => deleteIds(db, 'records', ids, (q) => q.in('owner_id', [...P]).lt('deleted_at', cutoff)))

  // Phase 1: children.
  for (const [i, c] of manifest.chunks.entries()) {
    await bothFilters(c.records, `chunk ${i + 1}`)
    const rows = {}
    for (const { table, key } of CHILDREN) {
      const keys = key === 'record_contact_id' ? c.children.record_contacts : c.records
      rows[table] = await rowsBy(db, table, key, keys, '*')
      const got = rows[table].map((r) => r.id)
      if (!sameList(got, c.children[table])) stopWith(`chunk ${i + 1}: ${table} re-derived ${got.length} rows, the dry run enumerated ${c.children[table].length}; the set differs`)
    }
    // No approval outside the chunk hangs off a request inside it.
    const viaReq = await rowsBy(db, 'approvals', 'request_id', c.children.transition_requests, 'id')
    if (viaReq.some((a) => !c.children.approvals.includes(a.id))) stopWith(`chunk ${i + 1}: an approval outside the set names a request inside it`)
    for (const { table } of CHILDREN) exportRows(join(exportDir, '1-children', table), `chunk-${String(i + 1).padStart(4, '0')}.jsonl`, rows[table])
    for (const { table } of CHILDREN) add(table, await deleteIds(db, table, c.children[table]))
    log(`phase 1 chunk ${i + 1}/${manifest.chunks.length}: children exported and deleted`)
  }

  // Phase 2: the records, leaves first.
  const cascadeOf = {}
  for (const c of manifest.chunks) for (const [t, recIds] of Object.entries(c.cascades)) for (const r of recIds) ((cascadeOf[t] ??= new Map()).set(r, (cascadeOf[t].get(r) ?? 0) + 1))
  let n = 0
  const totalChunks = manifest.layers.reduce((k, l) => k + Math.ceil(l.length / recordChunk), 0)
  for (const [li, layer] of manifest.layers.entries()) {
    for (const sub of chunksOf(layer, recordChunk)) {
      n++
      const tag = `records-${String(n).padStart(5, '0')}`
      await bothFilters(sub, `record chunk ${n}`)
      const recRows = await walk(db, 'records', '*', (q) => q.in('id', sub))
      if (!sameList(recRows.map((r) => r.id), sub)) stopWith(`record chunk ${n}: read ${recRows.length} of ${sub.length} records`)
      const cas = {}
      for (const t of CASCADES) {
        cas[t] = await rowsBy(db, t, 'record_id', sub, '*')
        const want = sub.flatMap((r) => Array(cascadeOf[t]?.get(r) ?? 0).fill(r))
        if (!sameList(cas[t].map((r) => idOf(t, r)), want)) stopWith(`record chunk ${n}: ${t} re-derived ${cas[t].length} rows, the dry run enumerated ${want.length}; the set differs`)
      }
      for (const t of CASCADES) exportRows(join(exportDir, '2-records', t), `${tag}.jsonl`, cas[t])
      exportRows(join(exportDir, '2-records', 'records'), `${tag}.jsonl`, recRows)
      // document_details goes EXPLICITLY, before the records (John 2026-12-11,
      // fix A, after the real run's exit 1). It is a cascade child of records
      // AND carries the freshness trigger (20260902000002), whose AFTER DELETE
      // upserts record_freshness for old.record_id: inside a records delete
      // that is a record the statement has just removed, and the foreign key
      // refuses it (409, record_freshness_record_id_fkey). Deleted here, while
      // the record still exists, the trigger only refreshes a row that is
      // there. Exported above, re-derived equal to the manifest above, and its
      // count checked against the manifest's.
      const wantDocs = sub.reduce((k, r) => k + (cascadeOf.document_details?.get(r) ?? 0), 0)
      if (wantDocs) {
        const gone = await deleteRecovering(() => db.from('document_details').delete().in('record_id', sub).select('record_id'),
          () => count(db.from('document_details').select('record_id', { count: 'exact', head: true }).in('record_id', sub), 're-read document_details'), wantDocs, 'delete document_details')
        if (gone !== wantDocs) throw new Error(`record chunk ${n}: deleted ${gone} document_details rows, the manifest names ${wantDocs}`)
      }
      add('records', await removeRecords(sub))
      for (const t of CASCADES) {
        const left = await count(db.from(t).select('record_id', { count: 'exact', head: true }).in('record_id', sub), `${t} after`)
        if (left) throw new Error(`record chunk ${n}: ${left} ${t} rows survived the cascade`)
        add(`${t} (cascade)`, cas[t].length)
      }
      log(`phase 2 record chunk ${n}/${totalChunks} (layer ${li + 1}): ${sub.length} records exported and deleted, cascades verified empty`)
    }
    log(`phase 2 layer ${li + 1}/${manifest.layers.length}: ${layer.length} records exported and deleted`)
  }
  return deleted
}

// The census afterwards: nothing in scope remains except the keep set,
// unchanged, and no row of a deleted record is left in any table. `within`
// restricts the in-scope read to a set of ids (the engine's own test uses it;
// the real run passes nothing and reads the whole scope).
export async function censusAfter(db, manifest, { within = null } = {}) {
  const P = new Set(manifest.probeAccounts)
  const filter = (q) => q.in('owner_id', [...P]).lt('deleted_at', manifest.cutoff)
  const remaining = within
    ? (await Promise.all(chunksOf(within).map((c) => walk(db, 'records', 'id', (q) => filter(q.in('id', c)))))).flat().map((r) => r.id)
    : (await walk(db, 'records', 'id', filter)).map((r) => r.id)
  const keepWithin = within ? manifest.keep.filter((id) => within.includes(id)) : manifest.keep
  const keepOk = sameList(remaining, keepWithin)
  const residue = await residueOfManifest(db, manifest)
  return { remaining: remaining.length, keep: keepWithin.length, keepOk, residue }
}

// No row of a deleted record is left in any table. Split out of censusAfter
// (STEADY_2 item 2d) so a census with a different scope reuses it unchanged.
export async function residueOfManifest(db, manifest) {
  const residue = {}
  const delIds = manifest.chunks.flatMap((c) => c.records)
  for (const c of chunksOf(delIds)) {
    for (const [t, k] of [['records', 'id'], ...CHILDREN.filter((x) => x.key === 'record_id').map((x) => [x.table, 'record_id']), ...CASCADES.map((t) => [t, 'record_id'])]) {
      const n = await count(db.from(t).select(k, { count: 'exact', head: true }).in(k, c), `census ${t}`)
      if (n) residue[t] = (residue[t] ?? 0) + n
    }
  }
  return residue
}
