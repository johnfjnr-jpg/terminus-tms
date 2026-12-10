#!/usr/bin/env node
// STEADY_1 purge design (John 2026-12-10: design only, NO deletion). A
// READ-ONLY enumeration of soft-deleted records owned by the probe account:
// counts by record_type and by age, their revisions, and every row that
// references them through a RESTRICT foreign key. Nothing here writes: every
// call is a select with `head: true` and an exact count, so no row is returned
// and no record id is printed.
//
// "The probe account" is the session account the fixtures run as
// (scripts/fixtures.mjs TEST_USER_ID = session-ref.json user.id). Every other
// account is counted by owner, unnamed, so a second probe account would show
// as an owner of soft-deleted records with no live ones.
//
// Joins go through PostgREST embedding with the FOREIGN KEY NAMED, so a filter
// on the parent record cannot attach to the wrong relationship. Every error is
// thrown (Verification 8): a failed count must not print as a zero.
import { createClient } from '@supabase/supabase-js'
import { readFileSync } from 'node:fs'

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
const PROBE = JSON.parse(readFileSync('session-ref.json', 'utf8')).user?.id
if (!PROBE) throw new Error('session-ref.json carries no user id')

const n = async (q, what) => {
  const { count, error, status } = await q
  if (error) throw new Error(`${what}: status ${status} ${error.message}`)
  if (typeof count !== 'number') throw new Error(`${what}: no count returned`)
  return count
}
const head = { count: 'exact', head: true }
const now = Date.now()
const daysAgo = (d) => new Date(now - d * 86400000).toISOString()
const AGES = [['< 7 days', 0, 7], ['7 to 30 days', 7, 30], ['30 to 90 days', 30, 90], ['> 90 days', 90, null]]

const out = []
const say = (s = '') => { out.push(s); console.log(s) }
say(`purge census, read only, ${new Date().toISOString()}`)

// ── 0. The calibration: a count this instrument must be able to make move ──
const allRecords = await n(db.from('records').select('id', head), 'records total')
const allSoft = await n(db.from('records').select('id', head).not('deleted_at', 'is', null), 'records soft deleted')
const probeAll = await n(db.from('records').select('id', head).eq('owner_id', PROBE), 'probe records')
say(`records: total ${allRecords}, soft deleted ${allSoft}; owned by the probe account ${probeAll}`)

// ── 1. Owners of soft-deleted records (unnamed) ───────────────────────────
const { data: users, error: uErr } = await db.auth.admin.listUsers({ perPage: 1000 })
if (uErr) throw new Error(`listUsers: ${uErr.message}`)
say(`\nauth users: ${users.users.length}`)
let owned = 0
for (const [i, u] of users.users.entries()) {
  const soft = await n(db.from('records').select('id', head).eq('owner_id', u.id).not('deleted_at', 'is', null), 'owner soft')
  const live = await n(db.from('records').select('id', head).eq('owner_id', u.id).is('deleted_at', null), 'owner live')
  owned += soft + live
  // A label, not an address: the "+tag" of the local part if there is one,
  // and whether the domain is the staff domain of the probe account.
  const [local, domain] = String(u.email ?? '').split('@')
  const probeDomain = String(users.users.find((x) => x.id === PROBE)?.email ?? '').split('@')[1]
  const label = `${local.includes('+') ? `+${local.split('+')[1]}` : '(no +tag)'} @${domain === probeDomain ? 'staff domain' : 'other domain'}`
  say(`  ${(u.id === PROBE ? 'PROBE ACCOUNT' : `user ${i + 1}`).padEnd(13)}  ${label.padEnd(28)}  soft deleted ${String(soft).padStart(7)}  live ${String(live).padStart(5)}  last sign-in ${u.last_sign_in_at ? u.last_sign_in_at.slice(0, 10) : 'never'}`)
}
say(`  owners summed: ${owned} of ${allRecords} records${owned === allRecords ? '' : '  <- MISMATCH: some records have an owner not in auth.users, or the listing is partial'}`)

