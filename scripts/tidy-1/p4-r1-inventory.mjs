#!/usr/bin/env node
// TIDY_1 Phase 0, P4 (John, 2026-11-26): a READ-ONLY inventory of R1, the
// live fixture-shaped opportunity the TQ_RESTORE X2 census found, and of
// every row that refers to it. Nothing here writes.
//
//   node --env-file=.env scripts/tidy-1/p4-r1-inventory.mjs
//
// R1 is identified from the data, never typed: the only record carrying X2's
// 2026-09-06 exact candidates (.verify/tq-restore/x2-census.json), and it is
// re-checked live here. Children are enumerated from EVERY foreign key onto
// records in supabase/migrations (Build discipline 8: what refers to it, not
// only what the first check named), and each table's count is exact.
//
// The account check (Verification 11's residue clause): is the owner a real
// person? Read from terminus_staff names against the auth user's email
// domain is not available here, so the owner is reported as the set of
// OTHER records it owns and whether those are live, which is what decides
// whether the owner is a probe account.
//
// Output with ids goes to .verify; the report carries shapes and counts.
import { admin } from '../fixtures.mjs'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const db = admin()
const must = ({ data, error, count }, what) => { if (error) throw new Error(`${what}: ${error.message}`); return count ?? data }
mkdirSync('.verify/tidy-1', { recursive: true })

const x2 = JSON.parse(readFileSync('.verify/tq-restore/x2-census.json', 'utf8'))
const ids = [...new Set(x2.exact.filter((c) => c.at.startsWith('2026-09-06')).map((c) => c.record))]
if (ids.length !== 1) throw new Error(`expected one R1 record, found ${ids.length}`)
const R1 = ids[0]

const rec = must(await db.from('records').select('*').eq('id', R1).single(), 'R1 record')
const revs = must(await db.from('record_revisions').select('revision_number, created_by, created_at, payload').eq('record_id', R1).order('revision_number'), 'revisions')
const latest = revs.at(-1)?.payload ?? {}

const count = async (table, col, val = R1) => must(await db.from(table).select('*', { count: 'exact', head: true }).eq(col, val), `${table}.${col}`)
const children = {
  record_revisions: await count('record_revisions', 'record_id'),
  opportunity_details: await count('opportunity_details', 'record_id'),
  deal_sheet_versions: await count('deal_sheet_versions', 'record_id'),
  approvals: await count('approvals', 'record_id'),
  transition_requests: await count('transition_requests', 'record_id'),
  record_contacts_as_record: await count('record_contacts', 'record_id'),
  record_contacts_as_contact: await count('record_contacts', 'contact_id'),
  record_contact_stances: await count('record_contact_stances', 'record_id').catch((e) => `unreadable: ${e.message}`),
  record_freshness: await count('record_freshness', 'record_id'),
  document_details: await count('document_details', 'record_id'),
  audit_log: await count('audit_log', 'record_id'),
  records_parent_record_id: await count('records', 'parent_record_id'),
  records_account_id: await count('records', 'account_id'),
  records_parent_account_id: await count('records', 'parent_account_id'),
  records_installer_account_id: await count('records', 'installer_account_id'),
}
// opportunity_details also carries converted_from_test_bed_id; an opp is not a bed, but read it.
const details = must(await db.from('opportunity_details').select('*').eq('record_id', R1), 'details')
const versions = must(await db.from('deal_sheet_versions').select('id, kind, status, created_at').eq('record_id', R1), 'versions')
const links = must(await db.from('record_contacts').select('contact_id, role').eq('record_id', R1), 'links')
const linkedContacts = links.length ? must(await db.from('records').select('id, record_type, deleted_at').in('id', links.map((l) => l.contact_id)), 'linked contacts') : []

const owned = must(await db.from('records').select('record_type, deleted_at').eq('owner_id', rec.owner_id), 'owner records')
const ownedSummary = {}
for (const r of owned) { const k = `${r.record_type} ${r.deleted_at ? 'deleted' : 'live'}`; ownedSummary[k] = (ownedSummary[k] ?? 0) + 1 }
const staff = must(await db.from('terminus_staff').select('name'), 'staff')

const shape = {
  record: { record_type: rec.record_type, status: rec.status, created_at: rec.created_at, updated_at: rec.updated_at, deleted_at: rec.deleted_at,
    has_reference_code: !!rec.reference_code, has_account: !!rec.account_id, industry_id_set: !!rec.industry_id },
  name: latest.name ?? null,
  nameIsStaffName: staff.some((s) => s.name === latest.name),
  payloadKeys: Object.keys(latest).sort(),
  revisions: revs.map((r) => ({ n: r.revision_number, at: r.created_at, byOwner: r.created_by === rec.owner_id })),
  children, details: details.map(({ record_id, ...d }) => d), versions: versions.map(({ id, ...v }) => v),
  links: links.map((l) => ({ role: l.role, contact: linkedContacts.find((c) => c.id === l.contact_id) ? { record_type: linkedContacts.find((c) => c.id === l.contact_id).record_type, deleted: !!linkedContacts.find((c) => c.id === l.contact_id).deleted_at } : 'not found' })),
  ownerOwns: ownedSummary,
}
writeFileSync('.verify/tidy-1/p4-r1.json', JSON.stringify({ id: R1, owner: rec.owner_id, reference_code: rec.reference_code, ...shape }, null, 2))
console.log(JSON.stringify(shape, null, 2))
