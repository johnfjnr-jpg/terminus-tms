#!/usr/bin/env node
// TIDY_1 build, country_regions seed (John, 2026-11-26): a READ-ONLY census of
// every country value in use on live records, so the seed is "from the
// countries in use" by measurement, never typed from memory. Nothing writes.
//
//   node --env-file=.env scripts/tidy-1/countries-in-use.mjs
//
// Every payload key ending in "country" (any case: country, commCountry,
// billingCountry, shippingCountry) on the LATEST revision of every live
// record, plus document-free record types only (documents carry no revisions).
// Coverage asserted: live records walked equal the exact count. Values are
// reported raw and normalised (trimmed, case-folded), with counts per key.
import { admin } from '../fixtures.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
const db = admin()
const must = ({ data, error, count }, w) => { if (error) throw new Error(`${w}: ${error.message}`); return count ?? data }
mkdirSync('.verify/tidy-1', { recursive: true })
const live = []
for (let from = 0; ; from += 1000) {
  const page = must(await db.from('records').select('id, record_type').is('deleted_at', null).order('id').range(from, from + 999), 'live')
  live.push(...page); if (page.length < 1000) break
}
const n = must(await db.from('records').select('id', { count: 'exact', head: true }).is('deleted_at', null), 'count')
if (live.length !== n) throw new Error(`walked ${live.length} of ${n}`)
const latest = new Map()
const ids = live.map((r) => r.id)
for (let i = 0; i < ids.length; i += 100) {
  const chunk = ids.slice(i, i + 100)
  for (let from = 0; ; from += 1000) {
    const page = must(await db.from('record_revisions').select('record_id, revision_number, payload').in('record_id', chunk).order('id').range(from, from + 999), 'revs')
    for (const r of page) { const c = latest.get(r.record_id); if (!c || r.revision_number > c.revision_number) latest.set(r.record_id, r) }
    if (page.length < 1000) break
  }
}
const typeOf = new Map(live.map((r) => [r.id, r.record_type]))
const raw = {}, norm = {}
const walk = (obj, path, type) => {
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, `${path}${k}.`, type)
    else if (/country$/i.test(k) && typeof v === 'string' && v.trim() !== '') {
      const key = `${type}:${path}${k}`
      raw[v] ??= {}; raw[v][key] = (raw[v][key] ?? 0) + 1
      const f = v.trim().toLowerCase(); norm[f] = (norm[f] ?? 0) + 1
    }
  }
}
for (const [id, r] of latest) walk(r.payload, '', typeOf.get(id))
const out = { liveRecords: live.length, withRevision: latest.size, raw, normalised: norm }
writeFileSync('.verify/tidy-1/countries-in-use.json', JSON.stringify(out, null, 2))
console.log(JSON.stringify(out, null, 2))