// ── 2. The probe account's soft-deleted records, by type and by age ─────
// The types are read from the rows themselves (there is no record_types
// table): every soft-deleted probe record's record_type, paged by id.
const typeSet = new Set()
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from('records').select('record_type').eq('owner_id', PROBE)
    .not('deleted_at', 'is', null).order('id', { ascending: true }).range(from, from + 999)
  if (error) throw new Error(`types: ${error.message}`)
  data.forEach((r) => typeSet.add(r.record_type))
  if (data.length < 1000) break
}
const typeList = [...typeSet].sort()
say(`\nprobe account, soft deleted, by record_type and by age of deleted_at`)
say(`  ${'record_type'.padEnd(16)}${AGES.map(([l]) => l.padStart(15)).join('')}${'total'.padStart(10)}`)
let probeSoft = 0
for (const t of typeList) {
  const cells = []
  for (const [, from, to] of AGES) {
    let q = db.from('records').select('id', head).eq('owner_id', PROBE).eq('record_type', t).not('deleted_at', 'is', null)
    q = q.lte('deleted_at', daysAgo(from))
    if (to !== null) q = q.gt('deleted_at', daysAgo(to))
    cells.push(await n(q, `${t} age`))
  }
  const tot = cells.reduce((a, b) => a + b, 0)
  probeSoft += tot
  if (tot) say(`  ${t.padEnd(16)}${cells.map((c) => String(c).padStart(15)).join('')}${String(tot).padStart(10)}`)
}
const probeSoftDirect = await n(db.from('records').select('id', head).eq('owner_id', PROBE).not('deleted_at', 'is', null), 'probe soft')
say(`  summed ${probeSoft}; counted directly ${probeSoftDirect}${probeSoft === probeSoftDirect ? '' : '  <- MISMATCH: a record_type is missing from the table'}`)
const probeLive = await n(db.from('records').select('id', head).eq('owner_id', PROBE).is('deleted_at', null), 'probe live')
const withCode = await n(db.from('records').select('id', head).eq('owner_id', PROBE).not('deleted_at', 'is', null).not('reference_code', 'is', null), 'with code')
say(`  probe account live records: ${probeLive}; soft-deleted ones holding a reference code: ${withCode}`)

// ── 3. Their revisions ─────────────────────────────────────────────────────
const parent = (fk) => `records!${fk}!inner(owner_id,deleted_at)`
const ofProbeSoft = (table, fk, cols = 'record_id') => db.from(table).select(`${cols},${parent(fk)}`, head)
  .eq('records.owner_id', PROBE).not('records.deleted_at', 'is', null)
const revs = await n(ofProbeSoft('record_revisions', 'record_revisions_record_id_fkey', 'id'), 'revisions')
const revsAll = await n(db.from('record_revisions').select('id', head), 'revisions total')
say(`\nrevisions of the probe account's soft-deleted records: ${revs} of ${revsAll} (${(100 * revs / revsAll).toFixed(1)}%)`)

// ── 4. Every child that references them ───────────────────────────────────
// RESTRICT: these stop a delete of the record. CASCADE: these go with it.
// The list is the D1 purge's (scripts/tests/teardown-scoping.test.mjs) plus
// what the migrations add; the live catalog query in the report is the
// authority on completeness.
const CHILDREN = [
  ['approvals', 'approvals_record_id_fkey', 'RESTRICT'],
  ['audit_log', 'audit_log_record_id_fkey', 'RESTRICT'],
  ['transition_requests', 'transition_requests_record_id_fkey', 'RESTRICT'],
  ['deal_sheet_versions', 'deal_sheet_versions_record_id_fkey', 'RESTRICT'],
  ['record_contacts', 'record_contacts_record_id_fkey', 'RESTRICT'],
  ['record_contacts', 'record_contacts_contact_id_fkey', 'RESTRICT'],
  ['record_freshness', 'record_freshness_record_id_fkey', 'CASCADE'],
  ['opportunity_details', 'opportunity_details_record_id_fkey', 'CASCADE'],
  ['document_details', 'document_details_record_id_fkey', 'CASCADE'],
  ['roles', 'roles_record_id_fkey', 'CASCADE'],
  ['track_approvers', 'track_approvers_record_id_fkey', 'CASCADE'],
]
say(`\nrows referencing the probe account's soft-deleted records`)
for (const [table, fk, rule] of CHILDREN) {
  try {
    say(`  ${rule.padEnd(9)} ${`${table} (${fk})`.padEnd(62)} ${await n(ofProbeSoft(table, fk), table)}`)
  } catch (e) { say(`  ${rule.padEnd(9)} ${`${table} (${fk})`.padEnd(62)} NOT COUNTED: ${e.message}`) }
}
// Open transition requests freeze revisions, versions and contact links
// against DELETE for every role (refuse_write_while_frozen).
try {
  const open = await n(ofProbeSoft('transition_requests', 'transition_requests_record_id_fkey').eq('status', 'open'), 'open requests')
  say(`  of which transition_requests still OPEN (freeze the record's children against delete): ${open}`)
} catch (e) { say(`  open transition_requests NOT COUNTED: ${e.message}`) }
try {
  const viaReq = await n(db.from('approvals').select('id,transition_requests!approvals_request_id_fkey!inner(record_id,records!transition_requests_record_id_fkey!inner(owner_id,deleted_at))', head)
    .eq('transition_requests.records.owner_id', PROBE).not('transition_requests.records.deleted_at', 'is', null), 'approvals by request')
  say(`  approvals reached through approvals.request_id (RESTRICT on transition_requests): ${viaReq}`)
} catch (e) { say(`  approvals via request_id NOT COUNTED: ${e.message}`) }

// Self references: a soft-deleted probe record that another record points at.
// What matters is whether the POINTING record is one the purge would not take
// (live, or another owner's): that one must be kept, and so must its target.
say(`\nrecords pointing at the probe account's soft-deleted records (self references, RESTRICT or NO ACTION)`)
for (const col of ['parent_record_id', 'account_id', 'parent_account_id', 'installer_account_id']) {
  // The column is the relationship hint: PostgREST does not find these
  // self references by constraint name (PGRST200, measured).
  const sel = `id,target:records!${col}!inner(owner_id,deleted_at)`
  try {
    const all = await n(db.from('records').select(sel, head).eq('target.owner_id', PROBE).not('target.deleted_at', 'is', null), col)
    const keepers = await n(db.from('records').select(sel, head).eq('target.owner_id', PROBE).not('target.deleted_at', 'is', null)
      .or(`deleted_at.is.null,owner_id.neq.${PROBE}`), `${col} keepers`)
    say(`  ${col.padEnd(22)} ${String(all).padStart(7)} pointing; of them live or another owner's (their target must be KEPT): ${keepers}`)
  } catch (e) { say(`  ${col.padEnd(22)} NOT COUNTED: ${e.message}`) }
}
// And the reverse a stranger cannot see from records alone: record_contacts
// linking a probe contact to someone else's live opportunity.
try {
  const cross = await n(db.from('record_contacts').select('id,c:records!contact_id!inner(owner_id,deleted_at),r:records!record_id!inner(owner_id,deleted_at)', head)
    .eq('c.owner_id', PROBE).not('c.deleted_at', 'is', null).or(`deleted_at.is.null,owner_id.neq.${PROBE}`, { referencedTable: 'r' }), 'cross links')
  say(`  record_contacts linking a probe soft-deleted contact to a live or another owner's record: ${cross}`)
} catch (e) { say(`  cross-owner record_contacts NOT COUNTED: ${e.message}`) }

console.log('\ncensus complete')
